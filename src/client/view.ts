import type { GameConfig } from "../shared/config";
import type { Cell, PlayerIndex } from "../shared/types";

/**
 * The server keeps player 0's home on the left column and player 1's on the
 * right. On screen every player sees the board turned so that their own home
 * is the bottom row and the opponent's is the top row. Player 1's view is
 * player 0's turned half a circle, so both players see the same board, each
 * from their own side.
 *
 * Points here are in cell units, where the center of cell (x, y) is
 * (x + 0.5, y + 0.5), so they also work for units drawn part-way between cells.
 */

/** Size of the board on screen, in cells. */
export function screenSize(config: GameConfig): { cols: number; rows: number } {
  return { cols: config.boardHeight, rows: config.boardWidth };
}

/** Turns a board point into a screen point, both in cell units. */
export function toScreenPoint(config: GameConfig, you: PlayerIndex, point: Cell): Cell {
  return you === 0 ? { x: point.y, y: config.boardWidth - point.x } : { x: config.boardHeight - point.y, y: point.x };
}

/** The screen cell that shows a board cell. */
export function toScreenCell(config: GameConfig, you: PlayerIndex, cell: Cell): Cell {
  const p = toScreenPoint(config, you, { x: cell.x + 0.5, y: cell.y + 0.5 });
  return { x: Math.floor(p.x), y: Math.floor(p.y) };
}

/** The board cell shown at a screen cell, or `null` outside the board. */
export function fromScreenCell(config: GameConfig, you: PlayerIndex, screen: Cell): Cell | null {
  const { cols, rows } = screenSize(config);
  if (screen.x < 0 || screen.y < 0 || screen.x >= cols || screen.y >= rows) return null;
  return you === 0
    ? { x: config.boardWidth - 1 - screen.y, y: screen.x }
    : { x: screen.y, y: config.boardHeight - 1 - screen.x };
}

/** Index of a squad among its owner's squads, from its id (`p1-u2` is 2). */
export function unitIndex(unitId: string): number {
  return Number(unitId.split("-u")[1]);
}

/**
 * The number shown on a squad and used by the 1/2/3 keys. Squads start along
 * the home row in index order, and player 1 sees that row from the other side,
 * so player 1's numbers run the other way. Both players then see 1, 2, 3 from
 * left to right at the start of a match.
 */
export function unitNumber(config: GameConfig, you: PlayerIndex, index: number): number {
  return you === 0 ? index + 1 : config.unitsPerPlayer - index;
}

/** The squad index shown with a number; the inverse of `unitNumber`. */
export function unitIndexForNumber(config: GameConfig, you: PlayerIndex, number: number): number {
  return you === 0 ? number - 1 : config.unitsPerPlayer - number;
}
