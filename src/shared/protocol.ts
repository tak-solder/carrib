import type { GameConfig, GameMode } from "./config";
import type { Command, CommandRejection, PlayerIndex, PublicMatchState } from "./types";

/** Messages a browser sends to its match room. */
export type ClientMessage = { type: "command"; command: Command } | { type: "rematch" };

/** Messages a match room sends to a browser. */
export type ServerMessage =
  | { type: "welcome"; you: PlayerIndex; mode: GameMode; config: GameConfig }
  | { type: "room_full" }
  | {
      type: "state";
      connected: [boolean, boolean];
      rematchVotes: [boolean, boolean];
      /** Which seats an AI opponent holds. */
      bots: [boolean, boolean];
      /**
       * The player who alone is disconnected from a running match between two
       * people, and how long until they lose for it. `null` otherwise.
       */
      disconnectForfeit: { slot: PlayerIndex; remainingMs: number } | null;
      /** `null` while waiting for the second player. */
      match: PublicMatchState | null;
    }
  | { type: "rejected"; reason: CommandRejection | "bad_message" | "rate_limited" };

/** Messages longer than this are rejected before parsing. */
export const MAX_CLIENT_MESSAGE_LENGTH = 512;

/**
 * Keep-alive. The room answers this exact text with `HEARTBEAT_PONG` without
 * waking up, so it costs nothing on Durable Objects.
 */
export const HEARTBEAT_PING = "ping";
export const HEARTBEAT_PONG = "pong";

export const ROOM_CODE_PATTERN = /^[A-Z0-9]{4,8}$/;
export const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function isCell(value: unknown): value is { x: number; y: number } {
  if (typeof value !== "object" || value === null) return false;
  const { x, y } = value as Record<string, unknown>;
  return Number.isInteger(x) && Number.isInteger(y);
}

/** Validates untrusted input from a socket. Returns `null` if malformed. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > MAX_CLIENT_MESSAGE_LENGTH) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const msg = data as Record<string, unknown>;
  if (msg.type === "rematch") return { type: "rematch" };
  if (msg.type !== "command" || typeof msg.command !== "object" || msg.command === null) return null;
  const cmd = msg.command as Record<string, unknown>;
  if (cmd.type === "move" && typeof cmd.unitId === "string" && cmd.unitId.length <= 32 && isCell(cmd.to)) {
    if (cmd.now !== undefined && typeof cmd.now !== "boolean") return null;
    const to = { x: cmd.to.x, y: cmd.to.y };
    return {
      type: "command",
      command: { type: "move", unitId: cmd.unitId, to, ...(cmd.now === undefined ? {} : { now: cmd.now }) },
    };
  }
  if (cmd.type === "placeUnit" && typeof cmd.unitId === "string" && cmd.unitId.length <= 32 && isCell(cmd.at)) {
    return { type: "command", command: { type: "placeUnit", unitId: cmd.unitId, at: { x: cmd.at.x, y: cmd.at.y } } };
  }
  if (
    cmd.type === "placeWall" &&
    isCell(cmd.at) &&
    (cmd.orientation === "horizontal" || cmd.orientation === "vertical")
  ) {
    return {
      type: "command",
      command: { type: "placeWall", at: { x: cmd.at.x, y: cmd.at.y }, orientation: cmd.orientation },
    };
  }
  return null;
}
