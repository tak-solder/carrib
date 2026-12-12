import { describe, expect, it } from "vitest";
import { chooseWall, decideSimple, type SimpleBotMemory } from "../src/shared/bots/simple";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { applyCommand, createMatch, step, toPublicState } from "../src/shared/game";
import { gridLine } from "../src/shared/grid";
import type { Cell, MatchState } from "../src/shared/types";

const config: GameConfig = DEFAULT_CONFIG;
const BOT = 1 as const;

/**
 * A started match with one package at (5, 5). The opponent's first unit stands
 * at `near`, and everything else is out of the way in the corners.
 */
function setup(near: Cell): MatchState {
  const state = createMatch(config, 42);
  step(config, state, config.countdownMs);
  state.nextPackageSpawnAtMs = Number.POSITIVE_INFINITY;
  state.packages = [{ id: "pkg", x: 5, y: 5, points: 1 }];
  const spots: Record<string, Cell> = {
    "p0-u0": near,
    "p0-u1": { x: 0, y: 0 },
    "p0-u2": { x: 0, y: 10 },
    "p1-u0": { x: 10, y: 0 },
    "p1-u1": { x: 10, y: 1 },
    "p1-u2": { x: 10, y: 10 },
  };
  for (const u of state.units) Object.assign(u, spots[u.id]);
  return state;
}

const observe = (state: MatchState) => ({ config, you: BOT, match: toPublicState(state, BOT) });
const wallOf = (state: MatchState) => chooseWall(config, BOT, toPublicState(state, BOT));
const unitById = (state: MatchState, id: string) => state.units.find((u) => u.id === id)!;

describe("gridLine", () => {
  it("joins cells side by side, with no diagonal steps", () => {
    const line = gridLine({ x: 0, y: 0 }, { x: 5, y: 2 });
    expect(line).toHaveLength(5 + 2 + 1);
    expect(line[0]).toEqual({ x: 0, y: 0 });
    expect(line.at(-1)).toEqual({ x: 5, y: 2 });
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBe(1);
    }
  });

  it("stays close to the true line", () => {
    expect(gridLine({ x: 0, y: 0 }, { x: 4, y: 1 })).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 4, y: 1 },
    ]);
  });

  it("follows a straight row or column", () => {
    expect(gridLine({ x: 3, y: 2 }, { x: 3, y: 0 })).toEqual([
      { x: 3, y: 2 },
      { x: 3, y: 1 },
      { x: 3, y: 0 },
    ]);
  });
});

describe("simple bot walls", () => {
  it("puts the wall next to the package, on the side of the closest opponent unit", () => {
    expect(wallOf(setup({ x: 2, y: 5 }))).toEqual({ x: 4, y: 5 });
    expect(wallOf(setup({ x: 5, y: 8 }))).toEqual({ x: 5, y: 6 });
  });

  it("takes the cell next to the package along the line when the unit is off to a slant", () => {
    // From (5, 5) to (2, 3) the line leaves along x first.
    expect(wallOf(setup({ x: 2, y: 3 }))).toEqual({ x: 4, y: 5 });
    // From (5, 5) to (4, 1) it leaves along y first.
    expect(wallOf(setup({ x: 4, y: 1 }))).toEqual({ x: 5, y: 4 });
  });

  it("moves one cell toward the unit when the first cell cannot take a wall", () => {
    const walled = setup({ x: 2, y: 5 });
    walled.walls.push({ x: 4, y: 5, owner: 0, expiresAtMs: null });
    expect(wallOf(walled)).toEqual({ x: 3, y: 5 });

    const occupied = setup({ x: 2, y: 5 });
    Object.assign(unitById(occupied, "p1-u0"), { x: 4, y: 5 });
    expect(wallOf(occupied)).toEqual({ x: 3, y: 5 });
  });

  it("never walls a home column", () => {
    // From (5, 5) to (0, 5): the cells between are 4..1, and 1 is not home.
    const state = setup({ x: 0, y: 5 });
    for (const x of [4, 3, 2]) state.walls.push({ x, y: 5, owner: 0, expiresAtMs: null });
    expect(wallOf(state)).toEqual({ x: 1, y: 5 });
    state.walls.push({ x: 1, y: 5, owner: 0, expiresAtMs: null });
    // Nothing left on that line, and the other opponent units are farther away.
    expect(wallOf(state)).not.toEqual({ x: 0, y: 5 });
  });

  it("goes on to the next closest pair when no cell on the line can take a wall", () => {
    // The closest unit stands right next to the package, so there is no cell between them.
    const state = setup({ x: 4, y: 5 });
    Object.assign(unitById(state, "p0-u1"), { x: 5, y: 2 });
    expect(wallOf(state)).toEqual({ x: 5, y: 4 });
  });

  it("ignores opponent units that are carrying a package", () => {
    const state = setup({ x: 3, y: 5 });
    unitById(state, "p0-u0").carrying = 1;
    Object.assign(unitById(state, "p0-u1"), { x: 5, y: 8 });
    expect(wallOf(state)).toEqual({ x: 5, y: 6 });
  });

  it("places nothing without walls in stock", () => {
    const state = setup({ x: 2, y: 5 });
    state.players[BOT].wallStock = 0;
    expect(wallOf(state)).toBeNull();
    expect(decideSimple(observe(state)).some((c) => c.type === "placeWall")).toBe(false);
  });

  it("places nothing when there is no package", () => {
    const state = setup({ x: 2, y: 5 });
    state.packages = [];
    expect(wallOf(state)).toBeNull();
  });

  it("places at most one wall per decision, and waits between walls", () => {
    const state = setup({ x: 2, y: 5 });
    state.players[BOT].wallStock = 5;
    const memory: SimpleBotMemory = { lastWallAtMs: null };
    const options = { wallIntervalMs: 5_000 };
    const walls = () => decideSimple(observe(state), memory, options).filter((c) => c.type === "placeWall");

    const first = walls();
    expect(first).toEqual([{ type: "placeWall", at: { x: 4, y: 5 } }]);
    expect(applyCommand(config, state, BOT, first[0]!)).toEqual({ ok: true });

    state.elapsedMs += 4_999;
    expect(walls()).toEqual([]);
    state.elapsedMs += 1;
    expect(walls()).toEqual([{ type: "placeWall", at: { x: 3, y: 5 } }]);
  });

  it("forgets the last wall when a rematch restarts the clock", () => {
    const state = setup({ x: 2, y: 5 });
    const memory: SimpleBotMemory = { lastWallAtMs: 90_000 };
    state.elapsedMs = 1_000;
    expect(decideSimple(observe(state), memory).some((c) => c.type === "placeWall")).toBe(true);
  });

  it("only gives wall commands the game accepts over a whole match, and uses its walls", () => {
    const state = createMatch(config, 7);
    const memory: SimpleBotMemory = { lastWallAtMs: null };
    // The other side walks toward packages too, so there is someone to block.
    const runner = { x: 0, y: 0 };
    const refused: string[] = [];
    while (state.phase !== "finished") {
      if (state.phase === "playing") {
        const pkg = state.packages[0];
        const mover = unitById(state, "p0-u0");
        if (pkg && mover.carrying === null && (runner.x !== pkg.x || runner.y !== pkg.y)) {
          Object.assign(runner, pkg);
          applyCommand(config, state, 0, { type: "move", unitId: mover.id, to: { x: pkg.x, y: pkg.y } });
        }
        for (const command of decideSimple(observe(state), memory)) {
          const result = applyCommand(config, state, BOT, command);
          if (!result.ok) refused.push(`${command.type}: ${result.reason}`);
        }
      }
      step(config, state, config.aiDecisionIntervalMs.normal);
    }
    expect(refused).toEqual([]);
    expect(state.walls.filter((w) => w.owner === BOT).length).toBeGreaterThan(5);
  });
});
