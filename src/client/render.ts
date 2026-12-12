import type { GameConfig } from "../shared/config";
import { homeColumn } from "../shared/game";
import type { Cell, PlayerIndex, PublicMatchState, Unit } from "../shared/types";

export const CELL_SIZE = 48;

const COLORS = {
  grid: "#d4d4d8",
  floor: "#fafafa",
  home: ["#dbeafe", "#fee2e2"],
  unit: ["#3b82f6", "#ef4444"],
  wall: ["#1e3a8a", "#7f1d1d"],
  package: "#f59e0b",
  selection: "#111827",
  hover: "rgba(17, 24, 39, 0.15)",
  wallPreview: "rgba(17, 24, 39, 0.35)",
} as const;

export interface RenderView {
  config: GameConfig;
  match: PublicMatchState;
  you: PlayerIndex;
  selectedUnitId: string | null;
  hover: Cell | null;
  wallMode: boolean;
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

function center(c: Cell): Cell {
  return { x: (c.x + 0.5) * CELL_SIZE, y: (c.y + 0.5) * CELL_SIZE };
}

export function render(ctx: CanvasRenderingContext2D, view: RenderView): void {
  const { config, match } = view;
  const w = config.boardWidth * CELL_SIZE;
  const h = config.boardHeight * CELL_SIZE;
  const animate = match.phase === "playing" ? view.sinceSnapshotMs : 0;
  ctx.clearRect(0, 0, w, h);

  // Floor and home zones.
  ctx.fillStyle = COLORS.floor;
  ctx.fillRect(0, 0, w, h);
  for (const player of [0, 1] as const) {
    ctx.fillStyle = COLORS.home[player];
    ctx.fillRect(homeColumn(config, player) * CELL_SIZE, 0, CELL_SIZE, h);
  }

  // Grid lines.
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= config.boardWidth; x++) {
    ctx.moveTo(x * CELL_SIZE + 0.5, 0);
    ctx.lineTo(x * CELL_SIZE + 0.5, h);
  }
  for (let y = 0; y <= config.boardHeight; y++) {
    ctx.moveTo(0, y * CELL_SIZE + 0.5);
    ctx.lineTo(w, y * CELL_SIZE + 0.5);
  }
  ctx.stroke();

  if (view.hover) {
    ctx.fillStyle = view.wallMode ? COLORS.wallPreview : COLORS.hover;
    ctx.fillRect(view.hover.x * CELL_SIZE, view.hover.y * CELL_SIZE, CELL_SIZE, CELL_SIZE);
  }

  for (const wall of match.walls) {
    ctx.fillStyle = COLORS.wall[wall.owner];
    ctx.fillRect(wall.x * CELL_SIZE + 2, wall.y * CELL_SIZE + 2, CELL_SIZE - 3, CELL_SIZE - 3);
  }

  for (const pkg of match.packages) {
    const c = center(pkg);
    ctx.fillStyle = COLORS.package;
    ctx.fillRect(c.x - 10, c.y - 10, 20, 20);
  }

  // Planned paths for your own units.
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 2;
  for (const unit of match.units) {
    if (unit.owner !== view.you || unit.path.length === 0) continue;
    const start = center(unitDrawPosition(config, unit, animate));
    ctx.strokeStyle = COLORS.unit[unit.owner];
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    for (const cell of unit.path) {
      const c = center(cell);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  for (const unit of match.units) {
    const c = center(unitDrawPosition(config, unit, animate));
    ctx.fillStyle = COLORS.unit[unit.owner];
    ctx.beginPath();
    ctx.arc(c.x, c.y, CELL_SIZE * 0.32, 0, Math.PI * 2);
    ctx.fill();
    if (unit.id === view.selectedUnitId) {
      ctx.strokeStyle = COLORS.selection;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (unit.carrying !== null) {
      ctx.fillStyle = COLORS.package;
      ctx.fillRect(c.x - 7, c.y - 7, 14, 14);
    }
    if (unit.owner === view.you) {
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(Number(unit.id.split("-u")[1]) + 1), c.x, c.y - (unit.carrying !== null ? 13 : 0));
    }
  }
}
