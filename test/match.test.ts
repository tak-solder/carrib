import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { boardCenter, createMatch, forfeit, isAnyHomeCell, step } from "../src/shared/game";
import type { MatchState } from "../src/shared/types";
import { playing } from "./helpers";

describe("match clock", () => {
  it("carries time past the countdown into the match", () => {
    const state = createMatch(DEFAULT_CONFIG, 1);
    step(DEFAULT_CONFIG, state, DEFAULT_CONFIG.countdownMs + 700);
    expect(state.phase).toBe("playing");
    expect(state.countdownRemainingMs).toBe(0);
    expect(state.elapsedMs).toBe(700);
  });

  it("ignores zero and negative steps", () => {
    const state = createMatch(DEFAULT_CONFIG, 1);
    const before = structuredClone(state);
    step(DEFAULT_CONFIG, state, 0);
    step(DEFAULT_CONFIG, state, -100);
    expect(state).toEqual(before);
  });

  it("never runs past the match length, and does nothing once finished", () => {
    const { cfg, state } = playing();
    step(cfg, state, cfg.matchDurationMs - 1);
    expect(state.phase).toBe("playing");
    step(cfg, state, 10_000);
    expect(state.phase).toBe("finished");
    expect(state.elapsedMs).toBe(cfg.matchDurationMs);
    const after = structuredClone(state);
    step(cfg, state, 10_000);
    expect(state).toEqual(after);
  });

  it("declares a draw on equal scores and player 0 when ahead", () => {
    const draw = playing();
    draw.state.players[0].score = 3;
    draw.state.players[1].score = 3;
    step(draw.cfg, draw.state, draw.cfg.matchDurationMs);
    expect(draw.state.winner).toBe("draw");

    const win = playing();
    win.state.players[0].score = 1;
    step(win.cfg, win.state, win.cfg.matchDurationMs);
    expect(win.state.winner).toBe(0);
  });

  it("ends a forfeited match with the other player winning, whatever the score", () => {
    const { cfg, state } = playing();
    state.players[1].score = 5;
    state.units[0]!.target = { x: 5, y: 5 };
    state.units[0]!.path = [{ x: 1, y: state.units[0]!.y }];
    forfeit(state, 1);
    expect(state.phase).toBe("finished");
    expect(state.winner).toBe(0);
    expect(state.forfeitedBy).toBe(1);
    expect(state.units.every((u) => u.target === null && u.path.length === 0)).toBe(true);
    const after = structuredClone(state);
    step(cfg, state, 10_000);
    forfeit(state, 0);
    expect(state).toEqual(after);
  });

  it("can end a match during the countdown", () => {
    const state = createMatch(DEFAULT_CONFIG, 1);
    forfeit(state, 0);
    expect(state.phase).toBe("finished");
    expect(state.winner).toBe(1);
    expect(state.countdownRemainingMs).toBe(0);
  });

  it("leaves forfeitedBy unset when time runs out", () => {
    const { cfg, state } = playing();
    step(cfg, state, cfg.matchDurationMs);
    expect(state.forfeitedBy).toBeNull();
  });
});

/** Runs a match with spawning on and returns every package position seen. */
function spawnHistory(cfg: GameConfig, seed: number): string[] {
  const state = createMatch(cfg, seed);
  const seen: string[] = [];
  step(cfg, state, cfg.countdownMs);
  for (let t = 0; t < 60_000; t += cfg.package.spawnIntervalMs) {
    for (const p of state.packages) seen.push(`${p.id}@${p.x},${p.y}`);
    state.packages = [];
    step(cfg, state, cfg.package.spawnIntervalMs);
  }
  return seen;
}

describe("package spawning", () => {
  it("is deterministic for a seed and varies between seeds", () => {
    expect(spawnHistory(DEFAULT_CONFIG, 7)).toEqual(spawnHistory(DEFAULT_CONFIG, 7));
    expect(spawnHistory(DEFAULT_CONFIG, 7)).not.toEqual(spawnHistory(DEFAULT_CONFIG, 8));
  });

  it("spawns near the center, never on a home column, up to the board limit", () => {
    const cfg = DEFAULT_CONFIG;
    const state = createMatch(cfg, 3);
    const center = boardCenter(cfg);
    step(cfg, state, cfg.countdownMs);
    for (let i = 0; i < 20; i++) {
      step(cfg, state, cfg.package.spawnIntervalMs);
      expect(state.packages.length).toBeLessThanOrEqual(cfg.package.maxOnBoard);
      for (const p of state.packages) {
        expect(Math.abs(p.x - center.x)).toBeLessThanOrEqual(cfg.package.spawnRadius);
        expect(Math.abs(p.y - center.y)).toBeLessThanOrEqual(cfg.package.spawnRadius);
        expect(isAnyHomeCell(cfg, p)).toBe(false);
      }
    }
    expect(state.packages).toHaveLength(cfg.package.maxOnBoard);
    const positions = new Set(state.packages.map((p) => `${p.x},${p.y}`));
    expect(positions.size).toBe(state.packages.length);
  });

  it("keeps spawning on schedule after the board was full", () => {
    const cfg: GameConfig = { ...DEFAULT_CONFIG, package: { ...DEFAULT_CONFIG.package, maxOnBoard: 1 } };
    const state = createMatch(cfg, 3);
    step(cfg, state, cfg.countdownMs);
    expect(state.packages).toHaveLength(1);
    step(cfg, state, cfg.package.spawnIntervalMs);
    expect(state.packages).toHaveLength(1);
    state.packages = [];
    step(cfg, state, cfg.package.spawnIntervalMs - 1);
    expect(state.packages).toHaveLength(0);
    step(cfg, state, 1);
    expect(state.packages).toHaveLength(1);
  });

  it("skips cells that hold a wall or a unit", () => {
    const cfg: GameConfig = { ...DEFAULT_CONFIG, package: { ...DEFAULT_CONFIG.package, spawnRadius: 0 } };
    const center = boardCenter(cfg);
    const blockCenter = (state: MatchState, kind: "wall" | "unit") => {
      if (kind === "wall") state.walls.push({ ...center, owner: 0, expiresAtMs: null });
      else Object.assign(state.units[0]!, center);
    };
    for (const kind of ["wall", "unit"] as const) {
      const state = createMatch(cfg, 3);
      blockCenter(state, kind);
      step(cfg, state, cfg.countdownMs + cfg.package.spawnIntervalMs * 3);
      expect(state.packages).toEqual([]);
    }
  });
});
