import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/shared/config";
import { applyCommand, canPlaceWall, createMatch, step } from "../src/shared/game";
import { cellKey, isConnected } from "../src/shared/grid";
import type { Cell, MatchState } from "../src/shared/types";
import { moveEveryoneOffHome, playing, unit } from "./helpers";

const wallAt = (at: Cell) => ({ type: "placeWall", at }) as const;

function wallSet(state: MatchState): Set<string> {
  return new Set(state.walls.map(cellKey));
}

describe("walls cannot fully block the board", () => {
  it("allows a wall across the whole middle, since home columns can never be walled", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    for (let x = 1; x < cfg.boardWidth - 1; x++) {
      expect(applyCommand(cfg, state, 0, wallAt({ x, y: 2 }))).toEqual({ ok: true });
    }
    const size = { width: cfg.boardWidth, height: cfg.boardHeight };
    expect(isConnected(size, wallSet(state))).toBe(true);

    // A unit below the line still reaches the top, going through its home column.
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 5, y: 0 } });
    expect(u.path).toHaveLength(u.y + 5);
    expect(u.path.some((c) => wallSet(state).has(cellKey(c)))).toBe(false);
  });

  it("refuses the last wall that would enclose a single interior cell", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    for (const at of [
      { x: 4, y: 8 },
      { x: 6, y: 8 },
      { x: 5, y: 7 },
    ]) {
      expect(applyCommand(cfg, state, 0, wallAt(at))).toEqual({ ok: true });
    }
    expect(canPlaceWall(cfg, state, 0, { x: 5, y: 9 })).toEqual({ ok: false, reason: "would_split_board" });
  });

  it("refuses the last wall that would seal a cell against the board edge", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt({ x: 4, y: 0 }));
    applyCommand(cfg, state, 0, wallAt({ x: 6, y: 0 }));
    expect(canPlaceWall(cfg, state, 0, { x: 5, y: 1 })).toEqual({ ok: false, reason: "would_split_board" });
  });

  it("refuses walls from either player that together would split the board", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    state.players[1].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt({ x: 4, y: 0 }));
    applyCommand(cfg, state, 1, wallAt({ x: 6, y: 0 }));
    expect(canPlaceWall(cfg, state, 1, { x: 5, y: 1 })).toEqual({ ok: false, reason: "would_split_board" });
  });

  it("does not spend stock on a refused wall", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 3;
    applyCommand(cfg, state, 0, wallAt({ x: 4, y: 0 }));
    applyCommand(cfg, state, 0, wallAt({ x: 6, y: 0 }));
    expect(applyCommand(cfg, state, 0, wallAt({ x: 5, y: 1 }))).toEqual({ ok: false, reason: "would_split_board" });
    expect(state.players[0].wallStock).toBe(1);
    expect(state.walls).toHaveLength(2);
  });
});

describe("where walls can go", () => {
  it("refuses cells outside the board on every side", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    for (const at of [
      { x: -1, y: 3 },
      { x: cfg.boardWidth, y: 3 },
      { x: 3, y: -1 },
      { x: 3, y: cfg.boardHeight },
    ]) {
      expect(canPlaceWall(cfg, state, 0, at)).toEqual({ ok: false, reason: "out_of_bounds" });
    }
  });

  it("refuses both home columns for both players", () => {
    const { cfg, state } = playing();
    const right = cfg.boardWidth - 1;
    for (const player of [0, 1] as const) {
      state.players[player].wallStock = 99;
      expect(canPlaceWall(cfg, state, player, { x: 0, y: 0 })).toEqual({ ok: false, reason: "home_zone" });
      expect(canPlaceWall(cfg, state, player, { x: right, y: 10 })).toEqual({ ok: false, reason: "home_zone" });
    }
    expect(canPlaceWall(cfg, state, 0, { x: 1, y: 0 })).toEqual({ ok: true });
    expect(canPlaceWall(cfg, state, 0, { x: right - 1, y: 0 })).toEqual({ ok: true });
  });

  it("refuses a cell that already has a wall or a unit", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt({ x: 3, y: 3 }));
    expect(canPlaceWall(cfg, state, 0, { x: 3, y: 3 })).toEqual({ ok: false, reason: "blocked" });
    const u = unit(state, "p1-u0");
    u.x = 7;
    u.y = 7;
    expect(canPlaceWall(cfg, state, 0, { x: 7, y: 7 })).toEqual({ ok: false, reason: "occupied" });
  });

  it("refuses walls during the countdown and after the match", () => {
    const state = createMatch(DEFAULT_CONFIG, 1);
    expect(canPlaceWall(DEFAULT_CONFIG, state, 0, { x: 5, y: 0 })).toEqual({ ok: false, reason: "not_playing" });
    const { cfg, state: done } = playing();
    step(cfg, done, cfg.matchDurationMs);
    expect(applyCommand(cfg, done, 0, wallAt({ x: 5, y: 0 }))).toEqual({ ok: false, reason: "not_playing" });
  });
});

describe("walls and moving units", () => {
  it("refuses a wall on the cell a unit is stepping into, but re-routes around one further ahead", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    const row = u.y;
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: row } });
    step(cfg, state, cfg.moveMsPerCell / 2);
    expect(u.x).toBe(0);
    expect(applyCommand(cfg, state, 1, wallAt({ x: 1, y: row }))).toEqual({ ok: false, reason: "occupied" });
    expect(applyCommand(cfg, state, 1, wallAt({ x: 2, y: row }))).toEqual({ ok: true });
    for (let t = 0; t < 200 && u.target; t++) {
      step(cfg, state, cfg.tickMs);
      expect(u.x === 2 && u.y === row).toBe(false);
    }
    expect({ x: u.x, y: u.y }).toEqual({ x: 4, y: row });
  });

  it("stops a unit whose destination gets walled", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: u.y } });
    expect(applyCommand(cfg, state, 1, wallAt({ x: 4, y: u.y }))).toEqual({ ok: true });
    expect(u.target).toBeNull();
    step(cfg, state, cfg.moveMsPerCell * 10);
    expect(u.x).toBeLessThanOrEqual(1);
  });

  it("refuses moving onto a wall", () => {
    const { cfg, state } = playing();
    applyCommand(cfg, state, 0, wallAt({ x: 4, y: 4 }));
    expect(applyCommand(cfg, state, 1, { type: "move", unitId: "p1-u0", to: { x: 4, y: 4 } })).toEqual({
      ok: false,
      reason: "blocked",
    });
  });
});

describe("wall stock", () => {
  it("refuses a wall with no stock", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 0;
    expect(applyCommand(cfg, state, 0, wallAt({ x: 5, y: 0 }))).toEqual({ ok: false, reason: "no_stock" });
  });

  it("does not bank regen progress while the stock is full", () => {
    const { cfg, state } = playing();
    moveEveryoneOffHome(cfg, state);
    state.players[0].wallStock = cfg.wall.maxStock;
    step(cfg, state, cfg.wall.regenMs * 3);
    expect(state.players[0].wallRegenProgressMs).toBe(0);
    applyCommand(cfg, state, 0, wallAt({ x: 5, y: 0 }));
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
    step(cfg, state, Math.floor(needed));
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
    // Player 1 stayed home with all three units.
    expect(state.players[1].wallRegenProgressMs).toBe(ticks * cfg.tickMs * cfg.wall.homeRegenMultiplier[3]!);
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
    applyCommand(cfg, state, 1, wallAt({ x: 2, y: u.y }));
    expect(u.path).toHaveLength(10);
    step(cfg, state, lifetimeMs);
    expect(state.walls).toHaveLength(0);
    expect(u.path).toHaveLength(Math.abs(target.x - u.x) + Math.abs(target.y - u.y));
  });

  it("expires each wall on its own timer and frees the cell", () => {
    const lifetimeMs = 5_000;
    const { cfg, state } = playing({ wall: { ...DEFAULT_CONFIG.wall, lifetimeMs } });
    state.players[0].wallStock = 99;
    applyCommand(cfg, state, 0, wallAt({ x: 5, y: 0 }));
    step(cfg, state, 2_000);
    applyCommand(cfg, state, 0, wallAt({ x: 5, y: 10 }));
    step(cfg, state, 3_000);
    expect(state.walls).toEqual([expect.objectContaining({ x: 5, y: 10, expiresAtMs: 7_000 })]);
    expect(canPlaceWall(cfg, state, 0, { x: 5, y: 0 })).toEqual({ ok: true });
    step(cfg, state, 2_000);
    expect(state.walls).toHaveLength(0);
  });
});
