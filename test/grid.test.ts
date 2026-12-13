import { describe, expect, it } from "vitest";
import { cellKey, edgeKey, findPath, inBounds, isConnected, sameCell } from "../src/shared/grid";

const size = { width: 4, height: 3 };

describe("inBounds", () => {
  it("accepts the four corners and rejects one step outside", () => {
    expect(inBounds(size, { x: 0, y: 0 })).toBe(true);
    expect(inBounds(size, { x: 3, y: 2 })).toBe(true);
    expect(inBounds(size, { x: -1, y: 0 })).toBe(false);
    expect(inBounds(size, { x: 0, y: -1 })).toBe(false);
    expect(inBounds(size, { x: 4, y: 0 })).toBe(false);
    expect(inBounds(size, { x: 0, y: 3 })).toBe(false);
  });
});

describe("cellKey / sameCell", () => {
  it("gives distinct keys to cells that only differ in sign or order", () => {
    expect(cellKey({ x: 1, y: 2 })).not.toBe(cellKey({ x: 2, y: 1 }));
    expect(cellKey({ x: 1, y: 11 })).not.toBe(cellKey({ x: 11, y: 1 }));
    expect(sameCell({ x: 1, y: 2 }, { x: 1, y: 2 })).toBe(true);
    expect(sameCell({ x: 1, y: 2 }, { x: 2, y: 1 })).toBe(false);
  });
});

/** Keys for the borders between each pair of cells. */
const borders = (...pairs: [[number, number], [number, number]][]) =>
  new Set(pairs.map(([a, b]) => edgeKey({ x: a[0], y: a[1] }, { x: b[0], y: b[1] })));

describe("edgeKey", () => {
  it("gives the same key to a border whichever side comes first", () => {
    expect(edgeKey({ x: 1, y: 2 }, { x: 2, y: 2 })).toBe(edgeKey({ x: 2, y: 2 }, { x: 1, y: 2 }));
    expect(edgeKey({ x: 1, y: 2 }, { x: 1, y: 3 })).toBe(edgeKey({ x: 1, y: 3 }, { x: 1, y: 2 }));
    expect(edgeKey({ x: 1, y: 2 }, { x: 2, y: 2 })).not.toBe(edgeKey({ x: 1, y: 2 }, { x: 1, y: 3 }));
  });
});

describe("findPath", () => {
  it("returns an empty path when already at the target", () => {
    expect(findPath(size, new Set(), { x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
  });

  it("returns null for a target outside the board", () => {
    expect(findPath(size, new Set(), { x: 0, y: 0 }, { x: 4, y: 0 })).toBeNull();
  });

  it("returns null when the target is walled off", () => {
    // Every border between column 1 and column 2 is closed.
    const blocked = borders(
      [
        [1, 0],
        [2, 0],
      ],
      [
        [1, 1],
        [2, 1],
      ],
      [
        [1, 2],
        [2, 2],
      ],
    );
    expect(findPath(size, blocked, { x: 0, y: 0 }, { x: 3, y: 2 })).toBeNull();
  });

  it("finds a path of Manhattan length on an open board, ending on the target", () => {
    const path = findPath(size, new Set(), { x: 0, y: 0 }, { x: 3, y: 2 });
    expect(path).toHaveLength(5);
    expect(path?.at(-1)).toEqual({ x: 3, y: 2 });
  });

  it("only takes orthogonal single steps and never crosses a closed border", () => {
    const blocked = borders(
      [
        [0, 0],
        [1, 0],
      ],
      [
        [0, 1],
        [1, 1],
      ],
      [
        [2, 1],
        [3, 1],
      ],
      [
        [2, 0],
        [3, 0],
      ],
    );
    const from = { x: 0, y: 0 };
    const path = findPath(size, blocked, from, { x: 3, y: 0 });
    expect(path).not.toBeNull();
    let previous = from;
    for (const cell of path!) {
      expect(Math.abs(cell.x - previous.x) + Math.abs(cell.y - previous.y)).toBe(1);
      expect(blocked.has(edgeKey(previous, cell))).toBe(false);
      expect(inBounds(size, cell)).toBe(true);
      previous = cell;
    }
    // Down column 0, along the bottom row, then up column 3.
    expect(path).toHaveLength(7);
  });

  it("can stand next to a closed border and walk along it", () => {
    const blocked = borders(
      [
        [0, 0],
        [0, 1],
      ],
      [
        [1, 0],
        [1, 1],
      ],
    );
    expect(findPath(size, blocked, { x: 0, y: 0 }, { x: 2, y: 0 })).toEqual([
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ]);
  });
});

describe("isConnected", () => {
  it("treats an open board as connected", () => {
    expect(isConnected(size, new Set())).toBe(true);
  });

  it("detects a single enclosed corner cell", () => {
    expect(
      isConnected(
        size,
        borders([
          [0, 0],
          [1, 0],
        ]),
      ),
    ).toBe(true);
    expect(
      isConnected(
        size,
        borders(
          [
            [0, 0],
            [1, 0],
          ],
          [
            [0, 0],
            [0, 1],
          ],
        ),
      ),
    ).toBe(false);
  });

  it("detects a wall line from edge to edge", () => {
    const almost = borders(
      [
        [1, 0],
        [2, 0],
      ],
      [
        [1, 1],
        [2, 1],
      ],
    );
    expect(isConnected(size, almost)).toBe(true);
    expect(
      isConnected(
        size,
        new Set([
          ...almost,
          ...borders([
            [1, 2],
            [2, 2],
          ]),
        ]),
      ),
    ).toBe(false);
  });
});
