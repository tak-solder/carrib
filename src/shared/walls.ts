import { edgeKey, type GridSize } from "./grid";
import type { Cell, WallOrientation, WallPlacement } from "./types";

/** A border between two cells that share a side. */
export type Edge = readonly [Cell, Cell];

/** True if the wall lies fully on the board. Walls never hang over the edge. */
export function wallInBounds(size: GridSize, wall: WallPlacement): boolean {
  return wall.x >= 0 && wall.y >= 0 && wall.x <= size.width - 2 && wall.y <= size.height - 2;
}

/** The two borders a wall closes. */
export function wallEdges(wall: WallPlacement): [Edge, Edge] {
  const { x, y } = wall;
  return wall.orientation === "vertical"
    ? [
        [
          { x, y },
          { x: x + 1, y },
        ],
        [
          { x, y: y + 1 },
          { x: x + 1, y: y + 1 },
        ],
      ]
    : [
        [
          { x, y },
          { x, y: y + 1 },
        ],
        [
          { x: x + 1, y },
          { x: x + 1, y: y + 1 },
        ],
      ];
}

/** The borders closed by `walls`, as keys for `findPath` and `isConnected`. */
export function blockedEdges(walls: readonly WallPlacement[]): Set<string> {
  const keys = new Set<string>();
  for (const wall of walls) for (const [a, b] of wallEdges(wall)) keys.add(edgeKey(a, b));
  return keys;
}

/**
 * The wall's two ends, as points in cell units: the top-left corner of cell
 * (x, y) is (x, y) and its center is (x + 0.5, y + 0.5).
 */
export function wallSegment(wall: WallPlacement): [Cell, Cell] {
  const { x, y } = wall;
  return wall.orientation === "vertical"
    ? [
        { x: x + 1, y },
        { x: x + 1, y: y + 2 },
      ]
    : [
        { x, y: y + 1 },
        { x: x + 2, y: y + 1 },
      ];
}

/**
 * The wall that runs from `a` to `b`, two points in cell units two cells apart
 * on one line, or `null` if they are not.
 */
export function wallFromSegment(a: Cell, b: Cell): WallPlacement | null {
  if (a.x === b.x && Math.abs(a.y - b.y) === 2) {
    return { x: a.x - 1, y: Math.min(a.y, b.y), orientation: "vertical" };
  }
  if (a.y === b.y && Math.abs(a.x - b.x) === 2) {
    return { x: Math.min(a.x, b.x), y: a.y - 1, orientation: "horizontal" };
  }
  return null;
}

/**
 * True if two walls cannot both stand: they share a border, or they cross at
 * their centers. Walls that only touch at an end, or meet in a T, are fine.
 */
export function wallsClash(a: WallPlacement, b: WallPlacement): boolean {
  if (a.orientation !== b.orientation) return a.x === b.x && a.y === b.y;
  return a.orientation === "vertical"
    ? a.x === b.x && Math.abs(a.y - b.y) <= 1
    : a.y === b.y && Math.abs(a.x - b.x) <= 1;
}

/**
 * The two walls that would close the border between two side-by-side cells:
 * one reaching toward smaller coordinates, one toward larger. Either may lie
 * partly off the board; check with `wallInBounds`.
 */
export function wallsAcross(a: Cell, b: Cell): [WallPlacement, WallPlacement] {
  const orientation: WallOrientation = a.y === b.y ? "vertical" : "horizontal";
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return orientation === "vertical"
    ? [
        { x, y: y - 1, orientation },
        { x, y, orientation },
      ]
    : [
        { x: x - 1, y, orientation },
        { x, y, orientation },
      ];
}
