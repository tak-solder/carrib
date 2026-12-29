import { describe, expect, it } from "vitest";
import { decideSimple } from "../src/shared/bots/simple";
import { DEFAULT_CONFIG, EASY_CONFIG, type GameConfig } from "../src/shared/config";
import { applyCommand, forfeit, isReturning, step, toPublicState } from "../src/shared/game";
import type { Cell, MatchState, Unit } from "../src/shared/types";
import { playing, unit } from "./helpers";

const at = (u: Cell): Cell => ({ x: u.x, y: u.y });

function send(cfg: GameConfig, state: MatchState, u: Unit, to: Cell, now?: boolean) {
  const result = applyCommand(cfg, state, u.owner, { type: "move", unitId: u.id, to, ...(now ? { now } : {}) });
  expect(result).toEqual({ ok: true });
}

/** A ship of player 0 that has just picked up a package at (5, 5) and turned home. */
function loaded(cfg: Partial<GameConfig> = {}) {
  const match = playing(cfg);
  const u = unit(match.state, "p0-u0");
  Object.assign(u, { x: 4, y: 5 });
  match.state.packages.push({ id: "a", x: 5, y: 5, points: 1 });
  send(match.cfg, match.state, u, { x: 5, y: 5 });
  step(match.cfg, match.state, match.cfg.moveMsPerCell);
  expect(u.carrying).toBe(1);
  const walk = (cells: number) => step(match.cfg, match.state, match.cfg.moveMsPerCell * cells);
  return { ...match, u, walk };
}

describe("coming home with a package", () => {
  it.each([
    ["p0-u0", 0],
    ["p1-u0", 10],
  ] as const)("takes %s straight home without an order, and stops there", (id, homeX) => {
    const { cfg, state } = playing();
    const u = unit(state, id);
    const from = u.owner === 0 ? 4 : 6;
    Object.assign(u, { x: from, y: 7 });
    state.packages.push({ id: "a", x: 5, y: 7, points: 1 });
    send(cfg, state, u, { x: 5, y: 7 });
    step(cfg, state, cfg.moveMsPerCell * 5);
    expect(state.players[u.owner].score).toBe(0);
    step(cfg, state, cfg.moveMsPerCell);
    expect(state.players[u.owner].score).toBe(1);
    expect(at(u)).toEqual({ x: homeX, y: 7 });
    step(cfg, state, cfg.moveMsPerCell * 5);
    expect(at(u)).toEqual({ x: homeX, y: 7 });
    expect(u).toMatchObject({ carrying: null, target: null, nextTarget: null, path: [] });
  });

  it("works the same with one ship each", () => {
    const { u, state, walk } = loaded(EASY_CONFIG);
    walk(5);
    expect(state.players[0].score).toBe(1);
    expect(at(u)).toEqual({ x: 0, y: 5 });
  });

  it("goes home even when it only passed over the package, and then on to where it was headed", () => {
    const { cfg, state } = playing();
    const u = unit(state, "p0-u0");
    Object.assign(u, { x: 5, y: 2 });
    state.packages.push({ id: "a", x: 5, y: 3, points: 1 });
    send(cfg, state, u, { x: 5, y: 6 });
    step(cfg, state, cfg.moveMsPerCell);
    expect(isReturning(u)).toBe(true);
    expect(u.nextTarget).toEqual({ x: 5, y: 6 });
    step(cfg, state, cfg.moveMsPerCell * 5);
    expect(state.players[0].score).toBe(1);
    step(cfg, state, cfg.moveMsPerCell * 8);
    expect(at(u)).toEqual({ x: 5, y: 6 });
  });

  it("walks around a wall on the way, and takes the short way again once the wall is gone", () => {
    const { cfg, state, u, walk } = loaded();
    walk(1);
    expect(u.path).toHaveLength(4);
    // Close the border it would cross next, along rows 4 to 7, so it has to go up to row 3.
    state.walls.push({ x: 3, y: 6, orientation: "vertical", owner: 1, expiresAtMs: null });
    const wall = { type: "placeWall", at: { x: 3, y: 4 }, orientation: "vertical" } as const;
    expect(applyCommand(cfg, state, 1, wall)).toEqual({ ok: true });
    expect(u.path).toHaveLength(6);
    // It delivers at the home cell nearest to the way around.
    expect(u.path.at(-1)).toEqual({ x: 0, y: 3 });
    for (const w of state.walls) w.expiresAtMs = state.elapsedMs + 1;
    step(cfg, state, 1);
    expect(state.walls).toEqual([]);
    // One step up is already under way; from there it is straight home.
    expect(u.path).toHaveLength(5);
    expect(u.path.at(-1)).toEqual({ x: 0, y: 4 });
    walk(5);
    expect(state.players[0].score).toBe(1);
  });

  it("delivers on a cell where another ship of the same side stands", () => {
    const { state, u, walk } = loaded();
    Object.assign(unit(state, "p0-u1"), { x: 0, y: 5 });
    walk(5);
    expect(at(u)).toEqual({ x: 0, y: 5 });
    expect(state.players[0].score).toBe(1);
  });
});

describe("where to go after the delivery", () => {
  it("delivers first and then sets off by itself", () => {
    const { cfg, state, u, walk } = loaded();
    send(cfg, state, u, { x: 3, y: 8 });
    expect(u.nextTarget).toEqual({ x: 3, y: 8 });
    expect(u.path.at(-1)).toEqual({ x: 0, y: 5 });
    walk(5);
    expect(state.players[0].score).toBe(1);
    expect(u).toMatchObject({ target: { x: 3, y: 8 }, nextTarget: null });
    walk(6);
    expect(at(u)).toEqual({ x: 3, y: 8 });
    expect(u.target).toBeNull();
  });

  it("loses no time at home", () => {
    const { cfg, state, u } = loaded();
    send(cfg, state, u, { x: 3, y: 5 });
    step(cfg, state, cfg.moveMsPerCell * 6.5);
    expect(at(u)).toEqual({ x: 1, y: 5 });
    expect(u.progressMs).toBe(cfg.moveMsPerCell / 2);
  });

  it("follows the latest order", () => {
    const { cfg, state, u, walk } = loaded();
    send(cfg, state, u, { x: 3, y: 8 });
    send(cfg, state, u, { x: 2, y: 5 });
    walk(7);
    expect(at(u)).toEqual({ x: 2, y: 5 });
  });

  it("stays home when told to go to a home cell", () => {
    const { cfg, state, u, walk } = loaded();
    send(cfg, state, u, { x: 3, y: 8 });
    send(cfg, state, u, { x: 0, y: 7 });
    expect(u.nextTarget).toBeNull();
    walk(12);
    expect(state.players[0].score).toBe(1);
    expect(at(u)).toEqual({ x: 0, y: 7 });
  });

  it("does not count the opponent's home as home", () => {
    const { cfg, state, u } = loaded();
    send(cfg, state, u, { x: cfg.boardWidth - 1, y: 5 });
    expect(isReturning(u)).toBe(true);
    expect(u.nextTarget).toEqual({ x: cfg.boardWidth - 1, y: 5 });
  });

  it("goes to the cell even if the opponent took the package there, and stops", () => {
    const { cfg, state, u, walk } = loaded();
    state.packages.push({ id: "b", x: 5, y: 7, points: 1 });
    send(cfg, state, u, { x: 5, y: 7 });
    state.packages = [];
    walk(5 + 7);
    expect(at(u)).toEqual({ x: 5, y: 7 });
    walk(3);
    expect(at(u)).toEqual({ x: 5, y: 7 });
  });

  it("fetches the package there and brings it home too", () => {
    const { cfg, state, u, walk } = loaded();
    state.packages.push({ id: "b", x: 5, y: 7, points: 1 });
    send(cfg, state, u, { x: 5, y: 7 });
    walk(5 + 7 + 5);
    expect(state.players[0].score).toBe(2);
    expect(at(u)).toEqual({ x: 0, y: 7 });
  });

  it("goes straight to a cell when told to go now, and home from there", () => {
    const { cfg, state, u, walk } = loaded();
    send(cfg, state, u, { x: 3, y: 8 });
    send(cfg, state, u, { x: 5, y: 7 }, true);
    walk(2);
    expect(at(u)).toEqual({ x: 5, y: 7 });
    expect(state.players[0].score).toBe(0);
    walk(5);
    expect(state.players[0].score).toBe(1);
    // The order for after the delivery still stands.
    walk(4);
    expect(at(u)).toEqual({ x: 3, y: 8 });
  });

  it("turns home again when a new order replaces the one for now", () => {
    const { cfg, state, u } = loaded();
    send(cfg, state, u, { x: 9, y: 5 }, true);
    send(cfg, state, u, { x: 3, y: 8 });
    expect(isReturning(u)).toBe(true);
    expect(u.path.at(-1)).toEqual({ x: 0, y: 5 });
  });

  it("does not get stuck when told to go where it already is", () => {
    const { cfg, state, u, walk } = loaded();
    send(cfg, state, u, at(u), true);
    walk(5);
    expect(state.players[0].score).toBe(1);
  });

  it("is forgotten when the match ends", () => {
    const { cfg, state, u } = loaded();
    send(cfg, state, u, { x: 3, y: 8 });
    forfeit(state, 1);
    expect(u.nextTarget).toBeNull();
  });
});

describe("what the opponent sees", () => {
  it("shows the cell for after the delivery only to the ship's owner", () => {
    const { cfg, state, u } = loaded();
    send(cfg, state, u, { x: 3, y: 8 });
    const next = (viewer: 0 | 1) => toPublicState(state, viewer).units.find((v) => v.id === u.id)!.nextTarget;
    expect(next(0)).toEqual({ x: 3, y: 8 });
    expect(next(1)).toBeNull();
    expect(JSON.stringify(toPublicState(state, 1))).not.toContain('"nextTarget":{');
    // The match itself keeps it.
    expect(u.nextTarget).toEqual({ x: 3, y: 8 });
  });
});

describe("the simple bot", () => {
  it("leaves ships with a package to come home by themselves", () => {
    const { cfg, state, u } = loaded();
    state.packages.push({ id: "b", x: 5, y: 7, points: 1 });
    const orders = decideSimple({ config: cfg, you: 0, match: toPublicState(state, 0) }).filter(
      (c) => c.type === "move",
    );
    expect(orders).toEqual([{ type: "move", unitId: "p0-u1", to: { x: 5, y: 7 } }]);
    step(cfg, state, DEFAULT_CONFIG.moveMsPerCell * 5);
    expect(u.carrying).toBeNull();
  });
});
