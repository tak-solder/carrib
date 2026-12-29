import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/shared/config";
import { applyCommand, createMatch, step } from "../src/shared/game";
import { playing, unit } from "./helpers";

describe("movement timing", () => {
  it("carries leftover time over to the next cell", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 5, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell * 1.5);
    expect(u.x).toBe(1);
    expect(u.progressMs).toBe(cfg.moveMsPerCell / 2);
    step(cfg, state, cfg.moveMsPerCell / 2);
    expect(u.x).toBe(2);
  });

  it("moves several cells in one long step and stops on the target", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 3, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell * 10);
    expect(u.x).toBe(3);
    expect(u.progressMs).toBe(0);
  });

  it("finishes the step in progress before following a new order", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    const row = u.y;
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 4, y: row } });
    step(cfg, state, cfg.moveMsPerCell / 2);
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 0, y: row } });
    expect(u.path).toEqual([
      { x: 1, y: row },
      { x: 0, y: row },
    ]);
    step(cfg, state, cfg.moveMsPerCell / 2);
    expect(u.x).toBe(1);
    step(cfg, state, cfg.moveMsPerCell);
    expect(u.x).toBe(0);
    expect(u.target).toBeNull();
  });
});

describe("move orders", () => {
  it("rejects unknown units and cells outside the board", () => {
    const { cfg, state } = playing();
    expect(applyCommand(cfg, state, 0, { type: "move", unitId: "p0-u9", to: { x: 1, y: 1 } })).toEqual({
      ok: false,
      reason: "unknown_unit",
    });
    expect(applyCommand(cfg, state, 0, { type: "move", unitId: "p0-u0", to: { x: cfg.boardWidth, y: 1 } })).toEqual({
      ok: false,
      reason: "out_of_bounds",
    });
    expect(applyCommand(cfg, state, 0, { type: "move", unitId: "p0-u0", to: { x: 1, y: -1 } })).toEqual({
      ok: false,
      reason: "out_of_bounds",
    });
  });

  it("rejects orders during the countdown", () => {
    const state = createMatch(DEFAULT_CONFIG, 1);
    expect(applyCommand(DEFAULT_CONFIG, state, 0, { type: "move", unitId: "p0-u0", to: { x: 1, y: 1 } })).toEqual({
      ok: false,
      reason: "not_playing",
    });
  });

  it("stops every unit and rejects orders once the match is over", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    step(cfg, state, cfg.matchDurationMs - cfg.moveMsPerCell / 2);
    // Ordered right before the end, so the unit is mid-step when time runs out.
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 8, y: 0 } });
    step(cfg, state, cfg.moveMsPerCell);
    expect(state.phase).toBe("finished");
    for (const each of state.units) {
      expect(each.path).toEqual([]);
      expect(each.target).toBeNull();
      expect(each.progressMs).toBe(0);
    }
    expect(applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 1, y: 1 } })).toEqual({
      ok: false,
      reason: "not_playing",
    });
  });
});

describe("carrying packages", () => {
  it("carries only one package at a time", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    state.packages.push({ id: "a", x: 1, y: u.y, points: 1 }, { id: "b", x: 2, y: u.y, points: 1 });
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 3, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell);
    // Straight over the other package, instead of home with the first.
    applyCommand(cfg, state, 0, { type: "move", unitId: u.id, to: { x: 3, y: u.y }, now: true });
    step(cfg, state, cfg.moveMsPerCell * 2);
    expect(u.x).toBe(3);
    expect(u.carrying).toBe(1);
    expect(state.packages.map((p) => p.id)).toEqual(["b"]);
  });

  it("scores the package's own points", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p1-u0");
    u.x = cfg.boardWidth - 2;
    u.carrying = 5;
    applyCommand(cfg, state, 1, { type: "move", unitId: u.id, to: { x: cfg.boardWidth - 1, y: u.y } });
    step(cfg, state, cfg.moveMsPerCell);
    expect(state.players[1].score).toBe(5);
    expect(state.players[0].score).toBe(0);
  });

  it("lets two units deliver separately", () => {
    const { cfg, state } = playing();
    for (const id of ["p0-u0", "p0-u1"]) {
      const u = unit(state, id);
      u.x = 1;
      u.carrying = 1;
      applyCommand(cfg, state, 0, { type: "move", unitId: id, to: { x: 0, y: u.y } });
    }
    step(cfg, state, cfg.moveMsPerCell);
    expect(state.players[0].score).toBe(2);
  });
});
