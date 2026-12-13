import type { Difficulty } from "../shared/config";
import type { PlayerIndex } from "../shared/types";

/** Who sits in a seat: a person in a browser, or an AI opponent. */
export type Seat = { kind: "human"; playerId: string } | { kind: "ai"; bot: "simple"; difficulty: Difficulty };

export type Seats = [Seat | null, Seat | null];

export const SLOTS = [0, 1] as const satisfies readonly PlayerIndex[];

/** True if `playerId` already sits in one of the seats. */
export function holdsSeat(seats: Seats, playerId: string): boolean {
  return seats.some((seat) => seat?.kind === "human" && seat.playerId === playerId);
}

/**
 * Gives `playerId` its seat back if it already has one, or the first free
 * seat. Returns `null` if the room is full.
 */
export function claimHumanSeat(seats: Seats, playerId: string): PlayerIndex | null {
  for (const slot of SLOTS) {
    const seat = seats[slot];
    if (seat?.kind === "human" && seat.playerId === playerId) return slot;
  }
  for (const slot of SLOTS) {
    if (seats[slot] === null) {
      seats[slot] = { kind: "human", playerId };
      return slot;
    }
  }
  return null;
}

/** True when both seats are taken and every person in them is connected. */
export function seatsReady(seats: Seats, isConnected: (slot: PlayerIndex) => boolean): boolean {
  return SLOTS.every((slot) => {
    const seat = seats[slot];
    return seat !== null && (seat.kind === "ai" || isConnected(slot));
  });
}

/**
 * Frees the seats of people who are no longer connected and drops their
 * rematch votes. Used before a match starts and after it ends; during a match
 * seats stay reserved so a reload can rejoin. Returns true if anything changed.
 */
export function releaseDisconnected(
  seats: Seats,
  rematchVotes: [boolean, boolean],
  isConnected: (slot: PlayerIndex) => boolean,
): boolean {
  let changed = false;
  for (const slot of SLOTS) {
    if (seats[slot]?.kind === "human" && !isConnected(slot)) {
      seats[slot] = null;
      rematchVotes[slot] = false;
      changed = true;
    }
  }
  return changed;
}

/** AI seats always agree to a rematch. */
export function addAiRematchVotes(seats: Seats, rematchVotes: [boolean, boolean]): void {
  for (const slot of SLOTS) if (seats[slot]?.kind === "ai") rematchVotes[slot] = true;
}

export function hasHumanSeat(seats: Seats): boolean {
  return seats.some((seat) => seat?.kind === "human");
}

/**
 * Seats saved before the room went idle or restarted. People without an open
 * socket lose their seat, and a room left with only AI seats starts empty, so
 * nobody waits for someone who is not coming back.
 */
export function restoreSeats(
  seats: Seats,
  rematchVotes: [boolean, boolean],
  isConnected: (slot: PlayerIndex) => boolean,
): void {
  releaseDisconnected(seats, rematchVotes, isConnected);
  if (!hasHumanSeat(seats)) {
    seats[0] = null;
    seats[1] = null;
    rematchVotes[0] = false;
    rematchVotes[1] = false;
  }
}

/**
 * A socket counts as connected only while it is open and the browser was heard
 * from recently (a ping or the connection itself). A laptop that went to sleep
 * can leave a socket open on the server for a long time.
 */
export function isSocketAlive(open: boolean, lastHeardMs: number, nowMs: number, timeoutMs: number): boolean {
  return open && nowMs - lastHeardMs <= timeoutMs;
}
