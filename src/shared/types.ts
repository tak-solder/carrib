export type PlayerIndex = 0 | 1;

export interface Cell {
  x: number;
  y: number;
}

export interface Unit {
  id: string;
  owner: PlayerIndex;
  /** The cell the unit currently stands on (or is leaving). */
  x: number;
  y: number;
  /** Where the player told the unit to go. */
  target: Cell | null;
  /** Remaining cells to walk through, next cell first. */
  path: Cell[];
  /** Time spent moving toward `path[0]`. */
  progressMs: number;
  /** Points of the package being carried, or `null`. */
  carrying: number | null;
  /**
   * Match time at which the unit stopped because a wall was placed on its
   * target, or `null`. The owner's client shows a notice when this changes.
   */
  targetBlockedAtMs: number | null;
}

export interface Wall extends Cell {
  owner: PlayerIndex;
  /** Match time at which the wall disappears, or `null` if it stays. */
  expiresAtMs: number | null;
}

export interface Package extends Cell {
  id: string;
  points: number;
}

export interface PlayerState {
  score: number;
  wallStock: number;
  /** Progress toward the next wall, in base-rate milliseconds. */
  wallRegenProgressMs: number;
}

/** During "countdown" players place their units; nothing moves yet. */
export type MatchPhase = "countdown" | "playing" | "finished";

export interface MatchState {
  phase: MatchPhase;
  countdownRemainingMs: number;
  /** Time elapsed since the match started (excluding the countdown). */
  elapsedMs: number;
  units: Unit[];
  walls: Wall[];
  packages: Package[];
  players: [PlayerState, PlayerState];
  nextPackageSpawnAtMs: number;
  winner: PlayerIndex | "draw" | null;
  /** The player who lost by staying disconnected, or `null` if the match ran its course. */
  forfeitedBy: PlayerIndex | null;
  rngState: number;
  nextId: number;
}

/**
 * What players and AI opponents get to see. The random number generator state
 * is left out so nobody can predict where packages will appear, and during the
 * countdown the opponent's units are left out so their placement stays secret.
 */
export type PublicMatchState = Omit<MatchState, "rngState" | "nextId">;

/**
 * Everything a player can do. Human input and future AI opponents both produce
 * these commands, so the simulation does not care who is playing.
 */
export type Command =
  | { type: "move"; unitId: string; to: Cell }
  | { type: "placeWall"; at: Cell }
  /** Before the match: put a unit on a cell of your home zone. */
  | { type: "placeUnit"; unitId: string; at: Cell };

export type CommandRejection =
  | "not_playing"
  | "not_placing"
  | "not_your_home"
  | "unknown_unit"
  | "not_your_unit"
  | "out_of_bounds"
  | "blocked"
  | "occupied"
  | "home_zone"
  | "no_stock"
  | "would_split_board";

export type CommandResult = { ok: true } | { ok: false; reason: CommandRejection };
