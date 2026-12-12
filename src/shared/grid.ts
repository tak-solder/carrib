import type { Cell } from "./types";

export interface GridSize {
  width: number;
  height: number;
}

const DIRECTIONS: readonly Cell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

export const cellKey = (c: Cell): string => `${c.x},${c.y}`;

export const sameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y;

export const inBounds = (size: GridSize, c: Cell): boolean =>
  c.x >= 0 && c.y >= 0 && c.x < size.width && c.y < size.height;

function neighbors(size: GridSize, c: Cell): Cell[] {
  return DIRECTIONS.map((d) => ({ x: c.x + d.x, y: c.y + d.y })).filter((n) => inBounds(size, n));
}

/**
 * Breadth-first shortest path on a 4-connected grid.
 * Returns the cells to walk through (excluding `from`, including `to`),
 * an empty array if already there, or `null` if unreachable.
 */
export function findPath(
  size: GridSize,
  blocked: ReadonlySet<string>,
  from: Cell,
  to: Cell,
): Cell[] | null {
  if (!inBounds(size, to) || blocked.has(cellKey(to))) return null;
  if (sameCell(from, to)) return [];
  const previous = new Map<string, Cell | null>([[cellKey(from), null]]);
  const queue: Cell[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    for (const next of neighbors(size, current)) {
      const key = cellKey(next);
      if (previous.has(key) || blocked.has(key)) continue;
      previous.set(key, current);
      if (sameCell(next, to)) {
        const path: Cell[] = [];
        let step: Cell | null = next;
        while (step && !sameCell(step, from)) {
          path.unshift(step);
          step = previous.get(cellKey(step)) ?? null;
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

/** True if every non-blocked cell can reach every other non-blocked cell. */
export function isConnected(size: GridSize, blocked: ReadonlySet<string>): boolean {
  let start: Cell | null = null;
  let open = 0;
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      if (!blocked.has(cellKey({ x, y }))) {
        open++;
        start ??= { x, y };
      }
    }
  }
  if (!start) return true;
  const seen = new Set<string>([cellKey(start)]);
  const queue: Cell[] = [start];
  for (let head = 0; head < queue.length; head++) {
    for (const next of neighbors(size, queue[head]!)) {
      const key = cellKey(next);
      if (seen.has(key) || blocked.has(key)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  return seen.size === open;
}

/**
 * Cells on the straight line from `from` to `to`, both included, as a
 * 4-connected chain: each cell shares a side with the one before it, so the
 * line has no diagonal gaps. At each step it moves along the axis that keeps
 * it closest to the true line; on a tie it moves along the longer axis.
 */
export function gridLine(from: Cell, to: Cell): Cell[] {
  const nx = Math.abs(to.x - from.x);
  const ny = Math.abs(to.y - from.y);
  const sx = Math.sign(to.x - from.x);
  const sy = Math.sign(to.y - from.y);
  const cells: Cell[] = [{ x: from.x, y: from.y }];
  let { x, y } = from;
  for (let ix = 0, iy = 0; ix < nx || iy < ny; ) {
    // Compare (ix + 0.5) / nx with (iy + 0.5) / ny without dividing.
    const xNext = (1 + 2 * ix) * ny;
    const yNext = (1 + 2 * iy) * nx;
    const stepX = iy >= ny || (ix < nx && (xNext < yNext || (xNext === yNext && nx >= ny)));
    if (stepX) {
      x += sx;
      ix++;
    } else {
      y += sy;
      iy++;
    }
    cells.push({ x, y });
  }
  return cells;
}
