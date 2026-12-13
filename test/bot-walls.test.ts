import { describe, expect, it } from "vitest";
import { chooseWall, decideSimple, type SimpleBotMemory } from "../src/shared/bots/simple";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { applyCommand, createMatch, step, toPublicState } from "../src/shared/game";
import { gridLine } from "../src/shared/grid";
import type { Cell, MatchState, WallPlacement } from "../src/shared/types";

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

const v = (x: number, y: number): WallPlacement => ({ x, y, orientation: "vertical" });
const h = (x: number, y: number): WallPlacement => ({ x, y, orientation: "horizontal" });
const put = (state: MatchState, wall: WallPlacement) => state.walls.push({ ...wall, owner: 0, expiresAtMs: null });

describe("simple bot walls", () => {
  it("closes the border next to the package, on the side of the closest opponent unit", () => {
    // Between columns 4 and 5.
    expect(wallOf(setup({ x: 2, y: 5 }))).toEqual(v(4, 5));
    // Between rows 5 and 6.
    expect(wallOf(setup({ x: 5, y: 8 }))).toEqual(h(5, 5));
  });

  it("reaches toward the unit's side when the unit is off to a slant", () => {
    // From (5, 5) to (2, 3) the line leaves along x first; the unit is above row 5.
    expect(wallOf(setup({ x: 2, y: 3 }))).toEqual(v(4, 4));
    // From (5, 5) to (4, 1) it leaves along y first; the unit is left of column 5.
    expect(wallOf(setup({ x: 4, y: 1 }))).toEqual(h(4, 4));
  });

  it("uses the wall reaching the other way when the first one cannot go", () => {
    const state = setup({ x: 2, y: 5 });
    put(state, h(4, 5)); // crosses v(4, 5)
    expect(wallOf(state)).toEqual(v(4, 4));
  });

  it("moves one border toward the unit when neither wall fits at the first", () => {
    const state = setup({ x: 2, y: 5 });
    put(state, v(4, 5));
    expect(wallOf(state)).toEqual(v(3, 5));
  });

  it("never puts a wall along a home column", () => {
    // From (1, 5) to (0, 8) the line leaves along y, and the unit is on the
    // home side, but the wall reaching into the home column is not allowed.
    const state = setup({ x: 0, y: 8 });
    state.packages = [{ id: "pkg", x: 1, y: 5, points: 1 }];
    expect(wallOf(state)).toEqual(h(1, 5));
  });

  it("goes on to the next closest pair when no border on the line can take a wall", () => {
    // The closest unit stands right next to the package, and both walls
    // across that one border are crossed by walls already there.
    const state = setup({ x: 4, y: 5 });
    put(state, h(4, 4));
    put(state, h(4, 5));
    Object.assign(unitById(state, "p0-u1"), { x: 5, y: 2 });
    expect(wallOf(state)).toEqual(h(5, 3));
  });

  it("ignores opponent units that are carrying a package", () => {
    const state = setup({ x: 3, y: 5 });
    unitById(state, "p0-u0").carrying = 1;
    Object.assign(unitById(state, "p0-u1"), { x: 5, y: 8 });
    expect(wallOf(state)).toEqual(h(5, 5));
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
    expect(first).toEqual([{ type: "placeWall", at: { x: 4, y: 5 }, orientation: "vertical" }]);
    expect(applyCommand(config, state, BOT, first[0]!)).toEqual({ ok: true });

    state.elapsedMs += 4_999;
    expect(walls()).toEqual([]);
    state.elapsedMs += 1;
    expect(walls()).toEqual([{ type: "placeWall", at: { x: 3, y: 5 }, orientation: "vertical" }]);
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
    let placed = 0;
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
          else if (command.type === "placeWall") placed++;
        }
      }
      step(config, state, config.aiDecisionIntervalMs.normal);
    }
    expect(refused).toEqual([]);
    // Walls expire, so count what it placed rather than what still stands.
    expect(placed).toBeGreaterThan(5);
  });

  it("closes the same border again once its wall has expired", () => {
    const state = setup({ x: 2, y: 5 });
    state.players[BOT].wallStock = 2;
    const memory: SimpleBotMemory = { lastWallAtMs: null };
    const first = decideSimple(observe(state), memory).find((c) => c.type === "placeWall")!;
    expect(applyCommand(config, state, BOT, first)).toEqual({ ok: true });
    expect(state.walls).toEqual([expect.objectContaining({ ...v(4, 5), expiresAtMs: config.wall.lifetimeMs })]);
    // While it stands, the next wall goes one border further out.
    expect(wallOf(state)).toEqual(v(3, 5));
    step(config, state, config.wall.lifetimeMs!);
    expect(state.walls).toEqual([]);
    expect(wallOf(state)).toEqual(v(4, 5));
  });
});
