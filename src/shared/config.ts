export type Difficulty = "easy" | "normal" | "hard";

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
     * standing in their home zone (0, 1, 2, 3+).
     */
    homeRegenMultiplier: readonly number[];
    /** How long a placed wall stays. `null` keeps walls until the match ends. */
    lifetimeMs: number | null;
  };
  /** How often an AI opponent is asked for a decision, by difficulty. */
  aiDecisionIntervalMs: Record<Difficulty, number>;
  /**
   * In a match between two people, a player who alone stays disconnected
   * this long loses. Nothing happens while both are disconnected.
   */
  disconnectForfeitMs: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  boardWidth: 11,
  boardHeight: 11,
  unitsPerPlayer: 3,
  matchDurationMs: 180_000,
  countdownMs: 5_000,
  tickMs: 100,
  moveMsPerCell: 500,
  package: {
    spawnIntervalMs: 4_000,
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
    homeRegenMultiplier: [1, 4 / 3, 5 / 3, 2],
    lifetimeMs: 30_000,
  },
  aiDecisionIntervalMs: { easy: 2_000, normal: 1_000, hard: 500 },
  disconnectForfeitMs: 15_000,
};
