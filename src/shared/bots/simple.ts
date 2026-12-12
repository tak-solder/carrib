import type { Controller, Observation } from "../ai";
import { homeColumn } from "../game";
import type { Cell, Command } from "../types";

const distance = (a: Cell, b: Cell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/**
 * A rule-based opponent for testing seats and the AI plumbing. Idle units head
 * for the nearest package nobody on their side is going for, and units with a
 * package walk straight home. It never places walls.
 */
export function decideSimple({ config, you, match }: Observation): Command[] {
  const commands: Command[] = [];
  const own = match.units.filter((u) => u.owner === you);
  const claimed = new Set(
    own.filter((u) => u.target).map((u) => `${u.target!.x},${u.target!.y}`),
  );
  const home = homeColumn(config, you);
  for (const unit of own) {
    if (unit.carrying !== null) {
      if (unit.target?.x !== home) {
        commands.push({ type: "move", unitId: unit.id, to: { x: home, y: unit.y } });
      }
      continue;
    }
    if (unit.target) continue;
    const choice = match.packages
      .filter((p) => !claimed.has(`${p.x},${p.y}`))
      .sort((a, b) => distance(unit, a) - distance(unit, b))[0];
    if (!choice) continue;
    claimed.add(`${choice.x},${choice.y}`);
    commands.push({ type: "move", unitId: unit.id, to: { x: choice.x, y: choice.y } });
  }
  return commands;
}

export const simpleBot: Controller = {
  decide: async (observation) => decideSimple(observation),
};
