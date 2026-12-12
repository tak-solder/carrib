import { describe, expect, it } from "vitest";
import { cellKey, findPath, inBounds, isConnected, sameCell } from "../src/shared/grid";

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

describe("findPath", () => {
  it("returns an empty path when already at the target", () => {
    expect(findPath(size, new Set(), { x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
  });

  it("returns null for a target outside the board or on a blocked cell", () => {
    expect(findPath(size, new Set(), { x: 0, y: 0 }, { x: 4, y: 0 })).toBeNull();
    expect(findPath(size, new Set(["2,0"]), { x: 0, y: 0 }, { x: 2, y: 0 })).toBeNull();
  });

  it("returns null when the target is walled off", () => {
    // Column x=1 fully blocked: the right side cannot be reached from the left.
    const blocked = new Set(["1,0", "1,1", "1,2"]);
    expect(findPath(size, blocked, { x: 0, y: 0 }, { x: 3, y: 2 })).toBeNull();
  });

  it("finds a path of Manhattan length on an open board, ending on the target", () => {
    const path = findPath(size, new Set(), { x: 0, y: 0 }, { x: 3, y: 2 });
    expect(path).toHaveLength(5);
    expect(path?.at(-1)).toEqual({ x: 3, y: 2 });
  });

  it("only takes orthogonal single steps and never walks through blocked cells", () => {
    const blocked = new Set(["1,0", "1,1", "3,1", "3,2"]);
    const from = { x: 0, y: 0 };
    const path = findPath(size, blocked, from, { x: 3, y: 0 });
    expect(path).not.toBeNull();
    let previous = from;
    for (const cell of path!) {
      expect(Math.abs(cell.x - previous.x) + Math.abs(cell.y - previous.y)).toBe(1);
      expect(blocked.has(cellKey(cell))).toBe(false);
      expect(inBounds(size, cell)).toBe(true);
      previous = cell;
    }
  });
});

describe("isConnected", () => {
  it("treats an empty board and a fully blocked board as connected", () => {
    expect(isConnected(size, new Set())).toBe(true);
    const all = new Set<string>();
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) all.add(cellKey({ x, y }));
    expect(isConnected(size, all)).toBe(true);
  });

  it("detects a single enclosed corner cell", () => {
    expect(isConnected(size, new Set(["1,0"]))).toBe(true);
    expect(isConnected(size, new Set(["1,0", "0,1"]))).toBe(false);
  });

  it("does not count diagonal contact as a connection", () => {
    // (0,0) only touches (1,1) diagonally.
    expect(isConnected({ width: 2, height: 2 }, new Set(["1,0", "0,1"]))).toBe(false);
  });
});
