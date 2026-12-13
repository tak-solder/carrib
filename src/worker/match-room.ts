import { DurableObject } from "cloudflare:workers";
import { ControllerDriver, type Controller, type Observation } from "../shared/ai";
import { createSimpleBot } from "../shared/bots/simple";
import { MODE_CONFIGS, parseGameMode, type GameConfig, type GameMode } from "../shared/config";
import { applyCommand, createMatch, forfeit, step, toPublicState } from "../shared/game";
import {
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  PLAYER_ID_PATTERN,
  parseClientMessage,
  type ServerMessage,
} from "../shared/protocol";
import type { MatchState, PlayerIndex } from "../shared/types";
import { RateLimiter } from "./rate-limit";
import { statePayloads, type RoomStatus } from "./state-message";
import {
  SLOTS,
  addAiRematchVotes,
  claimHumanSeat,
  hasHumanSeat,
  holdsSeat,
  isSocketAlive,
  releaseDisconnected,
  restoreSeats,
  seatsReady,
  watchDisconnects,
  type DisconnectWatch,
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
  /** Who played that match. Missing in rooms saved before this was added. */
  matchPlayers?: MatchPlayers;
  /** The room's rules. Missing in rooms saved before this was added. */
  mode?: GameMode;
}

/** The player id of the person in each seat when the match started. */
type MatchPlayers = [string | null, string | null];

const STORAGE_KEY = "room";
/** Clients ping every 15 s; a socket silent for this long is treated as gone. */
const HEARTBEAT_TIMEOUT_MS = 45_000;
/**
 * When the last person leaves a running match (a reload, a short network
 * drop), keep the match this long so they can come back to it.
 */
const EMPTY_ROOM_GRACE_MS = 30_000;
/** Per socket: bursts of 20 messages, then 10 per second. */
const RATE_CAPACITY = 20;
const RATE_PER_SECOND = 10;

/** Each match gets a new controller, so a bot's memory never carries over. */
const CONTROLLERS: Record<Extract<Seat, { kind: "ai" }>["bot"], () => Controller> = {
  simple: createSimpleBot,
};

/**
 * One Durable Object per room. It owns the authoritative match state, runs the
 * simulation loop while a match is active and streams snapshots to both
 * players over WebSockets. Either seat can be a person or an AI opponent.
 */
export class MatchRoom extends DurableObject<unknown> {
  /** The room's rules, picked by the first person in an empty room. */
  private mode: GameMode = "normal";
  /** Who holds each seat. During a match, seats stay reserved for a reload. */
  private seats: Seats = [null, null];
  private match: MatchState | null = null;
  private rematchVotes: [boolean, boolean] = [false, false];
  private loop: ReturnType<typeof setInterval> | null = null;
  private lastTickAt = 0;
  private drivers = new Map<PlayerIndex, ControllerDriver>();
  private readonly limiters = new WeakMap<WebSocket, RateLimiter>();
  /** Sockets whose disconnect was already handled, so it runs only once. */
  private readonly gone = new WeakSet<WebSocket>();
  /** When the last person left a running match, or `null`. */
  private emptySinceMs: number | null = null;
  /** Who played the current or last match, so they can come back to see its result. */
  private matchPlayers: MatchPlayers = [null, null];
  /** The one person gone from a running match between two people, or `null`. */
  private disconnectWatch: DisconnectWatch | null = null;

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
        this.matchPlayers = saved.matchPlayers ?? [null, null];
        this.mode = saved.mode ?? "normal";
      }
      // Sockets that survived hibernation are the most reliable record of who is here.
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as SocketAttachment | null;
        if (att) this.seats[att.slot] = { kind: "human", playerId: att.playerId };
      }
      // After a restart, nobody should wait for a person who is not coming back.
      restoreSeats(this.seats, this.rematchVotes, (slot) => this.isConnected(slot));
      if (!hasHumanSeat(this.seats)) {
        this.match = null;
        await this.ctx.storage.deleteAll();
      }
    });
  }

  private get config(): GameConfig {
    return MODE_CONFIGS[this.mode];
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

    // Free seats held by sockets that went silent (for example a sleeping laptop).
    await this.dropSilentSockets(Date.now());

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);

    // The first person in an empty room picks its rules (`?mode=easy`). Later
    // visitors, rematches and reloads keep them.
    if (!this.match && this.seats.every((s) => s === null)) this.mode = parseGameMode(params.get("mode"));

    // Testing hook for AI seats: the first visitor to an empty room can ask
    // for a bot opponent. There is no button for it yet.
    if (params.get("opponent") === "bot" && !this.match && this.seats.every((s) => s === null)) {
      this.seats[1] = { kind: "ai", bot: "simple", difficulty: "normal" };
    }

    // Someone who played the last match counts as returning even after
    // losing their seat, for example after losing by staying disconnected.
    const returning = holdsSeat(this.seats, playerId) || this.matchPlayers.includes(playerId);
    const slot = claimHumanSeat(this.seats, playerId);
    if (slot === null) {
      this.send(server, { type: "room_full" });
      server.close(4000, "room full");
      return new Response(null, { status: 101, webSocket: client });
    }
    // Someone new took the seat of a player who left after the last match.
    // That result is not theirs, so start over as in a fresh room.
    if (!returning && this.match?.phase === "finished") {
      this.match = null;
      this.matchPlayers = [null, null];
      this.rematchVotes = [false, false];
    }

    // A reload in the same tab replaces the old connection for that seat.
    for (const ws of this.socketsFor(slot)) {
      if (ws === server) continue;
      try {
        ws.close(4001, "replaced");
      } catch {
        // Already closed.
      }
    }
    server.serializeAttachment({ playerId, slot, connectedAtMs: Date.now() } satisfies SocketAttachment);
    this.send(server, { type: "welcome", you: slot, mode: this.mode, config: this.config });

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
      await this.dropSilentSockets(Date.now());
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
    if (this.gone.has(closed)) return;
    this.gone.add(closed);
    if (!this.anyoneHere(closed)) {
      if (this.isRunning()) {
        // Keep the match for a while: this may be a reload. tick() drops the
        // room if nobody comes back within EMPTY_ROOM_GRACE_MS.
        this.emptySinceMs = Date.now();
        return;
      }
      // Everyone left: drop the room so the object can go idle.
      await this.resetRoom();
      return;
    }
    if (!this.match || this.match.phase === "finished") {
      // Outside a running match, a seat is only held while its socket is open.
      releaseDisconnected(this.seats, this.rematchVotes, (slot) => this.isConnected(slot, closed));
    }
    await this.save();
    this.broadcast(closed);
  }

  private isRunning(): boolean {
    return this.match !== null && this.match.phase !== "finished";
  }

  /** True if any person is still connected, not counting `exclude`. */
  private anyoneHere(exclude?: WebSocket): boolean {
    return SLOTS.some((slot) => this.seats[slot]?.kind === "human" && this.isConnected(slot, exclude));
  }

  private async resetRoom(): Promise<void> {
    this.stopLoop();
    this.match = null;
    this.seats = [null, null];
    this.rematchVotes = [false, false];
    this.emptySinceMs = null;
    this.disconnectWatch = null;
    this.matchPlayers = [null, null];
    this.mode = "normal";
    this.resetDrivers();
    await this.ctx.storage.deleteAll();
  }

  private lastHeardMs(ws: WebSocket, att: SocketAttachment): number {
    const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    return Math.max(lastPing, att.connectedAtMs);
  }

  private isAlive(ws: WebSocket, now = Date.now()): boolean {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att || this.gone.has(ws)) return false;
    return isSocketAlive(ws.readyState === WebSocket.OPEN, this.lastHeardMs(ws, att), now, HEARTBEAT_TIMEOUT_MS);
  }

  private socketsFor(slot: PlayerIndex): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      return att?.slot === slot;
    });
  }

  private isConnected(slot: PlayerIndex, exclude?: WebSocket): boolean {
    if (this.seats[slot]?.kind === "ai") return true;
    return this.socketsFor(slot).some((ws) => ws !== exclude && this.isAlive(ws));
  }

  private startMatch(): void {
    this.match = createMatch(this.config, (Math.random() * 2 ** 32) | 0);
    this.matchPlayers = SLOTS.map((slot) => {
      const seat = this.seats[slot];
      return seat?.kind === "human" ? seat.playerId : null;
    }) as MatchPlayers;
    this.rematchVotes = [false, false];
    this.resetDrivers();
    for (const slot of SLOTS) {
      const seat = this.seats[slot];
      if (seat?.kind === "ai") {
        this.drivers.set(
          slot,
          new ControllerDriver(CONTROLLERS[seat.bot](), this.config.aiDecisionIntervalMs[seat.difficulty]),
        );
      }
    }
    this.stopLoop();
    this.lastTickAt = Date.now();
    this.emptySinceMs = null;
    this.disconnectWatch = null;
    this.loop = setInterval(() => {
      this.tick().catch((error: unknown) => console.error("tick failed", error));
    }, this.config.tickMs);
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
    if (match.phase === "countdown") this.pollPlacements(match);
    if (match.phase === "playing") this.pollControllers(match);
    await this.dropSilentSockets(now);
    if (this.match !== match) return;
    if (this.anyoneHere()) {
      this.emptySinceMs = null;
    } else {
      this.emptySinceMs ??= now;
      if (now - this.emptySinceMs > EMPTY_ROOM_GRACE_MS) {
        await this.resetRoom();
        return;
      }
    }
    this.checkDisconnectForfeit(match, now);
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

  /** A person who alone stayed away from a running match too long loses it. */
  private checkDisconnectForfeit(match: MatchState, now: number): void {
    if (match.phase === "finished") {
      this.disconnectWatch = null;
      return;
    }
    const { watch, loser } = watchDisconnects(
      this.seats,
      this.disconnectWatch,
      (slot) => this.isConnected(slot),
      now,
      this.config.disconnectForfeitMs,
    );
    this.disconnectWatch = watch;
    if (loser !== null) {
      forfeit(match, loser);
      this.disconnectWatch = null;
    }
  }

  /** Asks AI seats where to place their units, once per match. */
  private pollPlacements(match: MatchState): void {
    for (const [slot, driver] of this.drivers) {
      // Same view as a person gets: the opponent's units are not in it.
      const observe = (): Observation => ({
        config: this.config,
        you: slot,
        match: structuredClone(toPublicState(match, slot)),
      });
      driver.pollPlacement(observe, (commands) => {
        if (this.match !== match || match.phase !== "countdown") return;
        for (const command of commands) applyCommand(this.config, match, slot, command);
        this.broadcast();
      });
    }
  }

  /** Asks AI seats for decisions without waiting for their answers. */
  private pollControllers(match: MatchState): void {
    for (const [slot, driver] of this.drivers) {
      // A deep copy, so a controller that takes its time (or edits what it was
      // given) never sees or changes the live state.
      const observe = (): Observation => ({
        config: this.config,
        you: slot,
        match: structuredClone(toPublicState(match, slot)),
      });
      driver.poll(match.elapsedMs, observe, (commands) => {
        // The answer may arrive after the match ended or a new one began.
        if (this.match !== match || match.phase !== "playing") return;
        for (const command of commands) applyCommand(this.config, match, slot, command);
        this.broadcast();
      });
    }
  }

  /** Closes sockets whose browser stopped answering pings (sleep, lost network). */
  private async dropSilentSockets(now: number): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || ws.readyState !== WebSocket.OPEN || this.gone.has(ws) || this.isAlive(ws, now)) continue;
      try {
        ws.close(4002, "timeout");
      } catch {
        // Already closing.
      }
      await this.onDisconnect(ws);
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
      matchPlayers: this.matchPlayers,
      mode: this.mode,
    };
    await this.ctx.storage.put(STORAGE_KEY, saved);
  }

  private broadcast(exclude?: WebSocket): void {
    const payloads = statePayloads(
      {
        connected: [this.isConnected(0, exclude), this.isConnected(1, exclude)],
        rematchVotes: this.rematchVotes,
        bots: [this.seats[0]?.kind === "ai", this.seats[1]?.kind === "ai"],
        disconnectForfeit: this.disconnectForfeitStatus(),
      },
      this.match,
    );
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att) continue;
      try {
        ws.send(payloads[att.slot]);
      } catch {
        // The socket is closing; its close handler will clean up.
      }
    }
  }

  private disconnectForfeitStatus(): RoomStatus["disconnectForfeit"] {
    const watch = this.disconnectWatch;
    if (!watch || !this.isRunning()) return null;
    const remainingMs = Math.max(0, this.config.disconnectForfeitMs - (Date.now() - watch.sinceMs));
    return { slot: watch.slot, remainingMs };
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Ignore sockets that are already closing.
    }
  }
}
