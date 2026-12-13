import { describe, expect, it } from "vitest";
import { ControllerDriver, type Controller, type Observation } from "../src/shared/ai";
import { placeSimple } from "../src/shared/bots/simple";
import { DEFAULT_CONFIG } from "../src/shared/config";
import { applyCommand, createMatch, defaultPlacement, homeColumn, step, toPublicState } from "../src/shared/game";
import { parseClientMessage } from "../src/shared/protocol";
import type { Command, MatchState, PlayerIndex } from "../src/shared/types";
import { statePayloads, type RoomStatus } from "../src/worker/state-message";

const config = DEFAULT_CONFIG;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function unit(state: MatchState, id: string) {
  const found = state.units.find((u) => u.id === id);
  if (!found) throw new Error(`no unit ${id}`);
  return found;
}

const status = (): RoomStatus => ({
  connected: [true, true],
  rematchVotes: [false, false],
  bots: [false, false],
  disconnectForfeit: null,
});

const observe = (): Observation => ({ config, you: 1, match: toPublicState(createMatch(config, 1), 1) });

const place = (state: MatchState, player: PlayerIndex, unitId: string, x: number, y: number) =>
  applyCommand(config, state, player, { type: "placeUnit", unitId, at: { x, y } });

describe("placing units before the match", () => {
  it("lets each player put their units anywhere in their own home zone", () => {
    const state = createMatch(config, 1);
    const home1 = homeColumn(config, 1);
    expect(place(state, 0, "p0-u0", 0, 0)).toEqual({ ok: true });
    expect(place(state, 1, "p1-u2", home1, config.boardHeight - 1)).toEqual({ ok: true });
    expect(unit(state, "p0-u0")).toMatchObject({ x: 0, y: 0 });
    expect(unit(state, "p1-u2")).toMatchObject({ x: home1, y: config.boardHeight - 1 });
    // Placing again moves the unit again.
    expect(place(state, 0, "p0-u0", 0, 10)).toEqual({ ok: true });
    expect(unit(state, "p0-u0")).toMatchObject({ x: 0, y: 10 });
  });

  it("refuses cells outside your home, a teammate's cell and the opponent's units", () => {
    const state = createMatch(config, 1);
    expect(place(state, 0, "p0-u0", 1, 0)).toEqual({ ok: false, reason: "not_your_home" });
    expect(place(state, 0, "p0-u0", homeColumn(config, 1), 0)).toEqual({ ok: false, reason: "not_your_home" });
    expect(place(state, 0, "p0-u0", 0, -1)).toEqual({ ok: false, reason: "out_of_bounds" });
    const teammate = unit(state, "p0-u1");
    expect(place(state, 0, "p0-u0", teammate.x, teammate.y)).toEqual({ ok: false, reason: "occupied" });
    expect(place(state, 0, "p1-u0", 0, 0)).toEqual({ ok: false, reason: "not_your_unit" });
    expect(place(state, 0, "nope", 0, 0)).toEqual({ ok: false, reason: "unknown_unit" });
  });

  it("only works during the countdown, and nothing else does", () => {
    const state = createMatch(config, 1);
    const u = unit(state, "p0-u0");
    expect(applyCommand(config, state, 0, { type: "move", unitId: u.id, to: { x: 3, y: 3 } })).toEqual({
      ok: false,
      reason: "not_playing",
    });
    step(config, state, config.countdownMs);
    expect(state.phase).toBe("playing");
    expect(place(state, 0, "p0-u0", 0, 0)).toEqual({ ok: false, reason: "not_placing" });
  });

  it("keeps the default cells for units nobody placed", () => {
    const state = createMatch(config, 1);
    place(state, 0, "p0-u0", 0, 0);
    step(config, state, config.countdownMs);
    const defaults = defaultPlacement(config, 0);
    expect(unit(state, "p0-u1")).toMatchObject(defaults[1]!);
    expect(unit(state, "p0-u2")).toMatchObject(defaults[2]!);
    expect(unit(state, "p1-u0")).toMatchObject(defaultPlacement(config, 1)[0]!);
  });
});

describe("keeping placements secret", () => {
  it("shows each player only their own units until the match starts", () => {
    const state = createMatch(config, 1);
    place(state, 1, "p1-u0", homeColumn(config, 1), 0);
    const seenBy0 = toPublicState(state, 0);
    expect(seenBy0.units.every((u) => u.owner === 0)).toBe(true);
    expect(toPublicState(state, 1).units.every((u) => u.owner === 1)).toBe(true);
    step(config, state, config.countdownMs);
    // Both sides are revealed at the same moment.
    const revealed = toPublicState(state, 0);
    expect(revealed.units).toHaveLength(config.unitsPerPlayer * 2);
    expect(revealed.units.find((u) => u.id === "p1-u0")).toMatchObject({ x: homeColumn(config, 1), y: 0 });
  });

  it("never puts the opponent's units in the message sent to a player during the countdown", () => {
    const state = createMatch(config, 1);
    place(state, 1, "p1-u0", homeColumn(config, 1), 0);
    const [to0, to1] = statePayloads(status(), state);
    expect(to0).not.toContain("p1-u");
    expect(to1).not.toContain("p0-u");
    expect(JSON.parse(to0).match.units).toHaveLength(config.unitsPerPlayer);
    // The room's own state still has everything.
    expect(state.units).toHaveLength(config.unitsPerPlayer * 2);
    step(config, state, config.countdownMs);
    const [after] = statePayloads(status(), state);
    expect(after).toContain("p1-u0");
  });

  it("parses the placement command from a browser", () => {
    expect(
      parseClientMessage(
        JSON.stringify({ type: "command", command: { type: "placeUnit", unitId: "p0-u1", at: { x: 0, y: 2 } } }),
      ),
    ).toEqual({
      type: "command",
      command: { type: "placeUnit", unitId: "p0-u1", at: { x: 0, y: 2 } },
    });
    expect(
      parseClientMessage(
        JSON.stringify({ type: "command", command: { type: "placeUnit", unitId: "p0-u1", at: { x: 0.5, y: 2 } } }),
      ),
    ).toBeNull();
  });
});

describe("AI placement", () => {
  it("spreads the simple bot's units over its home zone with valid commands", () => {
    for (const you of [0, 1] as const) {
      const state = createMatch(config, 3);
      const observation: Observation = { config, you, match: toPublicState(state, you) };
      const commands = placeSimple(observation);
      expect(commands).toHaveLength(config.unitsPerPlayer);
      for (const command of commands) expect(applyCommand(config, state, you, command)).toEqual({ ok: true });
      const own = state.units.filter((u) => u.owner === you);
      expect(own.every((u) => u.x === homeColumn(config, you))).toBe(true);
      expect(new Set(own.map((u) => u.y)).size).toBe(own.length);
      expect(own.map((u) => u.y)).not.toEqual(defaultPlacement(config, you).map((c) => c.y));
    }
  });

  it("asks a controller where to place once per match, and drops late answers after a reset", async () => {
    const answers: Array<(commands: Command[]) => void> = [];
    let asks = 0;
    const controller: Controller = {
      decide: async () => [],
      place: () => {
        asks++;
        return new Promise<Command[]>((resolve) => answers.push(resolve));
      },
    };
    const driver = new ControllerDriver(controller, 1_000);
    const applied: Command[][] = [];
    driver.pollPlacement(observe, (c) => applied.push(c));
    driver.pollPlacement(observe, (c) => applied.push(c));
    expect(asks).toBe(1);
    driver.reset();
    answers[0]!([{ type: "placeUnit", unitId: "p1-u0", at: { x: 10, y: 0 } }]);
    await flush();
    expect(applied).toEqual([]);
    driver.pollPlacement(observe, (c) => applied.push(c));
    expect(asks).toBe(2);
    answers[1]!([]);
    await flush();
    expect(applied).toEqual([[]]);
  });

  it("gives an AI opponent no view of the other side's placement", () => {
    const state = createMatch(config, 1);
    place(state, 0, "p0-u0", 0, 0);
    const observation: Observation = { config, you: 1, match: toPublicState(state, 1) };
    expect(observation.match.units.some((u) => u.owner === 0)).toBe(false);
  });
});
