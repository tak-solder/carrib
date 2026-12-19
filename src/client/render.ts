import type { GameConfig } from "../shared/config";
import { homeColumn } from "../shared/game";
import type { Cell, PlayerIndex, PublicMatchState, Unit, WallPlacement } from "../shared/types";
import { wallSegment } from "../shared/walls";
import { screenSize, toScreenCell, toScreenPoint, unitIndex, unitNumber, wallOpacity } from "./view";

export const CELL_SIZE = 48;
const WALL_WIDTH = 7;
/** Each end of a wall is drawn this many pixels short, so walls end to end show a gap. */
const WALL_END_INSET = 7;

const COLORS = {
  grid: "#d4d4d8",
  floor: "#fafafa",
  home: ["#dbeafe", "#fee2e2"],
  unit: ["#3b82f6", "#ef4444"],
  wall: ["#1e3a8a", "#7f1d1d"],
  package: "#f59e0b",
  selection: "#111827",
  hover: "rgba(17, 24, 39, 0.15)",
  wallPreview: "rgba(17, 24, 39, 0.45)",
  wallPreviewFaint: "rgba(17, 24, 39, 0.18)",
  wallRefused: "rgba(220, 38, 38, 0.5)",
  dragTarget: ["rgba(59, 130, 246, 0.35)", "rgba(239, 68, 68, 0.35)"],
} as const;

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
}

/** Where a unit should be drawn, in cell coordinates, including part-way moves. */
export function unitDrawPosition(config: GameConfig, unit: Unit, sinceSnapshotMs: number): Cell {
  const next = unit.path[0];
  if (!next) return { x: unit.x, y: unit.y };
  const t = Math.min((unit.progressMs + sinceSnapshotMs) / config.moveMsPerCell, 1);
  return { x: unit.x + (next.x - unit.x) * t, y: unit.y + (next.y - unit.y) * t };
}

export function render(ctx: CanvasRenderingContext2D, view: RenderView): void {
  const { config, match, you } = view;
  const { cols, rows } = screenSize(config);
  const w = cols * CELL_SIZE;
  const h = rows * CELL_SIZE;
  /** Pixel center of a board point given in cell units. */
  const at = (point: Cell): Cell => {
    const p = toScreenPoint(config, you, point);
    return { x: p.x * CELL_SIZE, y: p.y * CELL_SIZE };
  };
  const centerOf = (cell: Cell): Cell => at({ x: cell.x + 0.5, y: cell.y + 0.5 });
  /** Fills the screen square of a board cell, inset by `inset` pixels. */
  const fillCell = (cell: Cell, inset = 0) => {
    const s = toScreenCell(config, you, cell);
    ctx.fillRect(s.x * CELL_SIZE + inset, s.y * CELL_SIZE + inset, CELL_SIZE - inset * 2, CELL_SIZE - inset * 2);
  };
  ctx.clearRect(0, 0, w, h);

  // Floor and home zones: yours is the bottom row, the opponent's the top row.
  ctx.fillStyle = COLORS.floor;
  ctx.fillRect(0, 0, w, h);
  for (const player of [0, 1] as const) {
    ctx.fillStyle = COLORS.home[player];
    for (let y = 0; y < config.boardHeight; y++) fillCell({ x: homeColumn(config, player), y });
  }

  // Grid lines.
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= cols; x++) {
    ctx.moveTo(x * CELL_SIZE + 0.5, 0);
    ctx.lineTo(x * CELL_SIZE + 0.5, h);
  }
  for (let y = 0; y <= rows; y++) {
    ctx.moveTo(0, y * CELL_SIZE + 0.5);
    ctx.lineTo(w, y * CELL_SIZE + 0.5);
  }
  ctx.stroke();

  if (!match) return;
  const animate = match.phase === "playing" ? view.sinceSnapshotMs : 0;

  // Before the match, outline the cells you can place your units on.
  if (match.phase === "countdown") {
    ctx.strokeStyle = COLORS.unit[you];
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    for (let y = 0; y < config.boardHeight; y++) {
      const s = toScreenCell(config, you, { x: homeColumn(config, you), y });
      ctx.strokeRect(s.x * CELL_SIZE + 4, s.y * CELL_SIZE + 4, CELL_SIZE - 8, CELL_SIZE - 8);
    }
    ctx.setLineDash([]);
  }

  if (view.hover && !view.wallMode && !view.drag) {
    ctx.fillStyle = COLORS.hover;
    fillCell(view.hover);
  }

  /** Draws a wall as a thick line on the borders it closes, a little short at both ends. */
  const strokeWall = (wall: WallPlacement, color: string, width: number) => {
    const [a, b] = wallSegment(wall).map(at) as [Cell, Cell];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a.x + ux * WALL_END_INSET, a.y + uy * WALL_END_INSET);
    ctx.lineTo(b.x - ux * WALL_END_INSET, b.y - uy * WALL_END_INSET);
    ctx.stroke();
    ctx.lineCap = "butt";
  };

  for (const pkg of match.packages) {
    const c = centerOf(pkg);
    ctx.fillStyle = COLORS.package;
    ctx.fillRect(c.x - 10, c.y - 10, 20, 20);
  }

  // Planned paths for your own units.
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 2;
  for (const unit of match.units) {
    if (unit.owner !== you || unit.path.length === 0) continue;
    const start = centerOf(unitDrawPosition(config, unit, animate));
    ctx.strokeStyle = COLORS.unit[unit.owner];
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    for (const cell of unit.path) {
      const c = centerOf(cell);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Match time now, moving on between snapshots like the units do.
  const nowMs = match.elapsedMs + animate;
  for (const wall of match.walls) {
    ctx.globalAlpha = wallOpacity(wall, nowMs);
    strokeWall(wall, COLORS.wall[wall.owner], WALL_WIDTH);
  }
  ctx.globalAlpha = 1;

  // Where a wall would go. Right-click places one without wall mode, so show
  // it faintly outside wall mode too, but only where it can go and only with
  // the pointer near a border (main.ts leaves wallHover empty otherwise).
  if (view.wallHover && match.phase === "playing") {
    const { wall, ok } = view.wallHover;
    if (view.wallMode) strokeWall(wall, ok ? COLORS.wallPreview : COLORS.wallRefused, WALL_WIDTH);
    else if (ok) strokeWall(wall, COLORS.wallPreviewFaint, WALL_WIDTH);
  }

  // The cell a dragged squad is headed for. The finger covers the cell
  // itself, so a line from the squad to it shows the way too.
  const dragged = view.drag && match.units.find((u) => u.id === view.drag?.unitId);
  if (dragged && view.drag?.target) {
    const target = view.drag.target;
    const s = toScreenCell(config, you, target);
    ctx.fillStyle = COLORS.dragTarget[dragged.owner];
    fillCell(target);
    ctx.strokeStyle = COLORS.unit[dragged.owner];
    ctx.lineWidth = 3;
    ctx.strokeRect(s.x * CELL_SIZE + 1.5, s.y * CELL_SIZE + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
    const from = centerOf(unitDrawPosition(config, dragged, animate));
    const to = centerOf(target);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }

  const radius = CELL_SIZE * 0.32;
  for (const unit of match.units) {
    const c = centerOf(unitDrawPosition(config, unit, animate));
    ctx.fillStyle = COLORS.unit[unit.owner];
    ctx.beginPath();
    ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
    ctx.fill();
    if (unit.id === view.selectedUnitId) {
      ctx.strokeStyle = COLORS.selection;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (unit.owner === you) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 15px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(unitNumber(config, you, unitIndex(unit.id))), c.x, c.y);
    }
    if (unit.carrying !== null) {
      // A small badge on the unit's corner, so the number stays readable.
      const bx = c.x + radius * 0.55;
      const by = c.y - radius * 1.15;
      ctx.fillStyle = COLORS.package;
      ctx.strokeStyle = COLORS.selection;
      ctx.lineWidth = 1.5;
      ctx.fillRect(bx, by, 12, 12);
      ctx.strokeRect(bx, by, 12, 12);
    }
  }
}
