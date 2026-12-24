import { describe, expect, it } from "vitest";
import { decideSimple, placeSimple } from "../src/shared/bots/simple";
import { DEFAULT_CONFIG, EASY_CONFIG, MODE_CONFIGS, parseGameMode, type GameConfig } from "../src/shared/config";
import { applyCommand, createMatch, step, toPublicState } from "../src/shared/game";

describe("game modes", () => {
  it("gives two squads and a package every 3 seconds in the normal rules", () => {
    expect(MODE_CONFIGS.normal).toBe(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG.unitsPerPlayer).toBe(2);
    expect(DEFAULT_CONFIG.package.spawnIntervalMs).toBe(3_000);
  });

  it("gives one squad and packages half as often in easy", () => {
    expect(MODE_CONFIGS.easy).toBe(EASY_CONFIG);
    expect(EASY_CONFIG.unitsPerPlayer).toBe(1);
    expect(EASY_CONFIG.package.spawnIntervalMs).toBe(DEFAULT_CONFIG.package.spawnIntervalMs * 2);
    expect(createMatch(EASY_CONFIG, 1).units.filter((u) => u.owner === 0)).toHaveLength(1);
  });

  it("regains walls twice as fast in easy with the one squad at home", () => {
    const cfg: GameConfig = EASY_CONFIG;
    expect(cfg.wall.homeRegenMultiplier).toHaveLength(cfg.unitsPerPlayer + 1);
    const state = createMatch(cfg, 42);
    step(cfg, state, cfg.countdownMs);
    state.players[0].wallStock = 0;
    step(cfg, state, cfg.wall.regenMs / 2 - 100);
    expect(state.players[0].wallStock).toBe(0);
    step(cfg, state, 100);
    expect(state.players[0].wallStock).toBe(1);
  });

  it("lets the bot place and play its one squad in easy", () => {
    const cfg = EASY_CONFIG;
    const state = createMatch(cfg, 7);
    const placing = placeSimple({ config: cfg, you: 1, match: toPublicState(state, 1) });
    expect(placing).toHaveLength(1);
    for (const command of placing) expect(applyCommand(cfg, state, 1, command)).toEqual({ ok: true });
    step(cfg, state, cfg.countdownMs);
    state.packages = [{ id: "pkg", x: 5, y: 5, points: 1 }];
    const commands = decideSimple({ config: cfg, you: 1, match: toPublicState(state, 1) });
    expect(commands.filter((c) => c.type === "move")).toEqual([{ type: "move", unitId: "p1-u0", to: { x: 5, y: 5 } }]);
  });

  it("reads unknown or missing modes as the normal rules", () => {
    expect(parseGameMode("easy")).toBe("easy");
    expect(parseGameMode("normal")).toBe("normal");
    expect(parseGameMode("hard")).toBe("normal");
    expect(parseGameMode(null)).toBe("normal");
  });
});
