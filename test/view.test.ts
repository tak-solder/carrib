import { describe, expect, it } from "vitest";
import {
  fromScreenCell,
  fromScreenPoint,
  grabbedUnit,
  isTap,
  screenSize,
  toScreenCell,
  toScreenPoint,
  unitIndex,
  unitIndexForNumber,
  unitNumber,
  nearBorder,
  rightClickWall,
  WALL_FADE_MS,
  WALL_MIN_OPACITY,
  wallAtScreenPoint,
  wallFromStroke,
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

  it.each(players)("numbers player %i's squads 1, 2, ... from left to right at the start", (you) => {
    for (const c of [config, DEFAULT_CONFIG, { ...DEFAULT_CONFIG, unitsPerPlayer: 3 }]) {
      const own = createMatch(c, 1).units.filter((u) => u.owner === you);
      const byScreenX = [...own].sort((a, b) => toScreenCell(c, you, a).x - toScreenCell(c, you, b).x);
      expect(byScreenX.map((u) => unitNumber(c, you, unitIndex(u.id)))).toEqual(
        Array.from({ length: c.unitsPerPlayer }, (_, i) => i + 1),
      );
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

  it.each(players)(
    "covers the one-cell border next to the pointer and reaches toward its half, for player %i",
    (you) => {
      const { cols, rows } = screenSize(config);
      const covers = (wall: WallPlacement, a: Cell, b: Cell) => {
        const [p, q] = wallSegment(wall).map((point) => toScreenPoint(config, you, point)) as [Cell, Cell];
        const inside = (c: Cell) =>
          c.x >= Math.min(p.x, q.x) &&
          c.x <= Math.max(p.x, q.x) &&
          c.y >= Math.min(p.y, q.y) &&
          c.y <= Math.max(p.y, q.y);
        return inside(a) && inside(b);
      };
      for (let line = 1; line < cols; line++) {
        for (let cell = 0; cell < rows; cell++) {
          for (const t of [0.2, 0.4, 0.5, 0.6, 0.8]) {
            for (const off of [-0.15, 0, 0.15]) {
              const wall = wallAtScreenPoint(config, you, { x: line + off, y: cell + t })!;
              expect(covers(wall, { x: line, y: cell }, { x: line, y: cell + 1 })).toBe(true);
              // Toward the pointer's half, or the other way where the board ends.
              const toward = t >= 0.5 ? (cell + 1 < rows ? cell + 2 : cell - 1) : cell > 0 ? cell - 1 : cell + 2;
              expect(
                covers(wall, { x: line, y: Math.min(cell, toward) }, { x: line, y: Math.max(cell + 1, toward) }),
              ).toBe(true);
            }
          }
        }
      }
      for (let line = 1; line < rows; line++) {
        for (let cell = 0; cell < cols; cell++) {
          for (const t of [0.3, 0.5, 0.7]) {
            const wall = wallAtScreenPoint(config, you, { x: cell + t, y: line + 0.1 })!;
            expect(covers(wall, { x: cell, y: line }, { x: cell + 1, y: line })).toBe(true);
          }
        }
      }
    },
  );

  it("only counts the pointer as near a border within 0.2 cells of an inner grid line", () => {
    const { cols, rows } = screenSize(config);
    expect(nearBorder(config, { x: 2.5, y: 2.5 })).toBe(false);
    expect(nearBorder(config, { x: 2.75, y: 2.5 })).toBe(false);
    expect(nearBorder(config, { x: 2.85, y: 2.5 })).toBe(true);
    expect(nearBorder(config, { x: 2.5, y: 3.1 })).toBe(true);
    // The board's own edge is not a border walls go on.
    expect(nearBorder(config, { x: 0.05, y: 2.5 })).toBe(false);
    expect(nearBorder(config, { x: cols - 0.05, y: 2.5 })).toBe(false);
    expect(nearBorder(config, { x: 2.5, y: rows + 1 })).toBe(false);
  });

  it.each(players)("places a wall with right-click only near a border, for player %i", (you) => {
    // The middle of a cell: no wall, as no preview shows there.
    expect(rightClickWall(config, you, { x: 2.5, y: 2.5 })).toBeNull();
    expect(rightClickWall(config, you, { x: 2.75, y: 2.5 })).toBeNull();
    // Near a border: the same wall the preview and wall mode would give.
    for (const point of [
      { x: 2.9, y: 2.5 },
      { x: 2.5, y: 3.1 },
    ]) {
      expect(rightClickWall(config, you, point)).toEqual(wallAtScreenPoint(config, you, point));
      expect(rightClickWall(config, you, point)).not.toBeNull();
    }
    // Wall mode still places a wall from the middle of a cell.
    expect(wallAtScreenPoint(config, you, { x: 2.5, y: 2.5 })).not.toBeNull();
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

const fadingWall = (expiresAtMs: number | null): Wall => ({
  x: 1,
  y: 1,
  orientation: "vertical",
  owner: 0,
  expiresAtMs,
});

describe("fading walls", () => {
  const wall = fadingWall;

  it("draws walls that stay fully opaque", () => {
    expect(wallOpacity(wall(null), 999_999)).toBe(1);
  });

  it("starts fading 5 seconds before a wall disappears and stops at 0.3", () => {
    const w = wall(30_000);
    expect(WALL_FADE_MS).toBe(5_000);
    expect(WALL_MIN_OPACITY).toBe(0.3);
    expect(wallOpacity(w, 0)).toBe(1);
    expect(wallOpacity(w, 25_000)).toBe(1);
    expect(wallOpacity(w, 27_500)).toBeCloseTo(0.65);
    expect(wallOpacity(w, 29_000)).toBeCloseTo(0.44);
    expect(wallOpacity(w, 30_000)).toBeCloseTo(0.3);
    expect(wallOpacity(w, 31_000)).toBeCloseTo(0.3);
  });
});

describe("touch controls", () => {
  it("tells a tap from a drag by how far the finger moved", () => {
    expect(isTap({ x: 1, y: 1 }, { x: 1.2, y: 0.8 })).toBe(true);
    expect(isTap({ x: 1, y: 1 }, { x: 1.4, y: 1 })).toBe(false);
  });

  it("grabs the squad whose square the finger lands on, the nearer one when two touch", () => {
    const centers = [
      { x: 1.5, y: 4.5 },
      { x: 2.5, y: 4.5 },
    ];
    expect(grabbedUnit(centers, { x: 1.4, y: 4.9 })).toBe(0);
    expect(grabbedUnit(centers, { x: 2.1, y: 4.2 })).toBe(1);
    // Right on the border between them: either is fine, but one is grabbed.
    expect(grabbedUnit(centers, { x: 2, y: 4.5 })).toBeGreaterThanOrEqual(0);
  });

  it("grabs nothing when the finger lands off every squad, so the drag draws a wall", () => {
    expect(grabbedUnit([{ x: 1.5, y: 4.5 }], { x: 3.5, y: 4.5 })).toBe(-1);
    expect(grabbedUnit([{ x: 1.5, y: 4.5 }], { x: 2.1, y: 4.5 })).toBe(-1);
    expect(grabbedUnit([], { x: 1, y: 1 })).toBe(-1);
  });

  it.each(players)("snaps a sideways stroke to the nearest horizontal line, for player %i", (you) => {
    // Screen 5 x 9 cells. A stroke a little below y = 3, across x 0.8..2.6.
    const wall = wallFromStroke(config, you, { x: 0.8, y: 3.1 }, { x: 2.6, y: 3.2 });
    expect(wall).not.toBeNull();
    const [a, b] = wallSegment(wall!).map((p) => toScreenPoint(config, you, p));
    const xs = [a!.x, b!.x].sort((m, n) => m - n);
    expect([a!.y, b!.y]).toEqual([3, 3]);
    // Centred on the grid point nearest the middle of the stroke (x = 2).
    expect(xs).toEqual([1, 3]);
  });

  it.each(players)("snaps an up-and-down stroke to the nearest vertical line, for player %i", (you) => {
    const wall = wallFromStroke(config, you, { x: 2.2, y: 6.2 }, { x: 1.9, y: 7.4 });
    const [a, b] = wallSegment(wall!).map((p) => toScreenPoint(config, you, p));
    expect([a!.x, b!.x]).toEqual([2, 2]);
    expect([a!.y, b!.y].sort((m, n) => m - n)).toEqual([6, 8]);
  });

  it.each(players)("keeps strokes at the edge of the board on an inner line, for player %i", (you) => {
    const { cols, rows } = screenSize(config);
    for (const [start, end] of [
      [
        { x: 0, y: 0.1 },
        { x: 1.5, y: 0 },
      ],
      [
        { x: cols - 0.1, y: rows - 1 },
        { x: cols, y: rows },
      ],
      [
        { x: -1, y: -1 },
        { x: -1, y: 3 },
      ],
    ] as const) {
      const wall = wallFromStroke(config, you, start, end);
      expect(wall).not.toBeNull();
      expect(wallInBounds({ width: config.boardWidth, height: config.boardHeight }, wall!)).toBe(true);
    }
  });

  it("places nothing for a stroke too short to have a direction", () => {
    expect(wallFromStroke(config, 0, { x: 2, y: 3 }, { x: 2.1, y: 3.1 })).toBeNull();
  });
});
