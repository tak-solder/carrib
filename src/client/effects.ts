import type { Cell, PlayerIndex, PublicMatchState } from "../shared/types";

/** Short pictures shown on top of the board when something happens. They change nothing in the game. */
export interface Effect {
  kind: "pickup" | "delivery";
  owner: PlayerIndex;
  /** The board cell where it happened. */
  at: Cell;
  points: number;
}

export interface RunningEffect extends Effect {
  startedAt: number;
}

export const EFFECT_MS = 900;

/** What happened between two snapshots of the same match. */
export function effectsBetween(before: PublicMatchState | null, after: PublicMatchState | null): Effect[] {
  if (!before || !after || before.phase !== "playing" || after.elapsedMs < before.elapsedMs) return [];
  const effects: Effect[] = [];
  for (const unit of after.units) {
    const old = before.units.find((u) => u.id === unit.id);
    if (!old) continue;
    const at = { x: unit.x, y: unit.y };
    if (old.carrying === null && unit.carrying !== null) {
      effects.push({ kind: "pickup", owner: unit.owner, at, points: unit.carrying });
    } else if (old.carrying !== null && unit.carrying === null) {
      effects.push({ kind: "delivery", owner: unit.owner, at, points: old.carrying });
    }
  }
  return effects;
}
