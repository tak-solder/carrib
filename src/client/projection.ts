import type { Cell } from "../shared/types";

/**
 * The camera that looks at the board from above and a little behind your own
 * home, so the far rows are smaller than the near ones.
 *
 * It takes screen points in cell units (see view.ts: `x` runs right over the
 * columns, `y` runs down over the rows, your home is the last row) to pixels
 * of the canvas, and back. Everything on the board is drawn through `project`
 * and every click and touch is read through `unproject`, its exact inverse, so
 * the cell or border you see under the pointer is the one you hit.
 *
 * Heights are in cell units too. Upright things stay upright on screen, as in
 * a photo taken with a shift lens, and straight lines stay straight.
 */

/** How the camera frames the board. Margins are in cells of the nearest row. */
export interface Framing {
  /** Canvas width in pixels at full size. */
  width: number;
  /** Space left and right of the nearest row. */
  side: number;
  /** Space above the farthest row, for the opponent's pier and the masts in front of it. */
  top: number;
  /** Space below the nearest row, for your pier. */
  bottom: number;
  /** Width of a cell at the far edge of the board, as a share of one at the near edge. */
  farScale: number;
  /** Height on screen of a cell at the near edge, as a share of its width. */
  pitch: number;
}

/** Computers and tablets: enough room to lean the camera well back. */
export const WIDE: Framing = { width: 720, side: 0.8, top: 1.2, bottom: 1, farScale: 0.82, pitch: 0.95 };

/**
 * Phones: the board takes nearly the full width and the camera stays closer to
 * straight above, so the far cells are still big enough for a finger.
 */
export const COMPACT: Framing = { width: 390, side: 0.2, top: 1.15, bottom: 0.95, farScale: 0.9, pitch: 1.05 };

export interface Camera {
  /** Canvas size in pixels at full size. */
  width: number;
  height: number;
  cols: number;
  rows: number;
  /** Width in pixels of a cell at the near edge. */
  cell: number;
  /** Where the floor would vanish, in pixels from the top (above the canvas). */
  horizon: number;
  /** Height of the camera above the floor, in cells. */
  eye: number;
  /** How fast things shrink per row away from the near edge. */
  falloff: number;
}

export interface Projected extends Cell {
  /** Pixels per cell at this depth, sideways and upward. */
  scale: number;
  /** Height on screen of a small square on the floor here, as a share of its width. */
  squash: number;
}

export function createCamera(size: { cols: number; rows: number }, framing: Framing): Camera {
  const { cols, rows } = size;
  const cell = framing.width / (cols + framing.side * 2);
  const falloff = (1 / framing.farScale - 1) / rows;
  const eye = framing.pitch / falloff;
  const top = framing.top * cell;
  const depth = eye * cell * (1 - framing.farScale);
  return {
    width: framing.width,
    height: Math.round(top + depth + framing.bottom * cell),
    cols,
    rows,
    cell,
    horizon: top + depth - eye * cell,
    eye,
    falloff,
  };
}

/** The canvas pixel that shows a point `height` cells above the floor. */
export function project(camera: Camera, point: Cell, height = 0): Projected {
  const shrink = 1 / (1 + camera.falloff * (camera.rows - point.y));
  const scale = camera.cell * shrink;
  return {
    x: camera.width / 2 + (point.x - camera.cols / 2) * scale,
    y: camera.horizon + (camera.eye - height) * scale,
    scale,
    squash: camera.eye * camera.falloff * shrink,
  };
}

/** The point on the floor shown at a canvas pixel. */
export function unproject(camera: Camera, pixel: Cell): Cell {
  // The canvas starts below the horizon, so this only guards against pixels far above it.
  const shrink = Math.max((pixel.y - camera.horizon) / (camera.eye * camera.cell), 1e-3);
  return {
    x: camera.cols / 2 + (pixel.x - camera.width / 2) / (camera.cell * shrink),
    y: camera.rows - (1 / shrink - 1) / camera.falloff,
  };
}
