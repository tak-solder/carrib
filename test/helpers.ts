import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";
import { createMatch, step } from "../src/shared/game";
import type { MatchState, Unit } from "../src/shared/types";

/**
 * A match that has just entered the playing phase, with no packages on the
 * board and package spawning turned off, so a test controls everything.
 */
export function playing(overrides: Partial<GameConfig> = {}, seed = 42): { cfg: GameConfig; state: MatchState } {
  const cfg = { ...DEFAULT_CONFIG, ...overrides };
  const state = createMatch(cfg, seed);
  step(cfg, state, cfg.countdownMs);
  state.packages = [];
  state.nextPackageSpawnAtMs = Number.POSITIVE_INFINITY;
  return { cfg, state };
}

export function unit(state: MatchState, id: string): Unit {
  const found = state.units.find((u) => u.id === id);
  if (!found) throw new Error(`no unit ${id}`);
  return found;
}

/** Puts every unit somewhere off both home columns, one per row. */
export function moveEveryoneOffHome(cfg: GameConfig, state: MatchState): void {
  state.units.forEach((u, i) => {
    u.x = u.owner === 0 ? 2 : cfg.boardWidth - 3;
    u.y = i % cfg.boardHeight;
  });
}
