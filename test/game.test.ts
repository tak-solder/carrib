import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { applyCommand, canPlaceWall, createMatch, step } from "../src/shared/game";
import { findPath, isConnected } from "../src/shared/grid";
import { parseClientMessage } from "../src/shared/protocol";
import type { MatchState } from "../src/shared/types";

const config: GameConfig = DEFAULT_CONFIG;

/** A match that has just started, with no packages on the board. */
function playing(overrides: Partial<GameConfig> = {}): { cfg: GameConfig; state: MatchState } {
  const cfg = { ...config, ...overrides };
  const state = createMatch(cfg, 42);
  step(cfg, state, cfg.countdownMs);
  state.packages = [];
  state.nextPackageSpawnAtMs = Number.POSITIVE_INFINITY;
  return { cfg, state };
}

function unit(state: MatchState, id: string) {
  const found = state.units.find((u) => u.id === id);
  if (!found) throw new Error(`no unit ${id}`);
  return found;
}

describe("grid", () => {
  it("finds a shortest path around a wall", () => {
    const size = { width: 3, height: 3 };
    const path = findPath(size, new Set(["1,0", "1,1"]), { x: 0, y: 0 }, { x: 2, y: 0 });
    expect(path).toEqual([
      { x: 0, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 2, y: 1 },
      { x: 2, y: 0 },
    ]);
  });

  it("detects a split board", () => {
    const size = { width: 3, height: 3 };
    expect(isConnected(size, new Set(["1,0", "1,1"]))).toBe(true);
    expect(isConnected(size, new Set(["1,0", "1,1", "1,2"]))).toBe(false);
  });
});

describe("match flow", () => {
  it("starts after the countdown and spawns a package", () => {
    const state = createMatch(config, 1);
    step(config, state, config.countdownMs - 1);
    expect(state.phase).toBe("countdown");
    step(config, state, 1);
    expect(state.phase).toBe("playing");
    expect(state.packages).toHaveLength(1);
  });

  it("ends after the match duration and picks the winner by score", () => {
    const { cfg, state } = playing();
    state.players[1].score = 2;
    step(cfg, state, cfg.matchDurationMs);
    expect(state.phase).toBe("finished");
    expect(state.winner).toBe(1);
  });
});

describe("movement", () => {
  it("moves one cell per moveMsPerCell", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    expect(applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 3, y: u.y } })).toEqual({ ok: true });
    step(cfg, state, cfg.moveMsPerCell - 1);
    expect(u.x).toBe(0);
    step(cfg, state, 1);
    expect(u.x).toBe(1);
    step(cfg, state, cfg.moveMsPerCell * 5);
    expect(u.x).toBe(3);
    expect(u.target).toBeNull();
    expect(u.path).toEqual([]);
  });

  it("rejects moving the opponent's units", () => {
    const { cfg, state } = playing();
    expect(applyCommand(cfg, state, 1, { type: "move", unitId: "p0-u0", to: { x: 3, y: 3 } })).toEqual({
      ok: false,
      reason: "not_your_unit",
    });
  });

  it("picks up a package and scores it at home", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    state.packages.push({ id: "pkg", x: 2, y: u.y, points: 1 });
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 2, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell * 2);
    expect(u.carrying).toBe(1);
    expect(state.packages).toHaveLength(0);
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 0, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell * 2);
    expect(u.carrying).toBeNull();
    expect(state.players[0].score).toBe(1);
  });

  it("does not score a package in the opponent's home", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    u.carrying = 1;
    u.x = cfg.boardWidth - 2;
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: cfg.boardWidth - 1, y: u.y + 2 } });
    step(cfg, state, cfg.moveMsPerCell * 5);
    expect(u.carrying).toBe(1);
    expect(state.players[0].score).toBe(0);
  });

  it("walks around a wall placed in its way", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: u.y } });
    expect(applyCommand(cfg, state, 1, { type: "placeWall", at: { x: 2, y: u.y } })).toEqual({ ok: true });
    expect(u.path.some((c) => c.x === 2 && c.y === u.y)).toBe(false);
    expect(u.path).toHaveLength(6);
  });
});

describe("walls", () => {
  it("uses and regenerates wall stock up to the maximum", () => {
    const { cfg, state } = playing();
    // Move everyone off their home column so the base rate applies.
    for (const u of state.units) u.x = 3 + u.owner * 4;
    expect(state.players[0].wallStock).toBe(cfg.wall.initialStock);
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 } });
    expect(state.players[0].wallStock).toBe(cfg.wall.initialStock - 1);
    step(cfg, state, cfg.wall.regenMs);
    expect(state.players[0].wallStock).toBe(cfg.wall.initialStock);
    step(cfg, state, cfg.wall.regenMs * 20);
    expect(state.players[0].wallStock).toBe(cfg.wall.maxStock);
  });

  it("regenerates faster with more units at home", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 0;
    state.players[1].wallStock = 0;
    // Player 0 keeps all three units at home, player 1 moves them out.
    for (const u of state.units.filter((each) => each.owner === 1)) u.x = 7;
    step(cfg, state, cfg.wall.regenMs / 3);
    expect(state.players[0].wallStock).toBe(1);
    expect(state.players[1].wallStock).toBe(0);
  });

  it("refuses walls without stock, on homes, on occupied cells or that split the board", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    expect(canPlaceWall(cfg, state, 0, { x: 0, y: 0 })).toEqual({ ok: false, reason: "home_zone" });
    state.packages.push({ id: "pkg", x: 5, y: 5, points: 1 });
    expect(canPlaceWall(cfg, state, 0, { x: 5, y: 5 })).toEqual({ ok: false, reason: "occupied" });
    // A full column of walls except one cell, then the last one would split the board.
    for (let y = 1; y < cfg.boardHeight; y++) state.walls.push({ x: 3, y, owner: 0, expiresAtMs: null });
    expect(canPlaceWall(cfg, state, 0, { x: 3, y: 0 })).toEqual({ ok: false, reason: "would_split_board" });
    state.players[1].wallStock = 0;
    expect(canPlaceWall(cfg, state, 1, { x: 6, y: 6 })).toEqual({ ok: false, reason: "no_stock" });
  });

  it("removes walls when a lifetime is configured", () => {
    const { cfg, state } = playing({ wall: { ...config.wall, lifetimeMs: 5_000 } });
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 } });
    step(cfg, state, 4_999);
    expect(state.walls).toHaveLength(1);
    step(cfg, state, 1);
    expect(state.walls).toHaveLength(0);
  });

  it("keeps walls by default", () => {
    const { cfg, state } = playing();
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 } });
    step(cfg, state, 60_000);
    expect(state.walls).toHaveLength(1);
  });
});

describe("protocol", () => {
  it("accepts well-formed commands and rejects anything else", () => {
    expect(parseClientMessage('{"type":"command","command":{"type":"placeWall","at":{"x":1,"y":2}}}')).toEqual({
      type: "command",
      command: { type: "placeWall", at: { x: 1, y: 2 } },
    });
    expect(
      parseClientMessage('{"type":"command","command":{"type":"move","unitId":"p0-u0","to":{"x":1.5,"y":2}}}'),
    ).toBeNull();
    expect(parseClientMessage("not json")).toBeNull();
  });
});
