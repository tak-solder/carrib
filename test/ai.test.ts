import { describe, expect, it } from "vitest";
import { ControllerDriver, type Controller, type Observation } from "../src/shared/ai";
import { decideSimple } from "../src/shared/bots/simple";
import { DEFAULT_CONFIG } from "../src/shared/config";
import { applyCommand, createMatch, step, toPublicState } from "../src/shared/game";
import type { Command } from "../src/shared/types";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferredController() {
  const calls: Array<(commands: Command[]) => void> = [];
  const controller: Controller = {
    decide: () => new Promise<Command[]>((resolve) => calls.push(resolve)),
  };
  return { controller, calls };
}

function observation(): Observation {
  const state = createMatch(DEFAULT_CONFIG, 1);
  return { config: DEFAULT_CONFIG, you: 1, match: toPublicState(state, 1) };
}

describe("ControllerDriver", () => {
  it("asks at most once per interval and never twice at the same time", async () => {
    const { controller, calls } = deferredController();
    const driver = new ControllerDriver(controller, 1_000);
    const applied: Command[][] = [];
    driver.poll(0, observation, (c) => applied.push(c));
    driver.poll(2_000, observation, (c) => applied.push(c));
    expect(calls).toHaveLength(1); // still waiting for the first answer
    calls[0]!([]);
    await flush();
    driver.poll(2_500, observation, (c) => applied.push(c));
    expect(calls).toHaveLength(2);
    driver.poll(2_900, observation, (c) => applied.push(c));
    expect(calls).toHaveLength(2); // too soon after the last ask
    expect(applied).toEqual([[]]);
  });

  it("drops answers that arrive after a reset", async () => {
    const { controller, calls } = deferredController();
    const driver = new ControllerDriver(controller, 1_000);
    const applied: Command[][] = [];
    driver.poll(0, observation, (c) => applied.push(c));
    driver.reset();
    calls[0]!([{ type: "placeWall", at: { x: 5, y: 5 }, orientation: "vertical" }]);
    await flush();
    expect(applied).toEqual([]);
  });

  it("keeps going after a controller fails", async () => {
    const controller: Controller = { decide: () => Promise.reject(new Error("api down")) };
    const driver = new ControllerDriver(controller, 1_000);
    let asks = 0;
    const observe = () => {
      asks++;
      return observation();
    };
    driver.poll(0, observe, () => {});
    await flush();
    driver.poll(1_000, observe, () => {});
    expect(asks).toBe(2);
  });
});

describe("simple bot", () => {
  it("collects packages and scores over a match", () => {
    const cfg = DEFAULT_CONFIG;
    const state = createMatch(cfg, 7);
    const rejected: unknown[] = [];
    while (state.phase !== "finished") {
      if (state.phase === "playing") {
        const decided = decideSimple({ config: cfg, you: 1, match: toPublicState(state, 1) });
        for (const command of decided) {
          const result = applyCommand(cfg, state, 1, command);
          if (!result.ok) rejected.push({ command, result });
        }
      }
      step(cfg, state, cfg.aiDecisionIntervalMs.normal);
    }
    expect(rejected).toEqual([]);
    expect(state.players[1].score).toBeGreaterThan(0);
    expect(state.players[0].score).toBe(0);
    expect(state.winner).toBe(1);
  });
});
