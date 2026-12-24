import type { GameConfig } from "../shared/config";
import { nextRandom } from "../shared/rng";
import { isSpawnCell } from "../shared/game";
import type { Cell, PlayerIndex } from "../shared/types";
import {
  TEAMS,
  drawCoral,
  drawCornerPost,
  drawCrate,
  drawHibiscus,
  drawPalm,
  drawParrot,
  drawRock,
  drawSloop,
  type Ctx,
} from "./art";
import { project, type Camera } from "./projection";
import { fromScreenCell } from "./view";

/**
 * The parts of the picture that never change during a match: the sea, the
 * island the board lies on, its tiles, the two piers and the trees around it.
 * render.ts draws them once into a layer of their own and copies that.
 */

/** Thickness of the island's front, in cells. */
const FRONT = 0.42;
/** Sand around the tiles, in cells. */
const BEACH = 0.16;

/** Two shades each, taking turns so cells are easy to count. */
const SAND = ["#fdf1d0", "#f4e2b6"] as const;
const SHALLOWS = ["#84e3dc", "#6fd8d4"] as const;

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

/** An island outline `grow` cells outside the board, with wobbly rounded sides. */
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
  sea.addColorStop(0, "#6fe0dc");
  sea.addColorStop(0.45, "#25bfd0");
  sea.addColorStop(1, "#0d86bd");
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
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
  // Shallow water around the island, brighter toward the shore, then foam.
  for (const [grow, color] of [
    [1.15, "rgba(140, 236, 226, 0.28)"],
    [0.8, "rgba(160, 242, 230, 0.4)"],
    [0.52, "rgba(190, 248, 238, 0.6)"],
    [0.36, "rgba(255, 255, 255, 0.9)"],
  ] as const) {
    floorPath(ctx, camera, shore(camera, grow, 0.1));
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function drawTile(ctx: Ctx, camera: Camera, at: Cell, color: string): void {
  floorRect(ctx, camera, at, 1, 1, 0.022);
  ctx.fillStyle = color;
  ctx.fill();
  // Light comes from the upper left: a bright and a dark edge make it a slab.
  const edge = (from: Point, via: Point, to: Point, style: string) => {
    const [a, b, c] = [from, via, to].map(([x, y]) => project(camera, { x: at.x + x, y: at.y + y }));
    ctx.beginPath();
    ctx.moveTo(a!.x, a!.y);
    ctx.lineTo(b!.x, b!.y);
    ctx.lineTo(c!.x, c!.y);
    ctx.strokeStyle = style;
    ctx.lineWidth = Math.max(a!.scale * 0.035, 1);
    ctx.stroke();
  };
  ctx.lineJoin = "miter";
  edge([0.05, 0.95], [0.05, 0.05], [0.95, 0.05], "rgba(255, 255, 255, 0.6)");
  edge([0.95, 0.05], [0.95, 0.95], [0.05, 0.95], "rgba(120, 80, 20, 0.16)");
}

/** Small things the sea left on the beach. Pale, so nothing here looks like cargo or a squad. */
function drawBeachBits(ctx: Ctx, random: () => number, squash: number): void {
  const kind = random();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (kind < 0.3) {
    // Ripples blown into the sand.
    ctx.strokeStyle = "rgba(190, 148, 84, 0.42)";
    ctx.lineWidth = 0.022;
    for (const y of [0, 0.07 * squash]) {
      ctx.beginPath();
      ctx.moveTo(-0.14 + y, y);
      ctx.quadraticCurveTo(-0.07 + y, y - 0.05 * squash, y, y);
      ctx.quadraticCurveTo(0.07 + y, y + 0.05 * squash, 0.14 + y, y);
      ctx.stroke();
    }
  } else if (kind < 0.325) {
    // Starfish.
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const t = (i / 10) * Math.PI * 2 - 1.2;
      const r = i % 2 === 0 ? 0.095 : 0.04;
      ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r * squash);
    }
    ctx.closePath();
    ctx.fillStyle = "#f7b3a0";
    ctx.fill();
    ctx.strokeStyle = "#c98370";
    ctx.lineWidth = 0.018;
    ctx.stroke();
  } else if (kind < 0.38) {
    // Scallop shell.
    ctx.beginPath();
    ctx.moveTo(0, 0.05);
    ctx.quadraticCurveTo(-0.1, 0, -0.07, -0.05);
    ctx.quadraticCurveTo(0, -0.1, 0.07, -0.05);
    ctx.quadraticCurveTo(0.1, 0, 0, 0.05);
    ctx.fillStyle = "#fffaf0";
    ctx.fill();
    ctx.strokeStyle = "#c2a078";
    ctx.lineWidth = 0.016;
    ctx.stroke();
    ctx.beginPath();
    for (const x of [-0.035, 0, 0.035]) {
      ctx.moveTo(0, 0.04);
      ctx.lineTo(x, -0.06);
    }
    ctx.stroke();
  } else if (kind < 0.44) {
    // Beach grass.
    ctx.strokeStyle = "#7fae5e";
    ctx.lineWidth = 0.026;
    for (const [dx, h] of [
      [-0.09, 0.08],
      [-0.03, 0.14],
      [0.04, 0.13],
      [0.1, 0.07],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(dx * 0.3, 0);
      ctx.quadraticCurveTo(dx * 0.5, -h, dx, -h);
      ctx.stroke();
    }
  } else if (kind < 0.55) {
    ctx.fillStyle = "#d9ba86";
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.035, 0.026 * squash, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Light playing on the shallow water. */
function drawWaterBits(ctx: Ctx, random: () => number, squash: number): void {
  const w = 0.1 + random() * 0.08;
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.45 + random() * 0.35})`;
  ctx.lineCap = "round";
  ctx.lineWidth = 0.026;
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.quadraticCurveTo(-w / 2, -0.07 * squash, 0, 0);
  ctx.quadraticCurveTo(w / 2, 0.07 * squash, w, 0);
  ctx.stroke();
}

/** The shadow of a palm leaf that hangs over the edge of the board, as one path so nothing gets darker twice. */
function traceLeafShadow(ctx: Ctx, camera: Camera, root: Cell, angle: number, length: number): void {
  const bend = 0.5;
  /** A point on the leaf's curved middle, and the direction it runs there. */
  const rib = (t: number) => {
    const a = angle + bend * t;
    return { x: root.x + Math.cos(a) * length * t, y: root.y + Math.sin(a) * length * t, a: angle + bend * t * 2 };
  };
  const leaflet = (x: number, y: number, a: number, long: number, wide: number) => {
    const point = (along: number, aside: number): Cell =>
      project(camera, {
        x: x + Math.cos(a) * along - Math.sin(a) * aside,
        y: y + Math.sin(a) * along + Math.cos(a) * aside,
      });
    const [from, left, tip, right] = [
      point(0, 0),
      point(long * 0.45, -wide),
      point(long, 0),
      point(long * 0.45, wide),
    ] as const;
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(left.x, left.y, tip.x, tip.y);
    ctx.quadraticCurveTo(right.x, right.y, from.x, from.y);
  };
  const pairs = 13;
  for (let i = 0; i < pairs; i++) {
    const t = (i + 0.5) / pairs;
    const { x, y, a } = rib(t);
    const long = length * (0.16 + 0.2 * Math.sin(Math.PI * (0.15 + t * 0.8)));
    for (const side of [-1, 1]) leaflet(x, y, a + side * (1.05 - t * 0.5), long, 0.075);
    leaflet(x, y, a, length / pairs + 0.05, 0.04);
  }
}

/** One cell of a home row: painted planks running away from you. */
function drawDeck(ctx: Ctx, camera: Camera, at: Cell, colors: readonly [string, string]): void {
  const planks = 4;
  for (let i = 0; i < planks; i++) {
    floorRect(ctx, camera, { x: at.x + i / planks, y: at.y }, 1 / planks, 1);
    ctx.fillStyle = colors[(i + at.x * planks) % 2]!;
    ctx.fill();
    ctx.strokeStyle = "rgba(60, 40, 40, 0.28)";
    ctx.lineWidth = Math.max(camera.cell * 0.018, 0.75);
    ctx.stroke();
  }
  for (const y of [0.1, 0.9]) {
    for (let i = 0; i < planks; i++) {
      const p = project(camera, { x: at.x + (i + 0.5) / planks, y: at.y + y });
      ctx.fillStyle = "rgba(60, 40, 40, 0.42)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.scale * 0.02, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // The border between two cells is stronger than the one between two planks.
  floorRect(ctx, camera, at, 1, 1);
  ctx.strokeStyle = "rgba(60, 40, 40, 0.5)";
  ctx.lineWidth = Math.max(camera.cell * 0.03, 1);
  ctx.stroke();
}

/** The front of the near pier: a beam and the piles it stands on. */
function drawPierFront(ctx: Ctx, camera: Camera, paint: string): void {
  const { cols, rows } = camera;
  for (let x = 0; x <= cols; x++) {
    const px = Math.min(Math.max(x, 0.12), cols - 0.12);
    const top = project(camera, { x: px, y: rows });
    const foot = project(camera, { x: px, y: rows }, -FRONT - 0.16);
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
    const a = project(camera, { x: -BEACH, y: rows }, from);
    const b = project(camera, { x: cols + BEACH, y: rows }, to);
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

  // The island is a slab: its front first, then the sand on top.
  const top = shore(camera, BEACH, 0.05);
  floorPath(ctx, camera, top, -FRONT);
  ctx.fillStyle = "#a97c49";
  ctx.fill();
  floorPath(ctx, camera, top, -FRONT * 0.5);
  ctx.fillStyle = "#c99b60";
  ctx.fill();
  floorPath(ctx, camera, top);
  ctx.fillStyle = "#e9cf96";
  ctx.fill();

  // Tiles: shallow water where the cargo washes up, and white sand everywhere else.
  floorRect(ctx, camera, { x: 0, y: 0 }, cols, rows);
  ctx.fillStyle = "#c9a468";
  ctx.fill();
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 0; x < cols; x++) {
      const cell = fromScreenCell(config, you, { x, y });
      const wet = cell !== null && isSpawnCell(config, cell);
      drawTile(ctx, camera, { x, y }, (wet ? SHALLOWS : SAND)[(x + y) % 2]!);
      for (let i = 0; i < 3; i++) {
        const at = { x: x + 0.2 + random() * 0.6, y: y + 0.24 + random() * 0.6 };
        standAt(ctx, camera, at, (squash) => (wet ? drawWaterBits : drawBeachBits)(ctx, random, squash));
      }
    }
  }

  drawTideLines(ctx, camera, config, you);
  ctx.save();
  floorRect(ctx, camera, { x: 0, y: 0 }, cols, rows);
  ctx.clip();
  ctx.beginPath();
  for (const [x, y, angle, length] of [
    [-0.1, 1.2, 0.35, 2.3],
    [-0.1, 1.3, 1.05, 2],
    [cols + 0.1, rows - 3.4, 2.75, 2.4],
    [cols + 0.1, rows - 3.2, 3.5, 1.9],
  ] as const) {
    traceLeafShadow(ctx, camera, { x, y }, angle, length);
  }
  ctx.fillStyle = "rgba(80, 66, 96, 0.13)";
  ctx.fill("nonzero");
  ctx.restore();

  // The two piers: yours at the bottom, the opponent's at the top.
  const opponent = you === 0 ? 1 : 0;
  for (let x = 0; x < cols; x++) {
    drawDeck(ctx, camera, { x, y: 0 }, TEAMS[opponent].deck);
    drawDeck(ctx, camera, { x, y: rows - 1 }, TEAMS[you].deck);
  }
  const line = (y: number, color: string) => {
    const a = project(camera, { x: 0, y });
    const b = project(camera, { x: cols, y });
    ctx.strokeStyle = color;
    ctx.lineWidth = a.scale * 0.07;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };
  line(0.02, TEAMS[opponent].main);
  drawPierFront(ctx, camera, TEAMS[you].main);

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
    standAt(ctx, camera, { x, y: 0 }, () => drawCornerPost(ctx, TEAMS[opponent], toward));
    // Phones have no room beside the near corners.
    if (hasRoom(camera)) standAt(ctx, camera, { x, y: rows }, () => drawCornerPost(ctx, TEAMS[you], toward));
  }
  if (hasRoom(camera)) {
    standAt(ctx, camera, { x: cols + 0.1, y: rows }, () => {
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

/** Foam along both sides of the shallows, just inside the row so its borders stay sharp. */
function drawTideLines(ctx: Ctx, camera: Camera, config: GameConfig, you: PlayerIndex): void {
  const { cols, rows } = camera;
  const wet = (y: number) => {
    const cell = fromScreenCell(config, you, { x: Math.floor(cols / 2), y });
    return cell !== null && isSpawnCell(config, cell);
  };
  const foam = (y: number, wobble: number) => {
    ctx.beginPath();
    for (let i = 0; i <= cols * 8; i++) {
      const x = 0.03 + (i / (cols * 8)) * (cols - 0.06);
      const p = project(camera, { x, y: y + Math.sin(x * 2.4 + wobble) * 0.028 + Math.sin(x * 5.3) * 0.016 });
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = camera.cell * 0.05;
    ctx.lineJoin = "round";
    ctx.stroke();
  };
  for (let y = 0; y < rows; y++) {
    if (!wet(y)) continue;
    if (!wet(y - 1)) foam(y + 0.11, 0);
    if (!wet(y + 1)) foam(y + 0.89, 2);
  }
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
    standAt(ctx, camera, { x: 2.9, y: -0.46 }, () => drawSloop(ctx, 0.42));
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
  standAt(ctx, camera, { x: cols + 0.86, y: 2.95 }, (squash) => drawCrate(ctx, 0.3, squash));
  standAt(ctx, camera, { x: cols + 1.35, y: 3.05 }, () => drawHibiscus(ctx, 0.12));
  standAt(ctx, camera, { x: cols + 1.2, y: 0.35 }, () => drawRock(ctx, 0.42));
  standAt(ctx, camera, { x: -1.02, y: 5.2 }, () => drawSloop(ctx, 0.86));
  standAt(ctx, camera, { x: cols + 0.85, y: 7.2 }, () => drawRock(ctx, 0.4));
  standAt(ctx, camera, { x: cols + 0.62, y: 7.5 }, () => drawRock(ctx, 0.24));
}

const CORALS = ["#ff8f9c", "#ffa24d", "#c98be6"] as const;
