import type { GameConfig } from "../shared/config";
import type { Cell, PlayerIndex, Wall, WallPlacement } from "../shared/types";
import { wallFromSegment } from "../shared/walls";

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
 * The number shown on a squad and used by the number keys. Squads start along
 * the home row in index order, and player 1 sees that row from the other side,
 * so player 1's numbers run the other way. Both players then see 1, 2, ... from
 * left to right at the start of a match.
 */
export function unitNumber(config: GameConfig, you: PlayerIndex, index: number): number {
  return you === 0 ? index + 1 : config.unitsPerPlayer - index;
}

/** The squad index shown with a number; the inverse of `unitNumber`. */
export function unitIndexForNumber(config: GameConfig, you: PlayerIndex, number: number): number {
  return you === 0 ? number - 1 : config.unitsPerPlayer - number;
}

/** Turns a screen point into a board point, both in cell units; the inverse of `toScreenPoint`. */
export function fromScreenPoint(config: GameConfig, you: PlayerIndex, point: Cell): Cell {
  return you === 0 ? { x: config.boardWidth - point.y, y: point.x } : { x: point.y, y: config.boardHeight - point.x };
}

/** How near a grid line, in cells, the pointer is taken to be pointing at a border. */
export const BORDER_REACH = 0.2;

/**
 * The inner grid line nearest to a screen point: whether it is a vertical
 * line (`x = at`) or a horizontal one (`y = at`), and how far away it is.
 * Lines on the edge of the board are left out, since no wall goes there.
 */
function nearestInnerLine(
  cols: number,
  rows: number,
  point: Cell,
): { vertical: boolean; at: number; distance: number } {
  const x = Math.min(Math.max(Math.round(point.x), 1), cols - 1);
  const y = Math.min(Math.max(Math.round(point.y), 1), rows - 1);
  const dx = Math.abs(point.x - x);
  const dy = Math.abs(point.y - y);
  return dx <= dy ? { vertical: true, at: x, distance: dx } : { vertical: false, at: y, distance: dy };
}

/** Whether a screen point is close enough to a border that walls can go on to show a wall there. */
export function nearBorder(config: GameConfig, point: Cell): boolean {
  const { cols, rows } = screenSize(config);
  if (point.x < 0 || point.y < 0 || point.x > cols || point.y > rows) return false;
  return nearestInnerLine(cols, rows, point).distance <= BORDER_REACH;
}

/**
 * The wall a pointer at `point` (screen, cell units) would place. It goes on
 * the inner grid line nearest to the pointer and always covers the one-cell
 * border next to the pointer. From there it reaches one more cell toward the
 * half of that border the pointer is in, or the other way at the board's
 * edge. Returns `null` off the board.
 */
export function wallAtScreenPoint(config: GameConfig, you: PlayerIndex, point: Cell): WallPlacement | null {
  const { cols, rows } = screenSize(config);
  if (point.x < 0 || point.y < 0 || point.x > cols || point.y > rows) return null;
  const line = nearestInnerLine(cols, rows, point);
  // Position along the line, and how many cells long the line is.
  const along = line.vertical ? point.y : point.x;
  const length = line.vertical ? rows : cols;
  const cell = Math.min(Math.floor(along), length - 1);
  const start = Math.min(Math.max(along - cell >= 0.5 ? cell : cell - 1, 0), length - 2);
  const [a, b] = line.vertical
    ? [
        { x: line.at, y: start },
        { x: line.at, y: start + 2 },
      ]
    : [
        { x: start, y: line.at },
        { x: start + 2, y: line.at },
      ];
  return wallFromSegment(fromScreenPoint(config, you, a), fromScreenPoint(config, you, b));
}

/**
 * The wall a right-click at `point` places. Right-click works outside wall
 * mode, where the preview shows only near a border, so it places a wall only
 * there too: what the player sees is what the click does. Returns `null`
 * elsewhere, and a right-click there does nothing.
 */
export function rightClickWall(config: GameConfig, you: PlayerIndex, point: Cell): WallPlacement | null {
  return nearBorder(config, point) ? wallAtScreenPoint(config, you, point) : null;
}

/** Walls fade out over the last this many milliseconds before they disappear. */
export const WALL_FADE_MS = 5_000;

/**
 * A fading wall stops at this opacity, so it still reads as a wall, and not as
 * the preview of one, until it is gone.
 */
export const WALL_MIN_OPACITY = 0.3;

/**
 * How opaque to draw a wall at match time `nowMs`: fully opaque until
 * `WALL_FADE_MS` before it disappears, then fading evenly down to
 * `WALL_MIN_OPACITY`, which it reaches as it disappears.
 */
export function wallOpacity(wall: Wall, nowMs: number): number {
  if (wall.expiresAtMs === null) return 1;
  const left = Math.min(Math.max((wall.expiresAtMs - nowMs) / WALL_FADE_MS, 0), 1);
  return WALL_MIN_OPACITY + (1 - WALL_MIN_OPACITY) * left;
}
