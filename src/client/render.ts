import type { GameConfig } from "../shared/config";
import { homeColumn, isHomeCell } from "../shared/game";
import type { Cell, PlayerIndex, PublicMatchState, Unit, Wall, WallPlacement } from "../shared/types";
import { wallSegment } from "../shared/walls";
import {
  GOLD,
  INK,
  BARREL_HEIGHT,
  BARREL_RADIUS,
  TEAMS,
  WALL_PAINTS,
  drawChest,
  drawNextFlag,
  drawRefusedSign,
  drawSquad,
  drawBarrel,
  ellipse,
  type Ctx,
  type Facing,
} from "./art";
import { EFFECT_MS, type RunningEffect } from "./effects";
import { project, type Camera } from "./projection";
import { drawScenery, floorPath, floorRect, hasRoom, standAt } from "./scenery";
import { routeAfterDelivery, toScreenCell, toScreenPoint, unitIndex, unitNumber, wallOpacity } from "./view";

/** Each end of a wall is drawn this many cells short, so walls end to end show a gap. */
const WALL_END_INSET = 0.18;
/** Distance between the barrels of a wall, in cells. */
const BARREL_SPACING = 0.27;
/** A new wall drops into place for this long. */
const WALL_DROP_MS = 180;
/** How far in front of a cell's center a chest stands, so its picture sits in the middle of the cell. */
const CHEST_FORWARD = 0.17;
/** Where the first ship's flag stands in the cell it goes to next, from the cell's center, and how far apart flags are. */
const FLAG_LEFT = -0.4;
const FLAG_FORWARD = -0.1;
const FLAG_STEP = 0.45;

export interface RenderView {
  config: GameConfig;
  /** `null` while waiting for the opponent: only the empty board is drawn. */
  match: PublicMatchState | null;
  you: PlayerIndex;
  selectedUnitId: string | null;
  /** The cell under the pointer, highlighted outside wall mode. */
  hover: Cell | null;
  /** The wall the pointer would place, and whether the game would take it. */
  wallHover: { wall: WallPlacement; ok: boolean } | null;
  wallMode: boolean;
  /**
   * A squad being dragged with a finger and the board cell under the finger,
   * which is where it goes when the finger lifts. `target` is `null` with the
   * finger off the board, where letting go does nothing.
   */
  drag: { unitId: string; target: Cell | null } | null;
  /** Milliseconds since this snapshot arrived, used to animate movement. */
  sinceSnapshotMs: number;
  /** Pickups and deliveries to show, and the current time on their clock. */
  effects: readonly RunningEffect[];
  nowMs: number;
  /** The player asked their system for less motion: leave out idle movement. */
  calm: boolean;
}

/** Where a unit should be drawn, in cell coordinates, including part-way moves. */
export function unitDrawPosition(config: GameConfig, unit: Unit, sinceSnapshotMs: number): Cell {
  const next = unit.path[0];
  if (!next) return { x: unit.x, y: unit.y };
  const t = Math.min((unit.progressMs + sinceSnapshotMs) / config.moveMsPerCell, 1);
  return { x: unit.x + (next.x - unit.x) * t, y: unit.y + (next.y - unit.y) * t };
}

/** Which way a unit's next step goes on screen, or `null` for a unit without one. */
export function unitFacing(config: GameConfig, you: PlayerIndex, unit: Unit): Facing | null {
  const next = unit.path[0];
  if (!next) return null;
  const from = toScreenPoint(config, you, unit);
  const to = toScreenPoint(config, you, next);
  if (to.x !== from.x) return to.x > from.x ? "right" : "left";
  return to.y < from.y ? "back" : "front";
}

/** A wall's ends on screen, in cell units: the farther or left one first. */
export function wallOnScreen(config: GameConfig, you: PlayerIndex, wall: WallPlacement): [Cell, Cell] {
  const [a, b] = wallSegment(wall).map((p) => toScreenPoint(config, you, p)) as [Cell, Cell];
  return a.y < b.y || (a.y === b.y && a.x < b.x) ? [a, b] : [b, a];
}

interface Layer {
  canvas: HTMLCanvasElement;
  ctx: Ctx;
}

function createLayer(width: number, height: number): Layer {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  return { canvas, ctx: canvas.getContext("2d")! };
}

/** A finished picture of a wall and where its top left corner goes, in canvas pixels. */
interface WallPicture {
  layer: Layer;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Draws the board as seen through one camera, for one player. The scenery and
 * the walls stand still, so they are drawn once and copied every frame; the
 * squads, the cargo and the markers are drawn anew.
 */
export class BoardRenderer {
  readonly #camera: Camera;
  readonly #config: GameConfig;
  readonly #you: PlayerIndex;
  /** Canvas pixels per camera pixel. */
  readonly #density: number;
  readonly #scenery: Layer;
  readonly #walls = new Map<string, WallPicture>();
  /** Which way each ship last sailed, which is how it lies when it stops. */
  readonly #facing = new Map<string, Facing>();

  constructor(camera: Camera, config: GameConfig, you: PlayerIndex, density: number) {
    this.#camera = camera;
    this.#config = config;
    this.#you = you;
    this.#density = density;
    this.#scenery = createLayer(camera.width * density, camera.height * density);
    this.#scenery.ctx.scale(density, density);
    drawScenery(this.#scenery.ctx, camera, config, you);
  }

  draw(ctx: Ctx, view: RenderView): void {
    const { match } = view;
    const camera = this.#camera;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(this.#scenery.canvas, 0, 0);
    ctx.setTransform(this.#density, 0, 0, this.#density, 0, 0);
    const seconds = view.calm ? 0 : view.nowMs / 1000;
    if (!view.calm) this.#drawGlints(ctx, seconds);
    if (!match) return;

    const config = this.#config;
    const you = this.#you;
    const animate = match.phase === "playing" ? view.sinceSnapshotMs : 0;
    /** Match time now, moving on between snapshots like the units do. */
    const matchMs = match.elapsedMs + animate;
    const unitAt = (unit: Unit): Cell => {
      const p = unitDrawPosition(config, unit, animate);
      return toScreenPoint(config, you, { x: p.x + 0.5, y: p.y + 0.5 });
    };

    this.#drawFloorMarks(ctx, view, match, unitAt, seconds);

    // Everything that stands on the floor, far to near, so near things cover far ones.
    const standing: { y: number; draw: () => void }[] = [];
    for (const pkg of match.packages) {
      const at = toScreenPoint(config, you, { x: pkg.x + 0.5, y: pkg.y + 0.5 });
      standing.push({ y: at.y + CHEST_FORWARD, draw: () => this.#drawPackage(ctx, at, seconds) });
    }
    const built = new Set<string>();
    for (const wall of match.walls) {
      const [a, b] = wallOnScreen(config, you, wall);
      const kind = wall.owner === 0 ? "p0" : "p1";
      built.add(wallKey(wall, kind));
      standing.push({ y: (a.y + b.y) / 2, draw: () => this.#drawBuiltWall(ctx, wall, kind, matchMs, view.calm) });
    }
    if (view.wallHover && match.phase === "playing") {
      const { wall, ok } = view.wallHover;
      // Right-click places a wall without wall mode, so show it outside wall
      // mode too, fainter, but only where it can go and only with the pointer
      // near a border (main.ts leaves wallHover empty otherwise).
      if (view.wallMode || ok) {
        const [a, b] = wallOnScreen(config, you, wall);
        const opacity = view.wallMode ? 0.8 : 0.5;
        const kind = ok ? "plan" : "refused";
        built.add(wallKey(wall, kind));
        standing.push({ y: (a.y + b.y) / 2, draw: () => this.#copyWall(ctx, wall, kind, opacity, 0) });
      }
    }
    for (const unit of match.units) {
      const at = unitAt(unit);
      const moving = match.phase === "playing" && unit.path.length > 0;
      const facing =
        (moving ? unitFacing(config, you, unit) : null) ??
        this.#facing.get(unit.id) ??
        (unit.owner === you ? "right" : "left");
      this.#facing.set(unit.id, facing);
      standing.push({
        // On a shared cell your own ship goes on top, so its number stays in view.
        y: at.y + (unit.owner === you ? 0.31 : 0.3),
        draw: () =>
          standAt(ctx, camera, at, (squash) =>
            drawSquad(
              ctx,
              {
                team: TEAMS[unit.owner],
                facing,
                moving,
                carrying: unit.carrying !== null,
                label: unit.owner === you ? String(unitNumber(config, you, unitIndex(unit.id))) : null,
                selected: unit.id === view.selectedUnitId,
                time: seconds + (unit.owner * 3 + unitIndex(unit.id)) * 0.7,
              },
              squash,
            ),
          ),
      });
    }
    standing.sort((p, q) => p.y - q.y);
    for (const thing of standing) thing.draw();
    // Forget pictures of walls that are gone.
    for (const key of this.#walls.keys()) if (!built.has(key)) this.#walls.delete(key);

    if (view.wallMode && view.wallHover?.ok === false && match.phase === "playing") {
      const [a, b] = wallOnScreen(config, you, view.wallHover.wall);
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      standAt(ctx, camera, middle, () => {
        ctx.translate(0, -BARREL_HEIGHT * 0.6);
        drawRefusedSign(ctx);
      });
    }
    // Flags go over everything, so the chest a ship is to fetch next does not hide its flag.
    for (const unit of match.units) {
      if (!unit.nextTarget) continue;
      const at = toScreenPoint(config, you, { x: unit.nextTarget.x + 0.5, y: unit.nextTarget.y + 0.5 });
      // Ships headed for one cell show their flags side by side.
      const number = unitNumber(config, you, unitIndex(unit.id));
      standAt(ctx, camera, { x: at.x + FLAG_LEFT + (number - 1) * FLAG_STEP, y: at.y + FLAG_FORWARD }, () =>
        drawNextFlag(ctx, TEAMS[unit.owner], String(number), seconds),
      );
    }
    for (const effect of view.effects) this.#drawEffect(ctx, effect, view.nowMs, view.calm);
  }

  /** Sunlight moving on the open water around the board. */
  #drawGlints(ctx: Ctx, seconds: number): void {
    const { width, height, cell } = this.#camera;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(cell * 0.035, 1);
    // Phones have no water beside the board, only above it.
    const beside = hasRoom(this.#camera);
    for (let i = 0; i < 12; i++) {
      const glow = Math.sin(seconds * 1.3 + i * 2.1);
      if (glow <= 0) continue;
      // Two thirds along the far water, the rest down both sides.
      const far = i % 3 !== 0;
      if (!far && !beside) continue;
      const x = far ? width * (0.14 + ((i * 0.618) % 1) * 0.72) : i % 2 === 0 ? cell * 0.35 : width - cell * 0.35;
      const y = far ? cell * (0.12 + (i % 4) * 0.09) : height * (0.35 + i * 0.05);
      const reach = cell * 0.08 * glow;
      ctx.globalAlpha = glow * 0.8;
      ctx.beginPath();
      ctx.moveTo(x - reach, y);
      ctx.lineTo(x + reach, y);
      ctx.moveTo(x, y - reach * 0.6);
      ctx.lineTo(x, y + reach * 0.6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /** Highlights, paths and targets: everything painted on the floor. */
  #drawFloorMarks(
    ctx: Ctx,
    view: RenderView,
    match: PublicMatchState,
    unitAt: (unit: Unit) => Cell,
    seconds: number,
  ): void {
    const camera = this.#camera;
    const config = this.#config;
    const you = this.#you;
    const px = camera.cell / 48;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const cellRect = (cell: Cell, inset: number) =>
      floorRect(ctx, camera, toScreenCell(config, you, cell), 1, 1, inset);
    const centerOf = (cell: Cell) => toScreenPoint(config, you, { x: cell.x + 0.5, y: cell.y + 0.5 });
    const trail = (points: readonly Cell[]) => {
      ctx.beginPath();
      points.forEach((point, i) => {
        const p = project(camera, point);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
    };

    // Before the match, outline the cells you can place your units on.
    if (match.phase === "countdown") {
      ctx.setLineDash([6 * px, 6 * px]);
      ctx.lineDashOffset = -seconds * 14 * px;
      for (let y = 0; y < config.boardHeight; y++) {
        cellRect({ x: homeColumn(config, you), y }, 0.09);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3 * px;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }

    if (view.hover && !view.wallMode && !view.drag) {
      cellRect(view.hover, 0.04);
      ctx.fillStyle = "rgba(43, 60, 80, 0.16)";
      ctx.fill();
      ctx.strokeStyle = "rgba(34, 49, 63, 0.7)";
      ctx.lineWidth = 2 * px;
      ctx.stroke();
    }

    // Where your own units go after a delivery: a lighter line than the one they
    // are on now, from the cell they deliver at, and an outline around the cell.
    const nextLeg = (unit: Unit, to: Cell) => {
      const route = routeAfterDelivery(config, match, unit, to);
      if (!route) return;
      trail(route.map(centerOf));
      ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
      ctx.lineWidth = 5 * px;
      ctx.stroke();
      ctx.setLineDash([1 * px, 8 * px]);
      ctx.strokeStyle = TEAMS[you].main;
      ctx.lineWidth = 4 * px;
      ctx.stroke();
      ctx.setLineDash([]);
    };
    for (const unit of match.units) {
      if (unit.owner !== you || !unit.nextTarget) continue;
      nextLeg(unit, unit.nextTarget);
      cellRect(unit.nextTarget, 0.07);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 5 * px;
      ctx.stroke();
      ctx.setLineDash([6 * px, 5 * px]);
      ctx.strokeStyle = TEAMS[you].main;
      ctx.lineWidth = 3 * px;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Planned paths for your own units, with a mark where each one ends.
    for (const unit of match.units) {
      const last = unit.path.at(-1);
      if (unit.owner !== you || !last) continue;
      trail([unitAt(unit), ...unit.path.map(centerOf)]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 6 * px;
      ctx.stroke();
      ctx.setLineDash([5 * px, 7 * px]);
      ctx.strokeStyle = TEAMS[you].main;
      ctx.lineWidth = 3 * px;
      ctx.stroke();
      ctx.setLineDash([]);
      standAt(ctx, camera, centerOf(last), (squash) => {
        ellipse(ctx, 0, 0, 0.16, 0.16 * squash);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ellipse(ctx, 0, 0, 0.105, 0.105 * squash);
        ctx.fillStyle = TEAMS[you].main;
        ctx.fill();
      });
    }

    // The border a wall would close, so its place on the floor is exact.
    if (view.wallHover && match.phase === "playing" && (view.wallMode || view.wallHover.ok)) {
      trail(wallOnScreen(config, you, view.wallHover.wall));
      // A dark edge, because white alone would get lost on the light water.
      ctx.strokeStyle = view.wallHover.ok ? "rgba(34, 49, 63, 0.75)" : "rgba(120, 10, 8, 0.8)";
      ctx.lineWidth = (view.wallMode ? 13 : 9) * px;
      ctx.stroke();
      ctx.strokeStyle = view.wallHover.ok ? "#ffffff" : "#ff5a4f";
      ctx.lineWidth = (view.wallMode ? 8 : 5) * px;
      ctx.stroke();
    }

    // The cell a dragged squad is headed for. The finger covers the cell
    // itself, so a line from the squad to it shows the way too.
    const dragged = view.drag && match.units.find((u) => u.id === view.drag?.unitId);
    if (dragged && view.drag?.target) {
      const team = TEAMS[dragged.owner];
      cellRect(view.drag.target, 0.03);
      ctx.fillStyle = team.main;
      ctx.globalAlpha = 0.45;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 5 * px;
      ctx.stroke();
      ctx.strokeStyle = team.main;
      ctx.lineWidth = 3 * px;
      ctx.stroke();
      // A squad with a package goes home first, so the line starts there.
      if (dragged.carrying !== null && !isHomeCell(config, view.drag.target, you)) {
        nextLeg(dragged, view.drag.target);
        return;
      }
      trail([unitAt(dragged), centerOf(view.drag.target)]);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 7 * px;
      ctx.stroke();
      ctx.strokeStyle = team.main;
      ctx.lineWidth = 4 * px;
      ctx.stroke();
    }
  }

  /** A treasure chest that has come up from below, bobbing on a patch of foam. */
  #drawPackage(ctx: Ctx, at: Cell, seconds: number): void {
    standAt(ctx, this.#camera, { x: at.x, y: at.y + CHEST_FORWARD }, (squash) => {
      ellipse(ctx, 0.01, 0, 0.42, 0.32 * squash);
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      ctx.fill();
      ellipse(ctx, 0.02, 0.02, 0.34, 0.24 * squash);
      ctx.fillStyle = "#6fd0dc";
      ctx.fill();
      ctx.translate(0, Math.sin(seconds * 2 + at.x * 1.9) * 0.014);
      drawChest(ctx, 0.48, squash);
    });
  }

  #drawBuiltWall(ctx: Ctx, wall: Wall, kind: "p0" | "p1", matchMs: number, calm: boolean): void {
    const { lifetimeMs } = this.#config.wall;
    const age = wall.expiresAtMs === null || lifetimeMs === null ? Infinity : matchMs - (wall.expiresAtMs - lifetimeMs);
    const drop = calm ? 0 : 1 - Math.min(Math.max(age / WALL_DROP_MS, 0), 1);
    this.#copyWall(ctx, wall, kind, wallOpacity(wall, matchMs), drop * drop * 0.6);
  }

  /** Puts a wall on the board, `lift` cells above the floor. */
  #copyWall(ctx: Ctx, wall: WallPlacement, kind: keyof typeof WALL_PAINTS, opacity: number, lift: number): void {
    const key = wallKey(wall, kind);
    let picture = this.#walls.get(key);
    if (!picture) {
      picture = this.#paintWall(wall, kind);
      this.#walls.set(key, picture);
    }
    ctx.globalAlpha = opacity;
    ctx.drawImage(picture.layer.canvas, picture.x, picture.y - lift * this.#camera.cell, picture.width, picture.height);
    ctx.globalAlpha = 1;
  }

  /**
   * Draws a wall as a row of barrels on a rope along the border it closes. It gets a layer
   * of its own because a fading wall must fade as a whole: drawn straight onto
   * the board, each see-through barrel would show the ones behind it.
   */
  #paintWall(wall: WallPlacement, kind: keyof typeof WALL_PAINTS): WallPicture {
    const camera = this.#camera;
    const [from, to] = wallOnScreen(this.#config, this.#you, wall);
    const corner = project(camera, { x: from.x, y: from.y }, BARREL_HEIGHT);
    const end = project(camera, to);
    const pad = camera.cell * 0.3;
    const x = Math.floor(Math.min(corner.x, end.x) - pad);
    const y = Math.floor(corner.y - pad);
    const width = Math.ceil(Math.max(corner.x, end.x) + pad) - x;
    const height = Math.ceil(end.y + pad) - y;
    const layer = createLayer(width * this.#density, height * this.#density);
    const { ctx } = layer;
    ctx.scale(this.#density, this.#density);
    ctx.translate(-x, -y);

    const alongX = from.y === to.y;
    const inset = WALL_END_INSET;
    const [a, b] = alongX
      ? [
          { x: from.x + inset, y: from.y },
          { x: to.x - inset, y: to.y },
        ]
      : [
          { x: from.x, y: from.y + inset },
          { x: to.x, y: to.y - inset },
        ];
    if (kind === "p0" || kind === "p1") {
      const r = BARREL_RADIUS;
      const reach = 0.12;
      floorPath(ctx, camera, [
        [a.x - r, a.y - r * 0.5],
        [b.x + r + (alongX ? reach : 0), a.y - r * 0.5],
        [b.x + r + reach, b.y + r + 0.05],
        [a.x - r + 0.04, b.y + r + 0.05],
      ]);
      ctx.fillStyle = "rgba(12, 60, 90, 0.28)";
      ctx.fill();
    }
    const paint = WALL_PAINTS[kind];
    const [ropeFrom, ropeTo] = [project(camera, a, BARREL_HEIGHT * 0.5), project(camera, b, BARREL_HEIGHT * 0.5)];
    ctx.beginPath();
    ctx.moveTo(ropeFrom.x, ropeFrom.y);
    ctx.lineTo(ropeTo.x, ropeTo.y);
    ctx.strokeStyle = paint.outline;
    ctx.lineWidth = camera.cell * 0.085;
    ctx.stroke();
    ctx.strokeStyle = paint.rope;
    ctx.lineWidth = camera.cell * 0.045;
    ctx.stroke();
    const length = alongX ? b.x - a.x : b.y - a.y;
    const count = Math.round(length / BARREL_SPACING);
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      standAt(ctx, camera, at, (squash) => drawBarrel(ctx, paint, squash));
    }
    return { layer, x, y, width, height };
  }

  /** A burst of sparks for a pickup, and the points rising for a delivery. */
  #drawEffect(ctx: Ctx, effect: RunningEffect, nowMs: number, calm: boolean): void {
    const t = (nowMs - effect.startedAt) / EFFECT_MS;
    if (t < 0 || t >= 1) return;
    const at = toScreenPoint(this.#config, this.#you, { x: effect.at.x + 0.5, y: effect.at.y + 0.5 });
    standAt(ctx, this.#camera, at, (squash) => {
      const out = 1 - (1 - t) ** 3;
      const fade = Math.min((1 - t) * 2, 1);
      if (!calm) {
        const sparks = effect.kind === "delivery" ? 10 : 6;
        for (let i = 0; i < sparks; i++) {
          const angle = (i / sparks) * Math.PI * 2 + 0.4;
          const reach = out * (effect.kind === "delivery" ? 0.75 : 0.5);
          const size = 0.055 * (1 - t);
          ellipse(ctx, Math.cos(angle) * reach, -0.1 + Math.sin(angle) * reach * squash, size, size);
          ctx.globalAlpha = fade;
          ctx.fillStyle = i % 2 === 0 ? GOLD : "#ffffff";
          ctx.fill();
          ctx.strokeStyle = INK;
          ctx.lineWidth = 0.018;
          ctx.stroke();
        }
      }
      if (effect.kind === "delivery") {
        ctx.globalAlpha = fade;
        ctx.font = "900 0.5px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        ctx.lineJoin = "round";
        const y = -0.45 - (calm ? 0 : out * 0.35);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 0.14;
        ctx.strokeText(`+${effect.points}`, 0, y);
        ctx.fillStyle = TEAMS[effect.owner].dark;
        ctx.fillText(`+${effect.points}`, 0, y);
      }
      ctx.globalAlpha = 1;
    });
  }
}

const wallKey = (wall: WallPlacement, kind: string): string => `${kind}:${wall.orientation}:${wall.x},${wall.y}`;
