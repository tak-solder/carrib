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
  /**
   * Where the player told the unit to go now. A unit carrying a package with
   * no target walks to the nearest cell of its home zone by itself.
   */
  target: Cell | null;
  /**
   * Where a unit carrying a package goes once it has delivered it, or `null`
   * to stay home. Only its owner gets to see it.
   */
  nextTarget: Cell | null;
  /** Remaining cells to walk through, next cell first. */
  path: Cell[];
  /** Time spent moving toward `path[0]`. */
  progressMs: number;
  /** Points of the package being carried, or `null`. */
  carrying: number | null;
}

/**
 * Which way a wall runs, in board coordinates (player 0's home is the column
 * x = 0). Screens turn the board, so it may look the other way on screen.
 */
export type WallOrientation = "horizontal" | "vertical";

/**
 * Where a wall stands. Walls lie on the borders between cells and are two
 * cells long, like in Quoridor. (x, y) is the top-left cell of the 2x2 block
 * whose middle point is the wall's center:
 *
 * - `vertical`: between columns x and x + 1, along rows y and y + 1.
 * - `horizontal`: between rows y and y + 1, along columns x and x + 1.
 */
export interface WallPlacement extends Cell {
  orientation: WallOrientation;
}

export interface Wall extends WallPlacement {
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
 * is left out so nobody can predict where packages will appear, during the
 * countdown the opponent's units are left out so their placement stays secret,
 * and the opponent's `nextTarget`s always read `null`.
 */
export type PublicMatchState = Omit<MatchState, "rngState" | "nextId">;

/**
 * Everything a player can do. Human input and future AI opponents both produce
 * these commands, so the simulation does not care who is playing.
 */
export type Command =
  /**
   * Send a unit to a cell. One that is carrying a package goes home first and
   * on to the cell after delivering, unless the cell is in its home zone (then
   * it delivers there and stays) or `now` is set (then it goes straight to the
   * cell, and home from there). `now` makes no difference to other units.
   */
  | { type: "move"; unitId: string; to: Cell; now?: boolean }
  | { type: "placeWall"; at: Cell; orientation: WallOrientation }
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
  | "unit_crossing"
  | "home_zone"
  | "no_stock"
  | "would_split_board";

export type CommandResult = { ok: true } | { ok: false; reason: CommandRejection };
