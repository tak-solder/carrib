import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { applyCommand, canPlaceWall, createMatch, step, toPublicState } from "../src/shared/game";
import type { MatchState } from "../src/shared/types";

function playing(seed = 42): { cfg: GameConfig; state: MatchState } {
  const cfg = DEFAULT_CONFIG;
  const state = createMatch(cfg, seed);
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

describe("walls and moving units", () => {
  it("refuses a wall on the cell a unit is already stepping into", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell / 2);
    expect(u.x).toBe(0);
    expect(canPlaceWall(cfg, state, 1, { x: 1, y: u.y })).toEqual({ ok: false, reason: "occupied" });
    // The cell after that is still fine.
    expect(canPlaceWall(cfg, state, 1, { x: 2, y: u.y })).toEqual({ ok: true });
  });

  it("stops a unit and records when a wall lands on its target", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 5, y: 5 } });
    step(cfg, state, 1_000);
    expect(applyCommand(cfg, state, 1, { type: "placeWall", at: { x: 5, y: 5 } })).toEqual({ ok: true });
    expect(u.target).toBeNull();
    expect(u.targetBlockedAtMs).toBe(state.elapsedMs);
    // A new order clears the flag.
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: 5 } });
    expect(u.targetBlockedAtMs).toBeNull();
  });

  it("does not flag units whose path only had to bend around a wall", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: u.y } });
    applyCommand(cfg, state, 1, { type: "placeWall", at: { x: 2, y: u.y } });
    expect(u.target).toEqual({ x: 4, y: u.y });
    expect(u.targetBlockedAtMs).toBeNull();
  });
});

describe("fair pickups", () => {
  it("lets either player win a package both reach at the same moment", () => {
    const winners = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const { cfg, state } = playing(seed);
      const a = unit(state, "p0-u0");
      const b = unit(state, "p1-u0");
      // Same distance from the package at (5, y) for both sides.
      a.x = 4;
      b.x = 6;
      b.y = a.y;
      state.packages.push({ id: "pkg", x: 5, y: a.y, points: 1 });
      applyCommand(cfg, state, 0, { type: "move", unitId: a.id, to: { x: 5, y: a.y } });
      applyCommand(cfg, state, 1, { type: "move", unitId: b.id, to: { x: 5, y: b.y } });
      step(cfg, state, cfg.moveMsPerCell);
      if (a.carrying !== null) winners.add(0);
      if (b.carrying !== null) winners.add(1);
    }
    expect(winners).toEqual(new Set([0, 1]));
  });
});

describe("public state", () => {
  it("leaves out the random number generator", () => {
    const { state } = playing();
    const shown = toPublicState(state, 0) as Record<string, unknown>;
    expect(shown).not.toHaveProperty("rngState");
    expect(shown).not.toHaveProperty("nextId");
    expect(shown.units).toBe(state.units);
  });
});
