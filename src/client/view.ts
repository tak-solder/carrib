import type { GameConfig } from "../shared/config";
import { isHomeCell } from "../shared/game";
import { findPath, sameCell } from "../shared/grid";
import type { Cell, Command, PlayerIndex, PublicMatchState, Unit, Wall, WallPlacement } from "../shared/types";
import { blockedEdges, wallFromSegment } from "../shared/walls";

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

/*
 * Touch controls. On a touch screen there is no hover and no right-click, so
 * one finger does everything by where it starts:
 * - From a squad, drag to a cell and let go: the squad goes there.
 * - From anywhere else, drag along a border: a two-cell wall snaps to the
 *   nearest grid line and is placed when the finger lifts.
 * - A tap without dragging works like a mouse click.
 */

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** A finger that moves less than this far, in cells, taps instead of dragging. */
export const TAP_SLOP = 0.3;

/**
 * A touch grabs a squad when it lands on the squad's square (the cell-sized
 * square around where the squad is drawn), so drags that start next to a
 * squad still draw walls.
 */
export const GRAB_REACH = 0.5;

/** Whether a finger that went from `start` to `end` (screen, cell units) only tapped. */
export function isTap(start: Cell, end: Cell): boolean {
  return Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) < TAP_SLOP;
}

/**
 * The squad a touch at `touch` grabs: of the squads whose square holds the
 * touch, the one nearest to it, so two squads side by side are told apart by
 * which one the finger is closer to. `centers` are where the squads are drawn,
 * as screen points in cell units. Returns the index into `centers`, or -1.
 */
export function grabbedUnit(centers: readonly Cell[], touch: Cell, reach = GRAB_REACH): number {
  let best = -1;
  let bestDistance = Infinity;
  centers.forEach((c, i) => {
    if (Math.max(Math.abs(c.x - touch.x), Math.abs(c.y - touch.y)) > reach) return;
    const distance = Math.hypot(c.x - touch.x, c.y - touch.y);
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  });
  return best;
}

/**
 * The wall a finger stroke from `start` to `end` (screen, cell units) places.
 * A stroke that runs more up and down than sideways draws a vertical line,
 * otherwise a horizontal one. The wall snaps to the inner grid line of that
 * direction nearest to the stroke, and is two cells long, centred on the grid
 * point nearest to the middle of the stroke. Returns `null` for a stroke too
 * short to tell its direction.
 */
export function wallFromStroke(config: GameConfig, you: PlayerIndex, start: Cell, end: Cell): WallPlacement | null {
  if (isTap(start, end)) return null;
  const { cols, rows } = screenSize(config);
  const vertical = Math.abs(end.y - start.y) > Math.abs(end.x - start.x);
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const x = clamp(Math.round(mid.x), 1, cols - 1);
  const y = clamp(Math.round(mid.y), 1, rows - 1);
  const [a, b] = vertical
    ? [
        { x, y: y - 1 },
        { x, y: y + 1 },
      ]
    : [
        { x: x - 1, y },
        { x: x + 1, y },
      ];
  return wallFromSegment(fromScreenPoint(config, you, a), fromScreenPoint(config, you, b));
}

/**
 * The order that sends a squad to a cell, or `null` if there is nothing to
 * send. A squad with a package goes there after delivering it, so pointing at
 * the squad itself means nothing then: it would come back to where it happened
 * to be. `now` skips the delivery, see the `move` command.
 */
export function moveOrder(unit: Unit, to: Cell, now = false): Extract<Command, { type: "move" }> | null {
  if (now) return { type: "move", unitId: unit.id, to, now };
  if (unit.carrying !== null && sameCell(unit, to)) return null;
  return { type: "move", unitId: unit.id, to };
}

/**
 * What a click, or a tap, on a cell does during a match: select another of
 * your squads standing there, or send the selected one. With Shift held it
 * always sends the selected one, and right away even if it has a package.
 */
export function pressDuringMatch(
  units: readonly Unit[],
  selectedIndex: number,
  cell: Cell,
  shiftKey: boolean,
): { select: number } | { order: Command } | null {
  const pressed = units.findIndex((u) => sameCell(u, cell));
  if (pressed >= 0 && pressed !== selectedIndex && !shiftKey) return { select: pressed };
  const unit = units[selectedIndex];
  const order = unit ? moveOrder(unit, cell, shiftKey) : null;
  return order && { order };
}

/**
 * The cells a squad with a package will walk through from where it delivers to
 * `to`, both included, with the walls that stand now. `null` while it is not
 * on its way home.
 */
export function routeAfterDelivery(config: GameConfig, match: PublicMatchState, unit: Unit, to: Cell): Cell[] | null {
  const home = unit.path.find((c) => isHomeCell(config, c, unit.owner));
  if (unit.carrying === null || !home) return null;
  const size = { width: config.boardWidth, height: config.boardHeight };
  const rest = findPath(size, blockedEdges(match.walls), home, to);
  return rest && [home, ...rest];
}
