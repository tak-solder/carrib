import { DurableObject } from "cloudflare:workers";
import { ControllerDriver, type Controller, type Observation } from "../shared/ai";
import { simpleBot } from "../shared/bots/simple";
import { DEFAULT_CONFIG, type GameConfig } from "../shared/config";
import { applyCommand, createMatch, step, toPublicState } from "../shared/game";
import {
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  PLAYER_ID_PATTERN,
  parseClientMessage,
  type ServerMessage,
} from "../shared/protocol";
import type { MatchState, PlayerIndex } from "../shared/types";
import { RateLimiter } from "./rate-limit";
import {
  SLOTS,
  addAiRematchVotes,
  claimHumanSeat,
  releaseDisconnected,
  seatsReady,
  type Seat,
  type Seats,
} from "./seats";

interface SocketAttachment {
  playerId: string;
  slot: PlayerIndex;
  connectedAtMs: number;
}

/** What survives the room going idle (hibernation) between matches. */
interface SavedRoom {
  seats: Seats;
  rematchVotes: [boolean, boolean];
  /** Only a finished match is saved; a running one keeps the room awake. */
  match: MatchState | null;
}

const STORAGE_KEY = "room";
/** Clients ping every 15 s; a socket silent for this long is treated as gone. */
const HEARTBEAT_TIMEOUT_MS = 45_000;
/** Per socket: bursts of 20 messages, then 10 per second. */
const RATE_CAPACITY = 20;
const RATE_PER_SECOND = 10;

const CONTROLLERS: Record<Extract<Seat, { kind: "ai" }>["bot"], Controller> = {
  simple: simpleBot,
};

/**
 * One Durable Object per room. It owns the authoritative match state, runs the
 * simulation loop while a match is active and streams snapshots to both
 * players over WebSockets. Either seat can be a person or an AI opponent.
 */
export class MatchRoom extends DurableObject<unknown> {
  private readonly config: GameConfig = DEFAULT_CONFIG;
  /** Who holds each seat. During a match, seats stay reserved for a reload. */
  private seats: Seats = [null, null];
  private match: MatchState | null = null;
  private rematchVotes: [boolean, boolean] = [false, false];
  private loop: ReturnType<typeof setInterval> | null = null;
  private lastTickAt = 0;
  private drivers = new Map<PlayerIndex, ControllerDriver>();
  private readonly limiters = new WeakMap<WebSocket, RateLimiter>();

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    // Answered by the runtime without waking the object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    void this.ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<SavedRoom>(STORAGE_KEY);
      if (saved) {
        this.seats = saved.seats;
        this.rematchVotes = saved.rematchVotes;
        this.match = saved.match?.phase === "finished" ? saved.match : null;
      }
      // Sockets that survived hibernation are the most reliable record of who is here.
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as SocketAttachment | null;
        if (att) this.seats[att.slot] = { kind: "human", playerId: att.playerId };
      }
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const params = new URL(request.url).searchParams;
    const playerId = params.get("player") ?? "";
    if (!PLAYER_ID_PATTERN.test(playerId)) {
      return new Response("Invalid player id", { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);

    // Testing hook for AI seats: the first visitor to an empty room can ask
    // for a bot opponent. There is no button for it yet.
    if (params.get("opponent") === "bot" && !this.match && this.seats.every((s) => s === null)) {
      this.seats[1] = { kind: "ai", bot: "simple", difficulty: "normal" };
    }

    const slot = claimHumanSeat(this.seats, playerId);
    if (slot === null) {
      this.send(server, { type: "room_full" });
      server.close(4000, "room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    // A reload in the same tab replaces the old connection for that seat.
    for (const ws of this.socketsFor(slot)) ws.close(4001, "replaced");
    server.serializeAttachment({ playerId, slot, connectedAtMs: Date.now() } satisfies SocketAttachment);
    this.send(server, { type: "welcome", you: slot, config: this.config });

    if (!this.match && seatsReady(this.seats, (s) => this.isConnected(s))) this.startMatch();
    await this.save();
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att) return;
    const allowed = this.allow(ws);
    if (allowed !== "ok") {
      // Drop the message, and say so only once per burst so spam is not echoed back.
      if (allowed === "first_drop") this.send(ws, { type: "rejected", reason: "rate_limited" });
      return;
    }
    const message = typeof raw === "string" ? parseClientMessage(raw) : null;
    if (!message) {
      this.send(ws, { type: "rejected", reason: "bad_message" });
      return;
    }
    if (message.type === "rematch") {
      if (this.match?.phase !== "finished") return;
      this.rematchVotes[att.slot] = true;
      addAiRematchVotes(this.seats, this.rematchVotes);
      if (this.rematchVotes[0] && this.rematchVotes[1] && seatsReady(this.seats, (s) => this.isConnected(s))) {
        this.startMatch();
      }
      await this.save();
      this.broadcast();
      return;
    }
    if (!this.match) return;
    const result = applyCommand(this.config, this.match, att.slot, message.command);
    if (!result.ok) {
      // Only the sender needs to know; nothing changed for anyone else.
      this.send(ws, { type: "rejected", reason: result.reason });
      return;
    }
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
    await this.onDisconnect(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.onDisconnect(ws);
  }

  private allow(ws: WebSocket): ReturnType<RateLimiter["take"]> {
    const now = Date.now();
    let limiter = this.limiters.get(ws);
    if (!limiter) {
      limiter = new RateLimiter(RATE_CAPACITY, RATE_PER_SECOND, now);
      this.limiters.set(ws, limiter);
    }
    return limiter.take(now);
  }

  private async onDisconnect(closed: WebSocket): Promise<void> {
    const open = (ws: WebSocket) => ws !== closed && ws.readyState === WebSocket.OPEN;
    const anyoneLeft = this.ctx.getWebSockets().some((ws) => open(ws) && ws.deserializeAttachment());
    if (!anyoneLeft) {
      // Everyone left: drop the room so the object can go idle.
      this.stopLoop();
      this.match = null;
      this.seats = [null, null];
      this.rematchVotes = [false, false];
      this.resetDrivers();
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!this.match || this.match.phase === "finished") {
      // Outside a running match, a seat is only held while its socket is open.
      releaseDisconnected(this.seats, this.rematchVotes, (slot) => this.isConnected(slot, closed));
    }
    await this.save();
    this.broadcast(closed);
  }

  private socketsFor(slot: PlayerIndex): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      return att?.slot === slot;
    });
  }

  private isConnected(slot: PlayerIndex, exclude?: WebSocket): boolean {
    if (this.seats[slot]?.kind === "ai") return true;
    return this.socketsFor(slot).some((ws) => ws !== exclude && ws.readyState === WebSocket.OPEN);
  }

  private startMatch(): void {
    this.match = createMatch(this.config, (Math.random() * 2 ** 32) | 0);
    this.rematchVotes = [false, false];
    this.resetDrivers();
    for (const slot of SLOTS) {
      const seat = this.seats[slot];
      if (seat?.kind === "ai") {
        this.drivers.set(
          slot,
          new ControllerDriver(CONTROLLERS[seat.bot], this.config.aiDecisionIntervalMs[seat.difficulty]),
        );
      }
    }
    this.stopLoop();
    this.lastTickAt = Date.now();
    this.loop = setInterval(() => void this.tick(), this.config.tickMs);
  }

  private resetDrivers(): void {
    for (const driver of this.drivers.values()) driver.reset();
    this.drivers.clear();
  }

  private async tick(): Promise<void> {
    const match = this.match;
    if (!match) return this.stopLoop();
    const now = Date.now();
    // Clamp to avoid a huge jump if the event loop stalls.
    const dt = Math.min(now - this.lastTickAt, this.config.tickMs * 5);
    this.lastTickAt = now;
    step(this.config, match, dt);
    if (match.phase === "playing") this.pollControllers(match);
    this.dropSilentSockets(now);
    this.broadcast();
    if (match.phase === "finished") {
      this.stopLoop();
      this.resetDrivers();
      releaseDisconnected(this.seats, this.rematchVotes, (slot) => this.isConnected(slot));
      addAiRematchVotes(this.seats, this.rematchVotes);
      await this.save();
      this.broadcast();
    }
  }

  /** Asks AI seats for decisions without waiting for their answers. */
  private pollControllers(match: MatchState): void {
    for (const [slot, driver] of this.drivers) {
      const observe = (): Observation => ({ config: this.config, you: slot, match: toPublicState(match) });
      driver.poll(match.elapsedMs, observe, (commands) => {
        // The answer may arrive after the match ended or a new one began.
        if (this.match !== match || match.phase !== "playing") return;
        for (const command of commands) applyCommand(this.config, match, slot, command);
        this.broadcast();
      });
    }
  }

  /** Closes sockets whose browser stopped answering pings (sleep, lost network). */
  private dropSilentSockets(now: number): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || ws.readyState !== WebSocket.OPEN) continue;
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? att.connectedAtMs;
      if (now - Math.max(lastPing, att.connectedAtMs) > HEARTBEAT_TIMEOUT_MS) {
        ws.close(4002, "timeout");
        void this.onDisconnect(ws);
      }
    }
  }

  private stopLoop(): void {
    if (this.loop !== null) clearInterval(this.loop);
    this.loop = null;
  }

  private async save(): Promise<void> {
    if (this.seats.every((s) => s === null)) {
      await this.ctx.storage.deleteAll();
      return;
    }
    const saved: SavedRoom = {
      seats: this.seats,
      rematchVotes: this.rematchVotes,
      match: this.match?.phase === "finished" ? this.match : null,
    };
    await this.ctx.storage.put(STORAGE_KEY, saved);
  }

  private broadcast(exclude?: WebSocket): void {
    const message: ServerMessage = {
      type: "state",
      connected: [this.isConnected(0, exclude), this.isConnected(1, exclude)],
      rematchVotes: this.rematchVotes,
      match: this.match ? toPublicState(this.match) : null,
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
