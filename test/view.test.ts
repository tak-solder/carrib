import { describe, expect, it } from "vitest";
import {
  fromScreenCell,
  fromScreenPoint,
  screenSize,
  toScreenCell,
  toScreenPoint,
  unitIndex,
  unitIndexForNumber,
  unitNumber,
  WALL_FADE_MS,
  wallAtScreenPoint,
  wallOpacity,
} from "../src/client/view";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { createMatch, homeColumn } from "../src/shared/game";
import type { Cell, PlayerIndex, Wall, WallPlacement } from "../src/shared/types";
import { wallInBounds, wallSegment } from "../src/shared/walls";

// A board that is not square, so mixed-up width and height show up.
const config: GameConfig = { ...DEFAULT_CONFIG, boardWidth: 9, boardHeight: 5 };
const players: PlayerIndex[] = [0, 1];

function allCells(c: GameConfig) {
  const cells = [];
  for (let x = 0; x < c.boardWidth; x++) for (let y = 0; y < c.boardHeight; y++) cells.push({ x, y });
  return cells;
}

describe("board view", () => {
  it("turns the board so that rows on screen run along the board's width", () => {
    expect(screenSize(config)).toEqual({ cols: 5, rows: 9 });
  });

  it.each(players)("shows player %i's own home as the bottom row and the opponent's as the top row", (you) => {
    const { rows } = screenSize(config);
    const opponent = you === 0 ? 1 : 0;
    for (let y = 0; y < config.boardHeight; y++) {
      expect(toScreenCell(config, you, { x: homeColumn(config, you), y }).y).toBe(rows - 1);
      expect(toScreenCell(config, you, { x: homeColumn(config, opponent), y }).y).toBe(0);
    }
  });

  it.each(players)("maps every screen cell back to the board cell it shows, for player %i", (you) => {
    const seen = new Set<string>();
    for (const cell of allCells(config)) {
      const screen = toScreenCell(config, you, cell);
      expect(fromScreenCell(config, you, screen)).toEqual(cell);
      seen.add(`${screen.x},${screen.y}`);
    }
    expect(seen.size).toBe(config.boardWidth * config.boardHeight);
  });

  it.each(players)("returns null for clicks outside the board, for player %i", (you) => {
    const { cols, rows } = screenSize(config);
    for (const screen of [
      { x: -1, y: 0 },
      { x: 0, y: -1 },
      { x: cols, y: 0 },
      { x: 0, y: rows },
    ]) {
      expect(fromScreenCell(config, you, screen)).toBeNull();
    }
  });

  it("puts a cell's center at the center of its screen cell", () => {
    for (const you of players) {
      for (const cell of allCells(config)) {
        const p = toScreenPoint(config, you, { x: cell.x + 0.5, y: cell.y + 0.5 });
        const s = toScreenCell(config, you, cell);
        expect(p).toEqual({ x: s.x + 0.5, y: s.y + 0.5 });
      }
    }
  });

  it("shows player 1 the same board as player 0, turned half a circle", () => {
    const { cols, rows } = screenSize(config);
    for (const cell of allCells(config)) {
      const a = toScreenCell(config, 0, cell);
      const b = toScreenCell(config, 1, cell);
      expect(b).toEqual({ x: cols - 1 - a.x, y: rows - 1 - a.y });
    }
  });

  it("moves a unit walking toward the opponent upward on screen for both players", () => {
    // Player 0 walks toward larger x, player 1 toward smaller x.
    const step0 = [toScreenPoint(config, 0, { x: 2.5, y: 2.5 }), toScreenPoint(config, 0, { x: 3.5, y: 2.5 })];
    const step1 = [toScreenPoint(config, 1, { x: 6.5, y: 2.5 }), toScreenPoint(config, 1, { x: 5.5, y: 2.5 })];
    expect(step0[1]!.y).toBeLessThan(step0[0]!.y);
    expect(step1[1]!.y).toBeLessThan(step1[0]!.y);
  });

  it.each(players)("numbers player %i's squads 1, 2, 3 from left to right at the start", (you) => {
    for (const c of [config, DEFAULT_CONFIG]) {
      const own = createMatch(c, 1).units.filter((u) => u.owner === you);
      const byScreenX = [...own].sort((a, b) => toScreenCell(c, you, a).x - toScreenCell(c, you, b).x);
      expect(byScreenX.map((u) => unitNumber(c, you, unitIndex(u.id)))).toEqual([1, 2, 3]);
    }
  });

  it.each(players)("maps each number key back to the squad that shows that number, for player %i", (you) => {
    for (let index = 0; index < config.unitsPerPlayer; index++) {
      const n = unitNumber(config, you, index);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(config.unitsPerPlayer);
      expect(unitIndexForNumber(config, you, n)).toBe(index);
    }
  });

  it("reads a squad's index from its id", () => {
    expect(unitIndex("p0-u0")).toBe(0);
    expect(unitIndex("p1-u2")).toBe(2);
  });
});

const allWalls = (c: GameConfig): WallPlacement[] => {
  const walls: WallPlacement[] = [];
  for (let x = 0; x <= c.boardWidth - 2; x++) {
    for (let y = 0; y <= c.boardHeight - 2; y++) {
      walls.push({ x, y, orientation: "vertical" }, { x, y, orientation: "horizontal" });
    }
  }
  return walls;
};

describe("picking a wall with the pointer", () => {
  it.each(players)("turns screen points back into board points, for player %i", (you) => {
    for (const point of [
      { x: 0, y: 0 },
      { x: 2.5, y: 3.25 },
      { x: 5, y: 9 },
    ]) {
      expect(toScreenPoint(config, you, fromScreenPoint(config, you, point))).toEqual(point);
    }
  });

  it.each(players)("gives back every wall when pointing near its middle along its line, for player %i", (you) => {
    for (const wall of allWalls(config)) {
      const [a, b] = wallSegment(wall).map((p) => toScreenPoint(config, you, p)) as [Cell, Cell];
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // A bit off the middle, along the wall, and a little to one side.
      const along = { x: (b.x - a.x) * 0.15, y: (b.y - a.y) * 0.15 };
      const side = { x: along.y * 0.5, y: along.x * 0.5 };
      const point = { x: middle.x + along.x + side.x, y: middle.y + along.y + side.y };
      expect(wallAtScreenPoint(config, you, point)).toEqual(wall);
    }
  });

  it("keeps walls on the board when pointing at its edge", () => {
    const { cols, rows } = screenSize(config);
    for (const you of players) {
      for (const point of [
        { x: 0, y: 0.1 },
        { x: cols, y: rows - 0.1 },
        { x: 0.1, y: rows },
      ]) {
        const wall = wallAtScreenPoint(config, you, point);
        expect(wall).not.toBeNull();
        expect(wallInBounds({ width: config.boardWidth, height: config.boardHeight }, wall!)).toBe(true);
      }
      expect(wallAtScreenPoint(config, you, { x: -0.5, y: 2 })).toBeNull();
      expect(wallAtScreenPoint(config, you, { x: 2, y: rows + 0.5 })).toBeNull();
    }
  });
});

describe("fading walls", () => {
  const wall = (expiresAtMs: number | null): Wall => ({ x: 1, y: 1, orientation: "vertical", owner: 0, expiresAtMs });

  it("draws walls that stay fully opaque", () => {
    expect(wallOpacity(wall(null), 999_999)).toBe(1);
  });

  it("starts fading 5 seconds before a wall disappears and is gone when it does", () => {
    const w = wall(30_000);
    expect(WALL_FADE_MS).toBe(5_000);
    expect(wallOpacity(w, 0)).toBe(1);
    expect(wallOpacity(w, 25_000)).toBe(1);
    expect(wallOpacity(w, 27_500)).toBeCloseTo(0.5);
    expect(wallOpacity(w, 29_000)).toBeCloseTo(0.2);
    expect(wallOpacity(w, 30_000)).toBe(0);
    expect(wallOpacity(w, 31_000)).toBe(0);
  });
});
