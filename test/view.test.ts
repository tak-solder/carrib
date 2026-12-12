import { describe, expect, it } from "vitest";
import {
  fromScreenCell,
  screenSize,
  toScreenCell,
  toScreenPoint,
  unitIndex,
  unitIndexForNumber,
  unitNumber,
} from "../src/client/view";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { createMatch, homeColumn } from "../src/shared/game";
import type { PlayerIndex } from "../src/shared/types";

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
