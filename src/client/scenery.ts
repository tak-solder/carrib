import type { GameConfig } from "../shared/config";
import { nextRandom } from "../shared/rng";
import { isSpawnCell } from "../shared/game";
import type { Cell, PlayerIndex } from "../shared/types";
import {
  INK,
  TEAMS,
  drawCoral,
  drawCornerPost,
  drawChest,
  drawHibiscus,
  drawPalm,
  drawParrot,
  drawRock,
  drawSharkFin,
  drawTreasureMark,
  type Ctx,
} from "./art";
import { project, type Camera } from "./projection";
import { fromScreenCell } from "./view";

/**
 * The parts of the picture that never change during a match: the sea, the
 * lagoon the board lies in, the two piers and the islands around it.
 * render.ts draws them once into a layer of their own and copies that.
 */

/** How far the piers' decks reach away from the board, in cells. */
const FAR_PIER = 0.42;
const NEAR_PIER = 0.3;
/** Height of the piers' decks above the water, in cells. */
const FRONT = 0.42;

/** Two shades each, taking turns so cells are easy to count. */
const LAGOON = ["#b4eee7", "#a0e5df"] as const;
const LAGOON_GAP = "#4fb3c0";
const TREASURE_DEEP = ["#2b8fab", "#23839f"] as const;
const TREASURE_GAP = "#0f5a76";

type Point = readonly [x: number, y: number];

/** A path through floor points, `height` cells up. */
export function floorPath(ctx: Ctx, camera: Camera, points: readonly Point[], height = 0): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => {
    const p = project(camera, { x, y }, height);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
}

/** The outline of a floor rectangle, `inset` cells smaller on every side. */
export function floorRect(ctx: Ctx, camera: Camera, at: Cell, w: number, h: number, inset = 0): void {
  const x0 = at.x + inset;
  const y0 = at.y + inset;
  const x1 = at.x + w - inset;
  const y1 = at.y + h - inset;
  floorPath(ctx, camera, [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]);
}

/** Runs `draw` with the origin at a floor point and one unit per cell. */
export function standAt(ctx: Ctx, camera: Camera, at: Cell, draw: (squash: number) => void): void {
  const p = project(camera, at);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(p.scale, p.scale);
  draw(p.squash);
  ctx.restore();
}

/** The edge of the lagoon `grow` cells outside the board, with wobbly rounded sides. */
function shore(camera: Camera, grow: number, wobble: number): Point[] {
  const { cols, rows } = camera;
  const points: Point[] = [];
  const steps = 240;
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    // A squircle stays close to the square board but has no hard corners.
    const k = (Math.abs(c) ** 7 + Math.abs(s) ** 7) ** (-1 / 7);
    const r = grow + wobble * (Math.sin(t * 5 + 1) * 0.5 + Math.sin(t * 11) * 0.35);
    points.push([cols / 2 + c * k * (cols / 2 + r), rows / 2 + s * k * (rows / 2 + r)]);
  }
  return points;
}

function drawSea(ctx: Ctx, camera: Camera, random: () => number): void {
  const { width, height, cell } = camera;
  const sea = ctx.createLinearGradient(0, 0, 0, height);
  sea.addColorStop(0, "#35b9d2");
  sea.addColorStop(0.4, "#1792bf");
  sea.addColorStop(1, "#0a5c96");
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(cell * 0.03, 1);
  for (let i = 0; i < 70; i++) {
    const x = random() * width;
    const y = random() * height;
    const w = cell * (0.1 + random() * 0.16);
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.quadraticCurveTo(x - w / 2, y - w * 0.4, x, y);
    ctx.quadraticCurveTo(x + w / 2, y + w * 0.4, x + w, y);
    ctx.stroke();
  }
  // The board is a lagoon: the water gets lighter toward it.
  for (const [grow, color] of [
    [0.95, "rgba(90, 214, 222, 0.28)"],
    [0.62, "rgba(110, 224, 224, 0.4)"],
    [0.34, "rgba(140, 232, 226, 0.65)"],
  ] as const) {
    floorPath(ctx, camera, shore(camera, grow, 0.12));
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** One cell of water, a little smaller than the cell so the gap draws the grid. */
function drawTile(ctx: Ctx, camera: Camera, at: Cell, color: string, gap: string): void {
  floorRect(ctx, camera, at, 1, 1);
  ctx.fillStyle = gap;
  ctx.fill();
  floorRect(ctx, camera, at, 1, 1, 0.025);
  ctx.fillStyle = color;
  ctx.fill();
}

/** Waves on the water, and now and then a small fish under it. */
function drawWaterBits(ctx: Ctx, random: () => number, squash: number, wave: string): void {
  if (random() < 0.07) {
    const turn = random() < 0.5 ? -1 : 1;
    ctx.fillStyle = "rgba(20, 105, 135, 0.3)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.09, 0.038 * squash, 0, 0, Math.PI * 2);
    ctx.moveTo(-turn * 0.07, 0);
    ctx.lineTo(-turn * 0.14, -0.04);
    ctx.lineTo(-turn * 0.14, 0.04);
    ctx.closePath();
    ctx.fill();
    return;
  }
  const w = 0.09 + random() * 0.07;
  ctx.strokeStyle = wave;
  ctx.lineCap = "round";
  ctx.lineWidth = 0.026;
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.quadraticCurveTo(-w / 2, -0.08 * squash, 0, 0);
  ctx.quadraticCurveTo(w / 2, 0.08 * squash, w, 0);
  ctx.stroke();
}

/** A row of floats on a rope between two floor points. */
function drawFloats(ctx: Ctx, camera: Camera, from: Point, to: Point, count: number, colors: readonly string[]): void {
  const a = project(camera, { x: from[0], y: from[1] });
  const b = project(camera, { x: to[0], y: to[1] });
  ctx.strokeStyle = "rgba(255, 246, 214, 0.95)";
  ctx.lineWidth = camera.cell * 0.03;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const at = { x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t };
    standAt(ctx, camera, at, () => {
      ctx.beginPath();
      ctx.arc(0, -0.02, 0.055, 0, Math.PI * 2);
      ctx.fillStyle = colors[i % colors.length]!;
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.02;
      ctx.stroke();
    });
  }
}

/** The planks of a pier between two rows, with posts to tie ships to. */
function drawPierDeck(ctx: Ctx, camera: Camera, from: number, to: number, paint: string): void {
  const { cols } = camera;
  const planks = cols * 4;
  const reach = 0.16;
  for (let i = 0; i < planks; i++) {
    const w = (cols + reach * 2) / planks;
    floorRect(ctx, camera, { x: -reach + i * w, y: from }, w, to - from);
    ctx.fillStyle = i % 2 === 0 ? "#c98f58" : "#bb8049";
    ctx.fill();
    ctx.strokeStyle = "rgba(60, 34, 16, 0.4)";
    ctx.lineWidth = Math.max(camera.cell * 0.018, 0.75);
    ctx.stroke();
  }
  floorRect(ctx, camera, { x: -reach, y: from }, cols + reach * 2, to - from);
  ctx.strokeStyle = INK;
  ctx.lineWidth = camera.cell * 0.035;
  ctx.stroke();
  for (let x = 1; x < cols; x += 2) {
    standAt(ctx, camera, { x: x + 0.5, y: (from + to) / 2 }, (squash) => {
      ctx.beginPath();
      ctx.moveTo(-0.065, 0);
      ctx.lineTo(-0.065, -0.16);
      ctx.lineTo(0.065, -0.16);
      ctx.lineTo(0.065, 0);
      ctx.ellipse(0, 0, 0.065, 0.05 * squash, 0, 0, Math.PI);
      ctx.closePath();
      ctx.fillStyle = "#7a4824";
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.024;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, -0.16, 0.085, 0.06 * squash, 0, 0, Math.PI * 2);
      ctx.fillStyle = paint;
      ctx.fill();
      ctx.stroke();
    });
  }
}

/** The front of the near pier: a beam and the piles it stands on. */
function drawPierFront(ctx: Ctx, camera: Camera, y: number, paint: string): void {
  const { cols } = camera;
  for (let x = 0; x <= cols; x++) {
    const px = Math.min(Math.max(x, 0.12), cols - 0.12);
    const top = project(camera, { x: px, y });
    const foot = project(camera, { x: px, y }, -FRONT - 0.16);
    const r = top.scale * 0.085;
    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y, r * 1.9, r * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();
    const wood = ctx.createLinearGradient(top.x - r, 0, top.x + r, 0);
    wood.addColorStop(0, "#b98251");
    wood.addColorStop(0.45, "#8d5a32");
    wood.addColorStop(1, "#54301a");
    ctx.fillStyle = wood;
    ctx.fillRect(top.x - r, top.y, r * 2, foot.y - top.y);
  }
  const beam = (from: number, to: number, color: string) => {
    const a = project(camera, { x: -0.16, y }, from);
    const b = project(camera, { x: cols + 0.16, y }, to);
    ctx.fillStyle = color;
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
  };
  beam(0.02, -0.17, "#8a5731");
  beam(0.02, -0.055, paint);
  beam(-0.15, -0.19, "#4d2c18");
}

/** Draws everything that stays the same for a match onto an empty canvas. */
export function drawScenery(ctx: Ctx, camera: Camera, config: GameConfig, you: PlayerIndex): void {
  const { cols, rows, width, height } = camera;
  let seed = 20_261;
  const random = () => {
    const next = nextRandom(seed);
    seed = next.state;
    return next.value;
  };
  ctx.clearRect(0, 0, width, height);
  drawSea(ctx, camera, random);

  // The board: deep water with crosses where the treasure turns up, each
  // team's color in its harbor, and light lagoon water everywhere else.
  const opponent = you === 0 ? 1 : 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cell = fromScreenCell(config, you, { x, y });
      const treasure = cell !== null && isSpawnCell(config, cell);
      const harbor = y === 0 ? TEAMS[opponent].harbor : y === rows - 1 ? TEAMS[you].harbor : null;
      const shades = treasure ? TREASURE_DEEP : (harbor ?? LAGOON);
      drawTile(ctx, camera, { x, y }, shades[(x + y) % 2]!, treasure ? TREASURE_GAP : LAGOON_GAP);
      const wave = treasure ? "rgba(170, 232, 240, 0.4)" : "rgba(255, 255, 255, 0.85)";
      for (let i = 0; i < 2; i++) {
        const at = { x: x + 0.2 + random() * 0.6, y: y + 0.2 + random() * 0.65 };
        standAt(ctx, camera, at, (squash) => drawWaterBits(ctx, random, squash, wave));
      }
      if (treasure) {
        standAt(ctx, camera, { x: x + 0.5, y: y + 0.52 }, (squash) => drawTreasureMark(ctx, squash));
      }
    }
  }
  const sideFloats = ["#ffd23f", "#fffaf0"];
  for (const x of [-0.08, cols + 0.08]) drawFloats(ctx, camera, [x, 0], [x, rows], rows * 2, sideFloats);
  // Each harbor is roped off with floats in its team's color, just inside the row.
  const rope = 0.07;
  drawFloats(ctx, camera, [0, 1 - rope], [cols, 1 - rope], cols * 2, [TEAMS[opponent].main, "#fffaf0"]);
  drawFloats(ctx, camera, [0, rows - 1 + rope], [cols, rows - 1 + rope], cols * 2, [TEAMS[you].main, "#fffaf0"]);

  drawPierDeck(ctx, camera, -FAR_PIER, 0, TEAMS[opponent].main);
  drawPierDeck(ctx, camera, rows, rows + NEAR_PIER, TEAMS[you].main);
  drawPierFront(ctx, camera, rows + NEAR_PIER, TEAMS[you].main);

  // Warm light from the upper left and shade in the lower right corner.
  const light = ctx.createLinearGradient(0, 0, width, height);
  light.addColorStop(0, "rgba(255, 244, 200, 0.3)");
  light.addColorStop(0.45, "rgba(255, 244, 200, 0)");
  light.addColorStop(1, "rgba(16, 40, 90, 0.2)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, height);

  for (const [x, toward] of [
    [-0.1, -1],
    [cols + 0.1, 1],
  ] as const) {
    standAt(ctx, camera, { x, y: -FAR_PIER / 2 }, () => drawCornerPost(ctx, TEAMS[opponent], toward));
    // Phones have no room beside the near corners.
    if (hasRoom(camera))
      standAt(ctx, camera, { x, y: rows + NEAR_PIER / 2 }, () => drawCornerPost(ctx, TEAMS[you], toward));
  }
  if (hasRoom(camera)) {
    standAt(ctx, camera, { x: cols + 0.1, y: rows + NEAR_PIER / 2 }, () => {
      ctx.translate(0, -0.93);
      drawParrot(ctx, 0.5);
    });
  }
  drawSurroundings(ctx, camera);
}

/** Whether there is more than a strip of water beside the board. */
export function hasRoom(camera: Camera): boolean {
  const middle = project(camera, { x: 0, y: camera.rows / 2 });
  return middle.x > middle.scale;
}

/** Trees, rocks and cargo beside the board. None of it stands on a cell. */
function drawSurroundings(ctx: Ctx, camera: Camera): void {
  const { cols } = camera;
  const islet = (x: number, y: number, rx: number) => {
    standAt(ctx, camera, { x, y }, (squash) => {
      for (const [grow, color] of [
        [0.16, "rgba(255, 255, 255, 0.85)"],
        [0.06, "#b98d57"],
        [0, "#f5e3b5"],
      ] as const) {
        ctx.beginPath();
        ctx.ellipse(0, grow > 0 ? 0.05 : 0, rx + grow, (rx * 0.62 + grow) * squash, 0, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    });
  };
  // Coral under the water, before anything that stands above it.
  const coral = (x: number, y: number, size: number, color: string) =>
    standAt(ctx, camera, { x, y }, (squash) => drawCoral(ctx, size, squash, color));
  if (!hasRoom(camera)) {
    coral(1.1, -0.72, 0.42, CORALS[0]);
    coral(cols - 1.6, -0.8, 0.5, CORALS[1]);
    coral(cols / 2 - 0.4, -0.85, 0.36, CORALS[2]);
    standAt(ctx, camera, { x: 2.9, y: -0.68 }, () => drawSharkFin(ctx, 0.5));
    standAt(ctx, camera, { x: cols - 3.1, y: -0.6 }, () => drawRock(ctx, 0.28));
    return;
  }
  coral(-0.95, 6.9, 0.56, CORALS[0]);
  coral(cols + 1, 5, 0.6, CORALS[1]);
  coral(-0.86, 8.6, 0.5, CORALS[2]);
  coral(cols + 0.72, 8.9, 0.4, CORALS[0]);
  coral(2.2, -1.05, 0.62, CORALS[1]);
  coral(cols - 2.4, -1, 0.6, CORALS[2]);
  islet(-1.25, 1.2, 0.72);
  islet(cols + 1.2, 2.7, 0.66);
  standAt(ctx, camera, { x: -0.95, y: 1.5 }, () => drawHibiscus(ctx, 0.13));
  standAt(ctx, camera, { x: -1.6, y: 1.1 }, () => drawPalm(ctx, 1.1, -0.34));
  standAt(ctx, camera, { x: -1.3, y: 1.25 }, () => drawPalm(ctx, 1.55, 0.18));
  standAt(ctx, camera, { x: cols + 1.35, y: 2.6 }, () => drawPalm(ctx, 1.45, 0.12));
  standAt(ctx, camera, { x: cols + 0.86, y: 2.95 }, (squash) => drawChest(ctx, 0.34, squash));
  standAt(ctx, camera, { x: cols + 1.35, y: 3.05 }, () => drawHibiscus(ctx, 0.12));
  standAt(ctx, camera, { x: cols + 1.2, y: 0.35 }, () => drawRock(ctx, 0.42));
  standAt(ctx, camera, { x: -0.95, y: 5.2 }, () => drawSharkFin(ctx, 0.8));
  standAt(ctx, camera, { x: cols + 0.85, y: 7.2 }, () => drawRock(ctx, 0.4));
  standAt(ctx, camera, { x: cols + 0.62, y: 7.5 }, () => drawRock(ctx, 0.24));
}

const CORALS = ["#ff8f9c", "#ffa24d", "#c98be6"] as const;
