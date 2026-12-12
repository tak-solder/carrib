import type { Controller, Observation } from "../ai";
import { canPlaceWall, homeColumn } from "../game";
import { gridLine } from "../grid";
import type { Cell, Command, PlayerIndex, PublicMatchState } from "../types";

const distance = (a: Cell, b: Cell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export interface SimpleBotOptions {
  /** Shortest match time between two walls, so the bot does not empty its stock at once. */
  wallIntervalMs: number;
}

export const SIMPLE_BOT_DEFAULTS: SimpleBotOptions = {
  wallIntervalMs: 5_000,
};

/** What one bot remembers between decisions within a match. */
export interface SimpleBotMemory {
  lastWallAtMs: number | null;
}

/**
 * Where the bot would put a wall now, or `null`. It looks at each package and
 * each opponent unit that is not carrying anything, starting with the closest
 * pair. On the straight line from that unit to the package, it picks the cell
 * next to the package, and moves one cell toward the unit at a time while the
 * cell cannot take a wall. If no cell on the line can, it tries the next pair.
 */
export function chooseWall(
  config: Observation["config"],
  you: PlayerIndex,
  match: PublicMatchState,
): Cell | null {
  if (match.players[you].wallStock < 1) return null;
  const opponents = match.units.filter((u) => u.owner !== you && u.carrying === null);
  const pairs = match.packages
    .flatMap((pkg) => opponents.map((unit) => ({ pkg, unit, d: distance(pkg, unit) })))
    .sort((a, b) => a.d - b.d);
  for (const { pkg, unit } of pairs) {
    // Drop the package's own cell and the unit's cell.
    const between = gridLine(pkg, unit).slice(1, -1);
    const cell = between.find((c) => canPlaceWall(config, match, you, c).ok);
    if (cell) return cell;
  }
  return null;
}

/**
 * A rule-based opponent for testing seats and the AI plumbing. Idle units head
 * for the nearest package nobody on their side is going for, and units with a
 * package walk straight home. When it has a wall, it puts it in the way of the
 * opponent unit closest to a package (see `chooseWall`), at most one per
 * decision and one per `wallIntervalMs`.
 */
export function decideSimple(
  { config, you, match }: Observation,
  memory: SimpleBotMemory = { lastWallAtMs: null },
  options: SimpleBotOptions = SIMPLE_BOT_DEFAULTS,
): Command[] {
  const commands: Command[] = [];
  // A rematch starts the clock again.
  if (memory.lastWallAtMs !== null && memory.lastWallAtMs > match.elapsedMs) memory.lastWallAtMs = null;
  const wallReady =
    memory.lastWallAtMs === null || match.elapsedMs - memory.lastWallAtMs >= options.wallIntervalMs;
  const wall = wallReady ? chooseWall(config, you, match) : null;
  if (wall) {
    memory.lastWallAtMs = match.elapsedMs;
    commands.push({ type: "placeWall", at: wall });
  }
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

/**
 * Spreads the units evenly along the home zone, so that each covers its own
 * part of the board instead of starting side by side.
 */
export function placeSimple({ config, you, match }: Observation): Command[] {
  const own = match.units.filter((u) => u.owner === you);
  const x = homeColumn(config, you);
  const cells = own.map((_, i) => ({ x, y: Math.floor(((i + 0.5) * config.boardHeight) / own.length) }));
  // Place in an order that never lands on a teammate still at its old cell.
  const at = new Map(own.map((u) => [u.id, { x: u.x, y: u.y } as Cell]));
  const pending = own.map((u, i) => ({ unitId: u.id, cell: cells[i]! }));
  const commands: Command[] = [];
  while (pending.length > 0) {
    const index = pending.findIndex(({ unitId, cell }) =>
      [...at].every(([id, c]) => id === unitId || c.x !== cell.x || c.y !== cell.y),
    );
    if (index < 0) break;
    const { unitId, cell } = pending.splice(index, 1)[0]!;
    at.set(unitId, cell);
    commands.push({ type: "placeUnit", unitId, at: cell });
  }
  return commands;
}

/** A fresh simple bot for one match, with its own memory. */
export function createSimpleBot(options: SimpleBotOptions = SIMPLE_BOT_DEFAULTS): Controller {
  const memory: SimpleBotMemory = { lastWallAtMs: null };
  return {
    decide: async (observation) => decideSimple(observation, memory, options),
    place: async (observation) => placeSimple(observation),
  };
}
