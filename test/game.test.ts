import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { applyCommand, canPlaceWall, createMatch, step } from "../src/shared/game";
import { edgeKey, findPath, isConnected } from "../src/shared/grid";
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
  // Closed borders between column 0 and column 1, on rows 0 and 1.
  const leftBorders = [edgeKey({ x: 0, y: 0 }, { x: 1, y: 0 }), edgeKey({ x: 0, y: 1 }, { x: 1, y: 1 })];

  it("finds a shortest path around a wall", () => {
    const size = { width: 3, height: 3 };
    const path = findPath(size, new Set(leftBorders), { x: 0, y: 0 }, { x: 2, y: 0 });
    // Down column 0 to the open row, across, then back up: 6 steps either way.
    expect(path).toHaveLength(6);
    expect(path?.slice(0, 3)).toEqual([
      { x: 0, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ]);
    expect(path?.at(-1)).toEqual({ x: 2, y: 0 });
  });

  it("detects a split board", () => {
    const size = { width: 3, height: 3 };
    expect(isConnected(size, new Set(leftBorders))).toBe(true);
    const all = [...leftBorders, edgeKey({ x: 0, y: 2 }, { x: 1, y: 2 })];
    expect(isConnected(size, new Set(all))).toBe(false);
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
    // Closes the borders between columns 1 and 2 on the unit's row and the next.
    const wall = { type: "placeWall", at: { x: 1, y: u.y }, orientation: "vertical" } as const;
    expect(applyCommand(cfg, state, 1, wall)).toEqual({ ok: true });
    const cells = [{ x: u.x, y: u.y }, ...u.path];
    const crossings = cells.slice(1).map((c, i) => edgeKey(cells[i]!, c));
    expect(crossings).not.toContain(edgeKey({ x: 1, y: u.y }, { x: 2, y: u.y }));
    expect(u.path).toHaveLength(6);
  });
});

describe("walls", () => {
  it("uses and regenerates wall stock up to the maximum", () => {
    const { cfg, state } = playing();
    // Move everyone off their home column so the base rate applies.
    for (const u of state.units) u.x = 3 + u.owner * 4;
    expect(state.players[0].wallStock).toBe(cfg.wall.initialStock);
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 }, orientation: "vertical" });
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
    // Player 0 keeps every unit at home, player 1 moves them out.
    for (const u of state.units.filter((each) => each.owner === 1)) u.x = 7;
    step(cfg, state, cfg.wall.regenMs / cfg.wall.homeRegenMultiplier[cfg.unitsPerPlayer]!);
    expect(state.players[0].wallStock).toBe(1);
    expect(state.players[1].wallStock).toBe(0);
  });

  it("refuses walls without stock, along homes, over other walls or that split the board", () => {
    const { cfg, state } = playing();
    state.players[0].wallStock = 99;
    expect(canPlaceWall(cfg, state, 0, { x: 0, y: 0, orientation: "horizontal" })).toEqual({
      ok: false,
      reason: "home_zone",
    });
    // Walls on both sides of cells (1, 0) and (1, 1); a wall under them would close them in.
    state.walls.push({ x: 0, y: 0, orientation: "vertical", owner: 0, expiresAtMs: null });
    state.walls.push({ x: 1, y: 0, orientation: "vertical", owner: 0, expiresAtMs: null });
    expect(canPlaceWall(cfg, state, 0, { x: 1, y: 1, orientation: "vertical" })).toEqual({
      ok: false,
      reason: "blocked",
    });
    expect(canPlaceWall(cfg, state, 0, { x: 1, y: 1, orientation: "horizontal" })).toEqual({
      ok: false,
      reason: "would_split_board",
    });
    state.players[1].wallStock = 0;
    expect(canPlaceWall(cfg, state, 1, { x: 6, y: 6, orientation: "vertical" })).toEqual({
      ok: false,
      reason: "no_stock",
    });
  });

  it("removes walls when a lifetime is configured", () => {
    const { cfg, state } = playing({ wall: { ...config.wall, lifetimeMs: 5_000 } });
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 }, orientation: "vertical" });
    step(cfg, state, 4_999);
    expect(state.walls).toHaveLength(1);
    step(cfg, state, 1);
    expect(state.walls).toHaveLength(0);
  });

  it("keeps walls when no lifetime is configured", () => {
    const { cfg, state } = playing({ wall: { ...config.wall, lifetimeMs: null } });
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 }, orientation: "vertical" });
    step(cfg, state, 60_000);
    expect(state.walls).toHaveLength(1);
  });

  it("regains walls at most twice as fast with every squad at home, by default", () => {
    expect(config.wall.homeRegenMultiplier).toHaveLength(config.unitsPerPlayer + 1);
    expect(config.wall.homeRegenMultiplier[0]).toBe(1);
    expect(config.wall.homeRegenMultiplier[config.unitsPerPlayer]).toBe(2);
    // With both squads at home, one wall every 7.5 seconds.
    const { cfg, state } = playing();
    state.players[0].wallStock = 0;
    step(cfg, state, 7_400);
    expect(state.players[0].wallStock).toBe(0);
    step(cfg, state, 100);
    expect(state.players[0].wallStock).toBe(1);
  });

  it("starts with one wall, regains one every 15 seconds and lets each stand 30 seconds by default", () => {
    expect(config.wall.initialStock).toBe(1);
    expect(config.wall.regenMs).toBe(15_000);
    expect(config.wall.lifetimeMs).toBe(30_000);
    const { cfg, state } = playing();
    for (const u of state.units) u.x = 3 + u.owner * 4;
    expect(state.players[0].wallStock).toBe(1);
    applyCommand(cfg, state, 0, { type: "placeWall", at: { x: 5, y: 0 }, orientation: "vertical" });
    step(cfg, state, 15_000);
    expect(state.players[0].wallStock).toBe(1);
    step(cfg, state, 14_999);
    expect(state.walls).toHaveLength(1);
    step(cfg, state, 1);
    expect(state.walls).toHaveLength(0);
  });
});

describe("protocol", () => {
  it("accepts well-formed commands and rejects anything else", () => {
    expect(
      parseClientMessage(
        '{"type":"command","command":{"type":"placeWall","at":{"x":1,"y":2},"orientation":"vertical"}}',
      ),
    ).toEqual({
      type: "command",
      command: { type: "placeWall", at: { x: 1, y: 2 }, orientation: "vertical" },
    });
    expect(
      parseClientMessage('{"type":"command","command":{"type":"move","unitId":"p0-u0","to":{"x":1.5,"y":2}}}'),
    ).toBeNull();
    expect(parseClientMessage("not json")).toBeNull();
  });
});
