import { DurableObject } from "cloudflare:workers";
import { DEFAULT_CONFIG, type GameConfig } from "../shared/config";
import { applyCommand, createMatch, step } from "../shared/game";
import { PLAYER_ID_PATTERN, parseClientMessage, type ServerMessage } from "../shared/protocol";
import type { MatchState, PlayerIndex } from "../shared/types";

interface SocketAttachment {
  playerId: string;
  slot: PlayerIndex;
}

/**
 * One Durable Object per room. It owns the authoritative match state, runs the
 * simulation loop while a match is active and streams snapshots to both
 * players over WebSockets.
 */
export class MatchRoom extends DurableObject<unknown> {
  private readonly config: GameConfig = DEFAULT_CONFIG;
  /** Which player id holds each seat. Seats stay reserved while a match runs. */
  private seats: [string | null, string | null] = [null, null];
  private match: MatchState | null = null;
  private rematchVotes: [boolean, boolean] = [false, false];
  private loop: ReturnType<typeof setInterval> | null = null;
  private lastTickAt = 0;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    // Restore seats from sockets that survived hibernation.
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att) this.seats[att.slot] = att.playerId;
    }
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const playerId = new URL(request.url).searchParams.get("player") ?? "";
    if (!PLAYER_ID_PATTERN.test(playerId)) {
      return new Response("Invalid player id", { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);

    const slot = this.claimSeat(playerId);
    if (slot === null) {
      this.send(server, { type: "room_full" });
      server.close(4000, "room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    // A reload in the same tab replaces the old connection for that seat.
    for (const ws of this.socketsFor(slot)) ws.close(4001, "replaced");
    server.serializeAttachment({ playerId, slot } satisfies SocketAttachment);
    this.send(server, { type: "welcome", you: slot, config: this.config });

    if (!this.match && this.isConnected(0) && this.isConnected(1)) this.startMatch();
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att || typeof raw !== "string") return;
    const message = parseClientMessage(raw);
    if (!message) {
      this.send(ws, { type: "rejected", reason: "bad_message" });
      return;
    }
    if (message.type === "rematch") {
      if (this.match?.phase !== "finished") return;
      this.rematchVotes[att.slot] = true;
      if (this.rematchVotes[0] && this.rematchVotes[1]) this.startMatch();
      this.broadcast();
      return;
    }
    if (!this.match) return;
    const result = applyCommand(this.config, this.match, att.slot, message.command);
    if (!result.ok) this.send(ws, { type: "rejected", reason: result.reason });
    // Send the new state right away so the input feels responsive.
    this.broadcast();
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    // When the browser closes first, answer its close frame. Otherwise its
    // socket stays in CLOSING until it times out.
    if (ws.readyState !== WebSocket.CLOSED) {
      try {
        ws.close(1000, "bye");
      } catch {
        // Already closed.
      }
    }
    this.onDisconnect(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.onDisconnect(ws);
  }

  private onDisconnect(closed: WebSocket): void {
    const open = (ws: WebSocket) => ws !== closed && ws.readyState === WebSocket.OPEN;
    const anyoneLeft = this.ctx.getWebSockets().some(open);
    if (!anyoneLeft) {
      // Everyone left: drop the match so the object can go idle.
      this.stopLoop();
      this.match = null;
      this.seats = [null, null];
      this.rematchVotes = [false, false];
      return;
    }
    if (!this.match) {
      // Before a match starts, a seat is only held while its socket is open.
      const att = closed.deserializeAttachment() as SocketAttachment | null;
      if (att && !this.socketsFor(att.slot).some(open)) this.seats[att.slot] = null;
    }
    this.broadcast(closed);
  }

  private claimSeat(playerId: string): PlayerIndex | null {
    const existing = this.seats.indexOf(playerId);
    if (existing === 0 || existing === 1) return existing;
    for (const slot of [0, 1] as const) {
      if (this.seats[slot] === null) {
        this.seats[slot] = playerId;
        return slot;
      }
    }
    return null;
  }

  private socketsFor(slot: PlayerIndex): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      return att?.slot === slot;
    });
  }

  private isConnected(slot: PlayerIndex, exclude?: WebSocket): boolean {
    return this.socketsFor(slot).some((ws) => ws !== exclude && ws.readyState === WebSocket.OPEN);
  }

  private startMatch(): void {
    this.match = createMatch(this.config, (Math.random() * 2 ** 32) | 0);
    this.rematchVotes = [false, false];
    this.stopLoop();
    this.lastTickAt = Date.now();
    this.loop = setInterval(() => this.tick(), this.config.tickMs);
  }

  private tick(): void {
    if (!this.match) return this.stopLoop();
    const now = Date.now();
    // Clamp to avoid a huge jump if the event loop stalls.
    const dt = Math.min(now - this.lastTickAt, this.config.tickMs * 5);
    this.lastTickAt = now;
    step(this.config, this.match, dt);
    this.broadcast();
    if (this.match.phase === "finished") this.stopLoop();
  }

  private stopLoop(): void {
    if (this.loop !== null) clearInterval(this.loop);
    this.loop = null;
  }

  private broadcast(exclude?: WebSocket): void {
    const message: ServerMessage = {
      type: "state",
      connected: [this.isConnected(0, exclude), this.isConnected(1, exclude)],
      rematchVotes: this.rematchVotes,
      match: this.match,
    };
    const payload = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude || !ws.deserializeAttachment()) continue;
      try {
        ws.send(payload);
      } catch {
        // The socket is closing; its close handler will clean up.
      }
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Ignore sockets that are already closing.
    }
  }
}
