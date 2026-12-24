/**
 * Tunable game rules. Everything that is still being balanced lives here so it
 * can be changed in one place.
 */
export interface GameConfig {
  boardWidth: number;
  boardHeight: number;
  unitsPerPlayer: number;
  /** Length of a match once it starts, in milliseconds. */
  matchDurationMs: number;
  /**
   * Countdown before the match starts. Players place their units in their
   * home zone during it; the opponent's units stay hidden until it ends.
   */
  countdownMs: number;
  /** Server simulation step. */
  tickMs: number;
  /** Time a unit needs to move one cell. */
  moveMsPerCell: number;
  package: {
    spawnIntervalMs: number;
    maxOnBoard: number;
    /**
     * Where packages spawn: up to this many rows from the middle row toward
     * each home (0: only the middle row), and up to this many cells to each
     * side of the middle of that row. Cells off the board are left out.
     */
    spawnRowsFromMiddle: number;
    spawnCellsToEachSide: number;
    points: number;
  };
  wall: {
    initialStock: number;
    maxStock: number;
    /** Time to regain one wall at the base rate. */
    regenMs: number;
    /**
     * Regen speed multiplier indexed by how many of the player's units are
     * standing in their home zone (0, 1, 2, ...). The last entry
     * also covers any larger count.
     */
    homeRegenMultiplier: readonly number[];
    /** How long a placed wall stays. `null` keeps walls until the match ends. */
    lifetimeMs: number | null;
  };
  /** How often an AI opponent is asked for a decision. */
  aiDecisionIntervalMs: number;
  /**
   * In a match between two people, a player who alone stays disconnected
   * this long loses. Nothing happens while both are disconnected.
   */
  disconnectForfeitMs: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  boardWidth: 11,
  boardHeight: 11,
  unitsPerPlayer: 2,
  matchDurationMs: 180_000,
  countdownMs: 5_000,
  tickMs: 100,
  moveMsPerCell: 500,
  package: {
    spawnIntervalMs: 3_000,
    maxOnBoard: 4,
    // The whole middle row, from one edge to the other.
    spawnRowsFromMiddle: 0,
    spawnCellsToEachSide: 5,
    points: 1,
  },
  wall: {
    initialStock: 1,
    maxStock: 5,
    regenMs: 15_000,
    homeRegenMultiplier: [1, 1.5, 2],
    lifetimeMs: 30_000,
  },
  aiDecisionIntervalMs: 1_000,
  disconnectForfeitMs: 15_000,
};

/** Rule sets a room can be played with. The first person in an empty room picks one. */
export type GameMode = "normal" | "easy";

export const GAME_MODES: readonly GameMode[] = ["normal", "easy"];

/**
 * Fewer things to watch: one squad each and packages half as often. The home
 * regen bonus still tops out at twice as fast, here with the one squad home.
 */
export const EASY_CONFIG: GameConfig = {
  ...DEFAULT_CONFIG,
  unitsPerPlayer: 1,
  package: { ...DEFAULT_CONFIG.package, spawnIntervalMs: DEFAULT_CONFIG.package.spawnIntervalMs * 2 },
  wall: { ...DEFAULT_CONFIG.wall, homeRegenMultiplier: [1, 2] },
};

export const MODE_CONFIGS: Record<GameMode, GameConfig> = {
  normal: DEFAULT_CONFIG,
  easy: EASY_CONFIG,
};

/** Reads a mode from a URL parameter. Anything unknown means the normal rules. */
export function parseGameMode(value: string | null | undefined): GameMode {
  return GAME_MODES.find((mode) => mode === value) ?? "normal";
}
