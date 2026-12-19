import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/shared/config";
import { applyCommand, canPlaceWall, createMatch, step } from "../src/shared/game";
import { edgeKey, isConnected } from "../src/shared/grid";
import type { MatchState, WallOrientation, WallPlacement } from "../src/shared/types";
import {
  blockedEdges,
  wallEdges,
  wallFromSegment,
  wallInBounds,
  wallSegment,
  wallsAcross,
  wallsClash,
} from "../src/shared/walls";
import { moveEveryoneOffHome, playing, unit } from "./helpers";

const v = (x: number, y: number): WallPlacement => ({ x, y, orientation: "vertical" });
const h = (x: number, y: number): WallPlacement => ({ x, y, orientation: "horizontal" });
const wallAt = ({ x, y, orientation }: WallPlacement) => ({ type: "placeWall", at: { x, y }, orientation }) as const;

/** Is the border between two side-by-side cells closed by a wall? */
const closed = (state: MatchState, a: [number, number], b: [number, number]) =>
  blockedEdges(state.walls).has(edgeKey({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }));

describe("wall geometry", () => {
  it("closes two borders: a vertical wall between two columns, a horizontal one between two rows", () => {
    expect(wallEdges(v(3, 4))).toEqual([
      [
        { x: 3, y: 4 },
        { x: 4, y: 4 },
      ],
      [
        { x: 3, y: 5 },
        { x: 4, y: 5 },
      ],
    ]);
    expect(wallEdges(h(3, 4))).toEqual([
      [
        { x: 3, y: 4 },
        { x: 3, y: 5 },
      ],
      [
        { x: 4, y: 4 },
        { x: 4, y: 5 },
      ],
    ]);
  });

  it.each(["vertical", "horizontal"] as WallOrientation[])("turns a %s wall into its two ends and back", (o) => {
    const wall = { x: 2, y: 6, orientation: o };
    const [a, b] = wallSegment(wall);
    expect(wallFromSegment(a, b)).toEqual(wall);
    expect(wallFromSegment(b, a)).toEqual(wall);
  });

  it("only makes walls from straight segments two cells long", () => {
    expect(wallFromSegment({ x: 1, y: 1 }, { x: 2, y: 2 })).toBeNull();
    expect(wallFromSegment({ x: 1, y: 1 }, { x: 1, y: 2 })).toBeNull();
    expect(wallFromSegment({ x: 1, y: 1 }, { x: 4, y: 1 })).toBeNull();
  });

  it("keeps walls fully on the board", () => {
    const size = { width: 11, height: 11 };
    expect(wallInBounds(size, v(0, 0))).toBe(true);
    expect(wallInBounds(size, h(9, 9))).toBe(true);
    for (const wall of [v(-1, 0), v(10, 0), h(0, -1), h(0, 10)]) expect(wallInBounds(size, wall)).toBe(false);
  });

  it("lets walls meet end to end, in a T, or side by side, but not overlap or cross", () => {
    // Overlap: same line, sharing a border.
    expect(wallsClash(v(3, 3), v(3, 3))).toBe(true);
    expect(wallsClash(v(3, 3), v(3, 4))).toBe(true);
    expect(wallsClash(h(3, 3), h(2, 3))).toBe(true);
    // Cross: one of each, same center.
    expect(wallsClash(v(3, 3), h(3, 3))).toBe(true);
    // End to end on one line.
    expect(wallsClash(v(3, 3), v(3, 5))).toBe(false);
    expect(wallsClash(h(3, 3), h(5, 3))).toBe(false);
    // A T: the horizontal wall ends where the vertical one passes.
    expect(wallsClash(v(3, 3), h(2, 3))).toBe(false);
    expect(wallsClash(v(3, 3), h(4, 4))).toBe(false);
    // Side by side on neighboring lines.
    expect(wallsClash(v(3, 3), v(4, 3))).toBe(false);
  });

  it("gives the two walls that close a border, one reaching each way", () => {
    expect(wallsAcross({ x: 4, y: 5 }, { x: 5, y: 5 })).toEqual([v(4, 4), v(4, 5)]);
    expect(wallsAcross({ x: 5, y: 5 }, { x: 4, y: 5 })).toEqual([v(4, 4), v(4, 5)]);
    expect(wallsAcross({ x: 5, y: 6 }, { x: 5, y: 5 })).toEqual([h(4, 5), h(5, 5)]);
  });
});

describe("walls cannot fully block the board", () => {
  it("never cuts across the board, since walls cannot run along a home column", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    // Horizontal walls between rows 4 and 5, over columns 1 to 8.
    for (const x of [1, 3, 5, 7]) expect(applyCommand(cfg, state, 0, wallAt(h(x, 4)))).toEqual({ ok: true });
    expect(canPlaceWall(cfg, state, 0, h(9, 4))).toEqual({ ok: false, reason: "home_zone" });
    const size = { width: cfg.boardWidth, height: cfg.boardHeight };
    expect(isConnected(size, blockedEdges(state.walls))).toBe(true);

    // A unit above the line still gets below it, through the open column 9.
    const u = unit(state, "p1-u0");
    u.x = 5;
    u.y = 4;
    applyCommand(cfg, state, 1, { type: "move", unitId: u.id, to: { x: 5, y: 5 } });
    expect(u.path).toHaveLength(4 + 1 + 4);
  });

  it("refuses the last wall that would close off a block of cells", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    // A 2x2 block in columns 2-3, rows 0-1, against the top edge of the board.
    expect(applyCommand(cfg, state, 0, wallAt(v(1, 0)))).toEqual({ ok: true });
    expect(applyCommand(cfg, state, 0, wallAt(v(3, 0)))).toEqual({ ok: true });
    expect(canPlaceWall(cfg, state, 0, h(2, 1))).toEqual({ ok: false, reason: "would_split_board" });
  });

  it("refuses walls from either player that together would split the board", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    state.players[1].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt(v(1, 0)));
    applyCommand(cfg, state, 1, wallAt(v(3, 0)));
    expect(canPlaceWall(cfg, state, 1, h(2, 1))).toEqual({ ok: false, reason: "would_split_board" });
  });

  it("does not spend stock on a refused wall", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 3;
    applyCommand(cfg, state, 0, wallAt(v(1, 0)));
    applyCommand(cfg, state, 0, wallAt(v(3, 0)));
    expect(applyCommand(cfg, state, 0, wallAt(h(2, 1)))).toEqual({ ok: false, reason: "would_split_board" });
    expect(state.players[0].wallStock).toBe(1);
    expect(state.walls).toHaveLength(2);
  });
});

describe("where walls can go", () => {
  it("refuses walls that would hang off the board on any side", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    for (const wall of [v(-1, 3), v(cfg.boardWidth - 1, 3), v(3, -1), v(3, cfg.boardHeight - 1), h(-1, 3), h(3, -1)]) {
      expect(canPlaceWall(cfg, state, 0, wall)).toEqual({ ok: false, reason: "out_of_bounds" });
    }
    expect(canPlaceWall(cfg, state, 0, v(3, cfg.boardHeight - 2))).toEqual({ ok: true });
  });

  it("refuses walls along either home column, but allows them on its border", () => {
    const { cfg, state } = playing();
    const last = cfg.boardWidth - 2;
    for (const player of [0, 1] as const) {
      state.players[player].wallStock = 99;
      expect(canPlaceWall(cfg, state, player, h(0, 3))).toEqual({ ok: false, reason: "home_zone" });
      expect(canPlaceWall(cfg, state, player, h(last, 3))).toEqual({ ok: false, reason: "home_zone" });
    }
    expect(canPlaceWall(cfg, state, 0, h(1, 3))).toEqual({ ok: true });
    expect(canPlaceWall(cfg, state, 0, h(last - 1, 3))).toEqual({ ok: true });
    // Between a home column and the column next to it.
    expect(canPlaceWall(cfg, state, 0, v(0, 0))).toEqual({ ok: true });
    expect(canPlaceWall(cfg, state, 0, v(last, 0))).toEqual({ ok: true });
  });

  it("refuses a wall that overlaps or crosses one already there", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt(v(3, 3)));
    for (const wall of [v(3, 3), v(3, 2), v(3, 4), h(3, 3)]) {
      expect(canPlaceWall(cfg, state, 0, wall)).toEqual({ ok: false, reason: "blocked" });
    }
    for (const wall of [v(3, 5), v(3, 1), h(2, 3), h(4, 3), v(4, 3)]) {
      expect(canPlaceWall(cfg, state, 0, wall)).toEqual({ ok: true });
    }
  });

  it("allows walls next to units and packages", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    state.packages.push({ id: "pkg", x: 5, y: 5, points: 1 });
    Object.assign(unit(state, "p1-u0"), { x: 4, y: 5 });
    expect(canPlaceWall(cfg, state, 0, v(4, 5))).toEqual({ ok: true });
    expect(canPlaceWall(cfg, state, 0, h(4, 4))).toEqual({ ok: true });
  });

  it("refuses walls during the countdown and after the match", () => {
    const state = createMatch(DEFAULT_CONFIG, 1);
    expect(canPlaceWall(DEFAULT_CONFIG, state, 0, v(5, 0))).toEqual({ ok: false, reason: "not_playing" });
    const { cfg, state: done } = playing();
    step(cfg, done, cfg.matchDurationMs);
    expect(applyCommand(cfg, done, 0, wallAt(v(5, 0)))).toEqual({ ok: false, reason: "not_playing" });
  });

  it("places the wall it was given, with its owner", () => {
    const { cfg, state } = playing();
    state.elapsedMs = 1_000;
    expect(applyCommand(cfg, state, 1, wallAt(h(4, 6)))).toEqual({ ok: true });
    expect(state.walls).toEqual([
      { x: 4, y: 6, orientation: "horizontal", owner: 1, expiresAtMs: 1_000 + cfg.wall.lifetimeMs! },
    ]);
    expect(closed(state, [4, 6], [4, 7])).toBe(true);
    expect(closed(state, [5, 6], [5, 7])).toBe(true);
    expect(closed(state, [6, 6], [6, 7])).toBe(false);
    expect(closed(state, [4, 6], [5, 6])).toBe(false);
  });
});

describe("walls and moving units", () => {
  it("refuses a wall across the border a unit is crossing, but re-routes around one further ahead", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    const row = u.y;
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: row } });
    step(cfg, state, cfg.moveMsPerCell / 2);
    expect(u.x).toBe(0);
    // Both walls that close the border between (0, row) and (1, row).
    expect(applyCommand(cfg, state, 1, wallAt(v(0, row)))).toEqual({ ok: false, reason: "unit_crossing" });
    expect(applyCommand(cfg, state, 1, wallAt(v(0, row - 1)))).toEqual({ ok: false, reason: "unit_crossing" });
    expect(applyCommand(cfg, state, 1, wallAt(v(1, row - 1)))).toEqual({ ok: true });
    let previous = { x: u.x, y: u.y };
    for (let t = 0; t < 200 && u.target; t++) {
      step(cfg, state, cfg.tickMs);
      expect(closed(state, [previous.x, previous.y], [u.x, u.y])).toBe(false);
      previous = { x: u.x, y: u.y };
    }
    expect({ x: u.x, y: u.y }).toEqual({ x: 4, y: row });
  });

  it("keeps a unit's order when walls go up around its destination", () => {
    const { cfg, state } = playing();
    state.players[1].wallStock = 99;
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: 4 } });
    expect(applyCommand(cfg, state, 1, wallAt(v(3, 3)))).toEqual({ ok: true });
    expect(applyCommand(cfg, state, 1, wallAt(h(3, 2)))).toEqual({ ok: true });
    expect(u.target).toEqual({ x: 4, y: 4 });
    step(cfg, state, cfg.moveMsPerCell * 20);
    expect({ x: u.x, y: u.y }).toEqual({ x: 4, y: 4 });
  });

  it("accepts a move to any cell, since cells never hold walls", () => {
    const { cfg, state } = playing();
    applyCommand(cfg, state, 0, wallAt(v(4, 4)));
    expect(applyCommand(cfg, state, 1, { type: "move", unitId: "p1-u0", to: { x: 4, y: 4 } })).toEqual({ ok: true });
    expect(applyCommand(cfg, state, 1, { type: "move", unitId: "p1-u0", to: { x: 5, y: 4 } })).toEqual({ ok: true });
  });
});

describe("wall stock", () => {
  it("refuses a wall with no stock", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 0;
    expect(applyCommand(cfg, state, 0, wallAt(v(5, 0)))).toEqual({ ok: false, reason: "no_stock" });
  });

  it("does not bank regen progress while the stock is full", () => {
    const { cfg, state } = playing();
    moveEveryoneOffHome(cfg, state);
    state.players[0].wallStock = cfg.wall.maxStock;
    step(cfg, state, cfg.wall.regenMs * 3);
    expect(state.players[0].wallRegenProgressMs).toBe(0);
    applyCommand(cfg, state, 0, wallAt(v(5, 0)));
    step(cfg, state, cfg.wall.regenMs - 1);
    expect(state.players[0].wallStock).toBe(cfg.wall.maxStock - 1);
    step(cfg, state, 1);
    expect(state.players[0].wallStock).toBe(cfg.wall.maxStock);
  });

  it("applies the multiplier for one unit at home", () => {
    const { cfg, state } = playing();
    moveEveryoneOffHome(cfg, state);
    unit(state, "p0-u0").x = 0;
    state.players[0].wallStock = 0;
    const needed = cfg.wall.regenMs / cfg.wall.homeRegenMultiplier[1]!;
    step(cfg, state, Math.ceil(needed) - 1);
    expect(state.players[0].wallStock).toBe(0);
    step(cfg, state, 1);
    expect(state.players[0].wallStock).toBe(1);
  });

  it("does not count units that are walking out of the home column", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 0;
    state.players[1].wallStock = 0;
    for (const u of state.units.filter((each) => each.owner === 0)) {
      applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 5, y: u.y } });
    }
    // Run ticks while player 0's units are still mid-step on their home column.
    const ticks = Math.floor((cfg.moveMsPerCell - 1) / cfg.tickMs);
    for (let i = 0; i < ticks; i++) step(cfg, state, cfg.tickMs);
    expect(unit(state, "p0-u0").x).toBe(0);
    expect(state.players[0].wallRegenProgressMs).toBe(ticks * cfg.tickMs);
    // Player 1 stayed home with every unit.
    expect(state.players[1].wallRegenProgressMs).toBe(
      ticks * cfg.tickMs * cfg.wall.homeRegenMultiplier[cfg.unitsPerPlayer]!,
    );
  });

  it("counts only the player's own home column", () => {
    const { cfg, state } = playing();
    moveEveryoneOffHome(cfg, state);
    // Player 0's units stand in player 1's home column.
    for (const u of state.units.filter((each) => each.owner === 0)) u.x = cfg.boardWidth - 1;
    state.players[0].wallStock = 0;
    step(cfg, state, cfg.wall.regenMs - 1);
    expect(state.players[0].wallStock).toBe(0);
  });
});

describe("wall lifetime", () => {
  it("re-routes units onto the shorter path once a wall expires", () => {
    const lifetimeMs = 2_000;
    const { cfg, state } = playing({ wall: { ...DEFAULT_CONFIG.wall, lifetimeMs } });
    const u = unit(state, "p0-u0");
    const target = { x: 8, y: u.y };
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: target });
    // Closes the way from column 1 to column 2 on the unit's row and the row above.
    applyCommand(cfg, state, 1, wallAt(v(1, u.y - 1)));
    expect(u.path).toHaveLength(10);
    step(cfg, state, lifetimeMs);
    expect(state.walls).toHaveLength(0);
    expect(u.path).toHaveLength(Math.abs(target.x - u.x) + Math.abs(target.y - u.y));
  });

  it("expires each wall on its own timer and frees its place", () => {
    const lifetimeMs = 5_000;
    const { cfg, state } = playing({ wall: { ...DEFAULT_CONFIG.wall, lifetimeMs } });
    state.players[0].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt(v(5, 0)));
    step(cfg, state, 2_000);
    applyCommand(cfg, state, 0, wallAt(v(5, 8)));
    step(cfg, state, 3_000);
    expect(state.walls).toEqual([expect.objectContaining({ x: 5, y: 8, expiresAtMs: 7_000 })]);
    expect(canPlaceWall(cfg, state, 0, v(5, 0))).toEqual({ ok: true });
    step(cfg, state, 2_000);
    expect(state.walls).toHaveLength(0);
  });
});
