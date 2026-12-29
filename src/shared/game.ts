import type { GameConfig } from "./config";
import { edgeKey, findPath, findPathToNearest, inBounds, isConnected, sameCell } from "./grid";
import { nextRandom } from "./rng";
import type {
  Cell,
  Command,
  CommandResult,
  MatchState,
  PlayerIndex,
  PlayerState,
  PublicMatchState,
  Unit,
  WallPlacement,
} from "./types";
import { blockedEdges, wallEdges, wallInBounds, wallsClash } from "./walls";

const size = (config: GameConfig) => ({ width: config.boardWidth, height: config.boardHeight });

/** Player 0 owns the left column, player 1 the right column. */
export function homeColumn(config: GameConfig, player: PlayerIndex): number {
  return player === 0 ? 0 : config.boardWidth - 1;
}

export function isHomeCell(config: GameConfig, cell: Cell, player: PlayerIndex): boolean {
  return cell.x === homeColumn(config, player);
}

export function isAnyHomeCell(config: GameConfig, cell: Cell): boolean {
  return isHomeCell(config, cell, 0) || isHomeCell(config, cell, 1);
}

export function boardCenter(config: GameConfig): Cell {
  return { x: Math.floor(config.boardWidth / 2), y: Math.floor(config.boardHeight / 2) };
}

/** Whether packages can appear on a cell. Homes lie at both ends of `x`, so a row on screen is one `x`. */
export function isSpawnCell(config: GameConfig, cell: Cell): boolean {
  const center = boardCenter(config);
  return (
    Math.abs(cell.x - center.x) <= config.package.spawnRowsFromMiddle &&
    Math.abs(cell.y - center.y) <= config.package.spawnCellsToEachSide &&
    !isAnyHomeCell(config, cell)
  );
}

/**
 * Where a player's units stand when the countdown begins: side by side in the
 * middle of their home zone. Units the player does not move stay here.
 */
export function defaultPlacement(config: GameConfig, player: PlayerIndex): Cell[] {
  const x = homeColumn(config, player);
  const firstY = Math.floor((config.boardHeight - config.unitsPerPlayer) / 2);
  return Array.from({ length: config.unitsPerPlayer }, (_, i) => ({ x, y: firstY + i }));
}

function startingUnits(config: GameConfig, player: PlayerIndex): Unit[] {
  return defaultPlacement(config, player).map((cell, i) => ({
    id: `p${player}-u${i}`,
    owner: player,
    x: cell.x,
    y: cell.y,
    target: null,
    nextTarget: null,
    path: [],
    progressMs: 0,
    carrying: null,
  }));
}

function startingPlayer(config: GameConfig): PlayerState {
  return { score: 0, wallStock: config.wall.initialStock, wallRegenProgressMs: 0 };
}

export function createMatch(config: GameConfig, seed: number): MatchState {
  return {
    phase: "countdown",
    countdownRemainingMs: config.countdownMs,
    elapsedMs: 0,
    units: [...startingUnits(config, 0), ...startingUnits(config, 1)],
    walls: [],
    packages: [],
    players: [startingPlayer(config), startingPlayer(config)],
    nextPackageSpawnAtMs: 0,
    winner: null,
    forfeitedBy: null,
    rngState: seed | 0,
    nextId: 0,
  };
}

/**
 * The part of the state that `viewer` may see. During the countdown that
 * leaves out the opponent's units, so where they were placed stays secret
 * until the match starts and both sides are shown at once. Where the opponent's
 * units go after a delivery stays secret throughout.
 */
export function toPublicState(state: MatchState, viewer: PlayerIndex): PublicMatchState {
  const { rngState: _rng, nextId: _id, ...rest } = state;
  if (state.phase === "countdown") return { ...rest, units: state.units.filter((u) => u.owner === viewer) };
  return { ...rest, units: state.units.map((u) => (u.owner === viewer ? u : { ...u, nextTarget: null })) };
}

/** The cell a unit has already started stepping into, if any. */
export function committedStep(unit: Unit): Cell | null {
  return unit.progressMs > 0 && unit.path[0] ? unit.path[0] : null;
}

function wallKeys(state: PublicMatchState): Set<string> {
  return blockedEdges(state.walls);
}

function random(state: MatchState): number {
  const { value, state: next } = nextRandom(state.rngState);
  state.rngState = next;
  return value;
}

/** True if the unit is on its way home with a package because nobody sent it elsewhere. */
export function isReturning(unit: Unit): boolean {
  return unit.carrying !== null && unit.target === null;
}

/**
 * Recomputes a unit's path toward its target, or toward the nearest home cell
 * if it is returning with a package. A unit that is already part-way
 * into the next cell finishes that step first, unless a wall now closes it.
 */
function repath(config: GameConfig, unit: Unit, blocked: Set<string>): void {
  if (!unit.target && !isReturning(unit)) {
    // Keep only a step already in progress.
    unit.path = unit.progressMs > 0 && unit.path[0] ? [unit.path[0]] : [];
    if (unit.path.length === 0) unit.progressMs = 0;
    return;
  }
  let committed = committedStep(unit);
  // Walls cannot close a step in progress, but stay safe if one appears.
  if (committed && blocked.has(edgeKey(unit, committed))) {
    committed = null;
    unit.progressMs = 0;
  }
  const from = committed ?? { x: unit.x, y: unit.y };
  const rest = unit.target
    ? findPath(size(config), blocked, from, unit.target)
    : findPathToNearest(size(config), blocked, from, (c) => isHomeCell(config, c, unit.owner));
  if (rest === null) {
    // Walls never split the board, so this should not happen. Stop rather
    // than walk into a wall.
    unit.target = null;
    unit.path = committed ? [committed] : [];
  } else {
    unit.path = committed ? [committed, ...rest] : rest;
  }
  if (unit.path.length === 0) unit.progressMs = 0;
}

function repathAll(config: GameConfig, state: MatchState): void {
  const blocked = wallKeys(state);
  for (const unit of state.units) repath(config, unit, blocked);
}

/**
 * True if the wall would close a border along a home column. Home columns
 * stay open from end to end, so a squad can always walk along its home.
 * Walls between a home column and the next column are allowed.
 */
export function wallTouchesHome(config: GameConfig, wall: WallPlacement): boolean {
  return wall.orientation === "horizontal" && (wall.x === 0 || wall.x + 1 === config.boardWidth - 1);
}

export function canPlaceWall(
  config: GameConfig,
  state: PublicMatchState,
  player: PlayerIndex,
  wall: WallPlacement,
): CommandResult {
  if (state.phase !== "playing") return { ok: false, reason: "not_playing" };
  if (!wallInBounds(size(config), wall)) return { ok: false, reason: "out_of_bounds" };
  if (state.players[player].wallStock < 1) return { ok: false, reason: "no_stock" };
  if (wallTouchesHome(config, wall)) return { ok: false, reason: "home_zone" };
  if (state.walls.some((w) => wallsClash(w, wall))) return { ok: false, reason: "blocked" };
  const closing = new Set(wallEdges(wall).map(([a, b]) => edgeKey(a, b)));
  const crossing = state.units.some((u) => {
    const stepping = committedStep(u);
    return stepping !== null && closing.has(edgeKey(u, stepping));
  });
  if (crossing) return { ok: false, reason: "unit_crossing" };
  const blocked = wallKeys(state);
  for (const key of closing) blocked.add(key);
  if (!isConnected(size(config), blocked)) return { ok: false, reason: "would_split_board" };
  return { ok: true };
}

/** Checks putting one of your units on `at` before the match starts. */
export function canPlaceUnit(
  config: GameConfig,
  state: MatchState,
  player: PlayerIndex,
  unitId: string,
  at: Cell,
): CommandResult {
  if (state.phase !== "countdown") return { ok: false, reason: "not_placing" };
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return { ok: false, reason: "unknown_unit" };
  if (unit.owner !== player) return { ok: false, reason: "not_your_unit" };
  if (!inBounds(size(config), at)) return { ok: false, reason: "out_of_bounds" };
  if (!isHomeCell(config, at, player)) return { ok: false, reason: "not_your_home" };
  if (state.units.some((u) => u !== unit && u.owner === player && sameCell(u, at))) {
    return { ok: false, reason: "occupied" };
  }
  return { ok: true };
}

/** Notes where a unit should go; see the `move` command. Its path still has to be recomputed. */
function orderMove(config: GameConfig, unit: Unit, to: Cell, now: boolean): void {
  const cell = { x: to.x, y: to.y };
  if (unit.carrying !== null && !now) {
    const home = isHomeCell(config, cell, unit.owner);
    unit.target = home ? cell : null;
    unit.nextTarget = home ? null : cell;
  } else {
    unit.target = cell;
  }
  // Already there, and not on the way out: nothing left to walk to.
  if (unit.target && sameCell(unit.target, unit) && !committedStep(unit)) unit.target = null;
}

export function applyCommand(
  config: GameConfig,
  state: MatchState,
  player: PlayerIndex,
  command: Command,
): CommandResult {
  if (command.type === "placeUnit") {
    const check = canPlaceUnit(config, state, player, command.unitId, command.at);
    if (!check.ok) return check;
    const unit = state.units.find((u) => u.id === command.unitId)!;
    unit.x = command.at.x;
    unit.y = command.at.y;
    return { ok: true };
  }
  if (state.phase !== "playing") return { ok: false, reason: "not_playing" };
  switch (command.type) {
    case "move": {
      const unit = state.units.find((u) => u.id === command.unitId);
      if (!unit) return { ok: false, reason: "unknown_unit" };
      if (unit.owner !== player) return { ok: false, reason: "not_your_unit" };
      if (!inBounds(size(config), command.to)) return { ok: false, reason: "out_of_bounds" };
      orderMove(config, unit, command.to, command.now ?? false);
      repath(config, unit, wallKeys(state));
      return { ok: true };
    }
    case "placeWall": {
      const wall = { x: command.at.x, y: command.at.y, orientation: command.orientation };
      const check = canPlaceWall(config, state, player, wall);
      if (!check.ok) return check;
      state.players[player].wallStock -= 1;
      state.walls.push({
        ...wall,
        owner: player,
        expiresAtMs: config.wall.lifetimeMs === null ? null : state.elapsedMs + config.wall.lifetimeMs,
      });
      repathAll(config, state);
      return { ok: true };
    }
  }
}

/**
 * Called whenever a unit arrives on a cell. A unit that picks up a package
 * turns home. If it was only passing through, the cell it was headed for is
 * where it goes after delivering. A unit that delivers goes on to its next
 * target, if it has one.
 */
function onEnterCell(config: GameConfig, state: MatchState, unit: Unit): void {
  if (unit.carrying === null) {
    const index = state.packages.findIndex((p) => sameCell(p, unit));
    if (index >= 0) {
      unit.carrying = state.packages[index]!.points;
      state.packages.splice(index, 1);
      if (unit.target && !isHomeCell(config, unit.target, unit.owner)) {
        unit.nextTarget = unit.target;
        unit.target = null;
      }
    }
  } else if (isHomeCell(config, unit, unit.owner)) {
    state.players[unit.owner].score += unit.carrying;
    unit.carrying = null;
    if (unit.nextTarget) {
      unit.target = unit.nextTarget;
      unit.nextTarget = null;
    }
  }
}

/**
 * Units in a random order, so that when two units reach the same package in
 * the same step, neither player always wins it.
 */
function shuffledUnits(state: MatchState): Unit[] {
  const order = [...state.units];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random(state) * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

function moveUnits(config: GameConfig, state: MatchState, dtMs: number): void {
  const blocked = wallKeys(state);
  if (!state.units.some((u) => u.path.length > 0)) return;
  for (const unit of shuffledUnits(state)) {
    if (unit.path.length === 0) continue;
    unit.progressMs += dtMs;
    while (unit.path.length > 0 && unit.progressMs >= config.moveMsPerCell) {
      const next = unit.path.shift()!;
      unit.x = next.x;
      unit.y = next.y;
      unit.progressMs -= config.moveMsPerCell;
      if (unit.target && sameCell(unit.target, unit)) unit.target = null;
      onEnterCell(config, state, unit);
      // Plan the next step from the cell we just reached, carrying over leftover time.
      const leftover = unit.progressMs;
      unit.progressMs = 0;
      repath(config, unit, blocked);
      if (unit.path.length > 0) unit.progressMs = leftover;
    }
    if (unit.path.length === 0) unit.progressMs = 0;
  }
}

function regenWalls(config: GameConfig, state: MatchState, dtMs: number): void {
  const multipliers = config.wall.homeRegenMultiplier;
  ([0, 1] as const).forEach((player) => {
    const ps = state.players[player];
    if (ps.wallStock >= config.wall.maxStock) {
      ps.wallRegenProgressMs = 0;
      return;
    }
    const atHome = state.units.filter(
      (u) => u.owner === player && u.progressMs === 0 && isHomeCell(config, u, player),
    ).length;
    const multiplier = multipliers[Math.min(atHome, multipliers.length - 1)] ?? 1;
    ps.wallRegenProgressMs += dtMs * multiplier;
    while (ps.wallRegenProgressMs >= config.wall.regenMs && ps.wallStock < config.wall.maxStock) {
      ps.wallRegenProgressMs -= config.wall.regenMs;
      ps.wallStock += 1;
    }
    if (ps.wallStock >= config.wall.maxStock) ps.wallRegenProgressMs = 0;
  });
}

function expireWalls(config: GameConfig, state: MatchState): void {
  const before = state.walls.length;
  state.walls = state.walls.filter((w) => w.expiresAtMs === null || w.expiresAtMs > state.elapsedMs);
  if (state.walls.length !== before) repathAll(config, state);
}

function spawnPackages(config: GameConfig, state: MatchState): void {
  while (state.elapsedMs >= state.nextPackageSpawnAtMs) {
    state.nextPackageSpawnAtMs += config.package.spawnIntervalMs;
    if (state.packages.length >= config.package.maxOnBoard) continue;
    const candidates: Cell[] = [];
    for (let y = 0; y < config.boardHeight; y++) {
      for (let x = 0; x < config.boardWidth; x++) {
        const cell = { x, y };
        if (!isSpawnCell(config, cell)) continue;
        const taken = state.packages.some((p) => sameCell(p, cell)) || state.units.some((u) => sameCell(u, cell));
        if (!taken) candidates.push(cell);
      }
    }
    if (candidates.length === 0) continue;
    const cell = candidates[Math.floor(random(state) * candidates.length)]!;
    state.packages.push({ ...cell, id: `pkg${state.nextId++}`, points: config.package.points });
  }
}

function stopUnits(state: MatchState): void {
  for (const unit of state.units) {
    unit.target = null;
    unit.nextTarget = null;
    unit.path = [];
    unit.progressMs = 0;
  }
}

function finish(state: MatchState): void {
  state.phase = "finished";
  const [a, b] = state.players;
  state.winner = a.score === b.score ? "draw" : a.score > b.score ? 0 : 1;
  stopUnits(state);
}

/**
 * Ends a match that has not finished yet: `loser` loses whatever the score,
 * for example because they stayed disconnected. Mutates `state`.
 */
export function forfeit(state: MatchState, loser: PlayerIndex): void {
  if (state.phase === "finished") return;
  state.phase = "finished";
  state.countdownRemainingMs = 0;
  state.winner = loser === 0 ? 1 : 0;
  state.forfeitedBy = loser;
  stopUnits(state);
}

/** Advances the simulation by `dtMs` milliseconds. Mutates `state`. */
export function step(config: GameConfig, state: MatchState, dtMs: number): void {
  if (state.phase === "finished" || dtMs <= 0) return;
  if (state.phase === "countdown") {
    state.countdownRemainingMs -= dtMs;
    if (state.countdownRemainingMs > 0) return;
    dtMs = -state.countdownRemainingMs;
    state.countdownRemainingMs = 0;
    state.phase = "playing";
    spawnPackages(config, state);
    if (dtMs <= 0) return;
  }
  const remaining = config.matchDurationMs - state.elapsedMs;
  const dt = Math.min(dtMs, remaining);
  state.elapsedMs += dt;
  moveUnits(config, state, dt);
  regenWalls(config, state, dt);
  expireWalls(config, state);
  spawnPackages(config, state);
  if (state.elapsedMs >= config.matchDurationMs) finish(state);
}
