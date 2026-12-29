import type { Cell } from "../shared/types";

/**
 * Hand-drawn pictures for everything that stands on the board. All of them are
 * plain Canvas 2D paths made for this game; there are no image files.
 *
 * Each `draw…` function draws around the origin with one unit being one cell:
 * the caller moves the origin to the point on the floor and scales by the
 * cell's size there. Up is negative y. `squash` flattens circles on the floor.
 */

export type Ctx = CanvasRenderingContext2D;

export interface TeamColors {
  main: string;
  dark: string;
  /** The water of the home row, two alternating shades. */
  harbor: readonly [string, string];
}

export const TEAMS: readonly [TeamColors, TeamColors] = [
  { main: "#2469dc", dark: "#153f86", harbor: ["#93c0f4", "#82b3ee"] },
  { main: "#e2382f", dark: "#861d1b", harbor: ["#f6b9a9", "#efa997"] },
];

export const INK = "#2b1d16";
export const GOLD = "#ffd23f";

/** Which way a squad faces on screen. */
export type Facing = "front" | "back" | "left" | "right";

const TAU = Math.PI * 2;

export function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function polygon(ctx: Ctx, points: readonly (readonly [number, number])[]): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

/** The point a share `t` of the way from p to q. */
const mix = (p: Cell, q: Cell, t: number): Cell => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });

/** The point `height` cells above a floor corner. */
const up = (p: Cell, height: number) => [p.x, p.y - height] as const;

/**
 * The cargo everybody is after: an open treasure chest full of gold, turned a
 * little so two sides show. `size` is its width.
 */
export function drawChest(ctx: Ctx, size: number, squash: number): void {
  const angle = 0.24;
  const halfWidth = size / 2;
  const halfDepth = size * 0.33;
  // Seen from high above, so the sides look shorter than they are.
  const h = size * 0.42;
  const corner = (x: number, y: number): Cell => ({
    x: x * Math.cos(angle) - y * Math.sin(angle),
    y: (x * Math.sin(angle) + y * Math.cos(angle)) * squash,
  });
  const frontRight = corner(halfWidth, halfDepth);
  const frontLeft = corner(-halfWidth, halfDepth);
  const backLeft = corner(-halfWidth, -halfDepth);
  const backRight = corner(halfWidth, -halfDepth);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // The lid stands open behind the chest: its inside, with a gold rim.
  const lid = () => {
    const [l, r] = [up(backLeft, h), up(backRight, h)];
    const rise = size * 0.44;
    ctx.beginPath();
    ctx.moveTo(l[0], l[1]);
    ctx.lineTo(l[0] - size * 0.02, l[1] - rise * 0.62);
    ctx.bezierCurveTo(l[0], l[1] - rise * 1.12, r[0], r[1] - rise * 1.12, r[0] + size * 0.02, r[1] - rise * 0.62);
    ctx.lineTo(r[0], r[1]);
    ctx.closePath();
  };
  lid();
  ctx.fillStyle = "#6b3216";
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = size * 0.19;
  ctx.stroke();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = size * 0.085;
  ctx.stroke();

  /** A side between floor corners p and q: planks with a gold band at the top and at both ends. */
  const side = (p: Cell, q: Cell, wood: string, gold: string) => {
    const face = (from: number, to: number, low: number, high: number) => {
      const [m, n] = [mix(p, q, from), mix(p, q, to)];
      polygon(ctx, [up(m, low), up(n, low), up(n, high), up(m, high)]);
    };
    face(0, 1, 0, h);
    ctx.fillStyle = wood;
    ctx.fill();
    ctx.fillStyle = gold;
    for (const [from, to, low, high] of [
      [0, 1, h * 0.76, h],
      [0, 0.13, 0, h],
      [0.87, 1, 0, h],
    ] as const) {
      face(from, to, low, high);
      ctx.fill();
    }
    face(0, 1, 0, h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.028;
    ctx.stroke();
  };
  side(frontLeft, frontRight, "#a34e1f", "#ffcf3a");
  side(frontRight, backRight, "#74330f", "#d99a1c");
  // The lock.
  const lock = mix(frontLeft, frontRight, 0.5);
  ellipse(ctx, lock.x, lock.y - h * 0.62, size * 0.09, size * 0.1);
  ctx.fillStyle = "#fff3b0";
  ctx.fill();
  ctx.stroke();

  // Gold heaped over the rim.
  const rim = [frontLeft, frontRight, backRight, backLeft].map((p) => up(p, h));
  polygon(ctx, rim);
  ctx.fillStyle = "#c77d12";
  ctx.fill();
  ctx.lineWidth = 0.022;
  ctx.stroke();
  const coin = size * 0.115;
  for (const [x, y, z] of [
    [-0.3, -0.16, 0.06],
    [0.02, -0.18, 0.1],
    [0.3, -0.14, 0.05],
    [-0.16, -0.02, 0.13],
    [0.16, 0, 0.13],
    [-0.31, 0.14, 0.04],
    [0, 0.15, 0.08],
    [0.29, 0.15, 0.04],
  ] as const) {
    const at = corner(x * size, y * size);
    ellipse(ctx, at.x, at.y - h - z * size, coin, coin * 0.82);
    ctx.fillStyle = (x + y) * 10 > 1 ? "#ffc21f" : "#ffe15c";
    ctx.fill();
    ctx.strokeStyle = "#8a5208";
    ctx.lineWidth = 0.014;
    ctx.stroke();
  }
}

/** A golden treasure-map cross, lying flat on the water where a chest can turn up. */
export function drawTreasureMark(ctx: Ctx, squash: number): void {
  ctx.save();
  ctx.scale(1, squash);
  const stroke = (x0: number, y0: number, x1: number, y1: number) => {
    // Thick in the middle and thin at both ends, like a brush.
    const [nx, ny] = [-(y1 - y0) * 0.17, (x1 - x0) * 0.17];
    const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(mx + nx, my + ny, x1, y1);
    ctx.quadraticCurveTo(mx - nx, my - ny, x0, y0);
    ctx.fill();
  };
  for (const [offset, color] of [
    [0.03, "rgba(6, 52, 74, 0.6)"],
    [0, "#f4d27a"],
  ] as const) {
    ctx.fillStyle = color;
    stroke(-0.2, -0.18 + offset, 0.19, 0.2 + offset);
    stroke(0.19, -0.2 + offset, -0.18, 0.18 + offset);
  }
  ctx.restore();
}

export interface SquadLook {
  team: TeamColors;
  facing: Facing;
  moving: boolean;
  carrying: boolean;
  /** The number on the sail, or `null` for the opponent's squads, which show a skull. */
  label: string | null;
  selected: boolean;
  /** Seconds, for the rocking on the waves. */
  time: number;
}

const HULL = "#a5622f";

/**
 * A white rim around the current path, outside the dark outline of width
 * `outline` that comes later. Without it, blue would sink into the deep water.
 */
function haloStroke(ctx: Ctx, outline: number): void {
  ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
  ctx.lineWidth = outline + 0.055;
  ctx.lineJoin = "round";
  ctx.stroke();
}

/** The square main sail, the same from every side so its number always reads. */
function drawMainSail(ctx: Ctx, team: TeamColors, label: string | null, belly: number): void {
  const sail = () => {
    ctx.beginPath();
    ctx.moveTo(-0.27, -0.6);
    ctx.lineTo(0.27, -0.6);
    ctx.quadraticCurveTo(0.33 + belly, -0.36, 0.28, -0.13);
    ctx.quadraticCurveTo(0, -0.2, -0.28, -0.13);
    ctx.quadraticCurveTo(-0.33 + belly, -0.36, -0.27, -0.6);
    ctx.closePath();
  };
  sail();
  haloStroke(ctx, 0.034);
  ctx.fillStyle = team.main;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "rgba(255, 255, 255, 0.2)";
  ctx.fillRect(-0.4, -0.62, 0.8, 0.09);
  ctx.fillStyle = "rgba(15, 10, 40, 0.2)";
  ctx.fillRect(-0.4, -0.23, 0.8, 0.12);
  ctx.restore();
  sail();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.034;
  ctx.stroke();
  // The yard it hangs from.
  ctx.beginPath();
  ctx.moveTo(-0.31, -0.61);
  ctx.lineTo(0.31, -0.61);
  ctx.lineWidth = 0.075;
  ctx.stroke();
  ctx.strokeStyle = "#d59a5b";
  ctx.lineWidth = 0.035;
  ctx.stroke();

  if (label !== null) {
    ctx.font = "900 0.42px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.strokeStyle = team.dark;
    ctx.lineWidth = 0.075;
    ctx.strokeText(label, 0, -0.215);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, 0, -0.215);
    return;
  }
  // Skull.
  ctx.fillStyle = "#ffffff";
  ellipse(ctx, 0, -0.4, 0.115, 0.105);
  ctx.fill();
  ctx.fillRect(-0.06, -0.33, 0.12, 0.085);
  ctx.fillStyle = team.dark;
  for (const eye of [-0.045, 0.045]) {
    ellipse(ctx, eye, -0.39, 0.03, 0.034);
    ctx.fill();
  }
  ctx.fillRect(-0.027, -0.285, 0.014, 0.045);
  ctx.fillRect(0.013, -0.285, 0.014, 0.045);
}

/** Fills a hull, with a painted band of the team's color along it, and outlines it. */
function paintHull(ctx: Ctx, shape: () => void, team: TeamColors, bandTop: number, bandHeight: number): void {
  shape();
  haloStroke(ctx, 0.036);
  ctx.fillStyle = HULL;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "#6f3c1a";
  ctx.fillRect(-0.6, bandTop + bandHeight, 1.2, 0.5);
  ctx.fillStyle = team.main;
  ctx.fillRect(-0.6, bandTop, 1.2, bandHeight);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-0.6, bandTop - 0.02, 1.2, 0.024);
  ctx.restore();
  shape();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.036;
  ctx.stroke();
}

function drawMast(ctx: Ctx, wave: number): void {
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.07;
  ctx.beginPath();
  ctx.moveTo(0, 0.02);
  ctx.lineTo(0, -0.72);
  ctx.stroke();
  ctx.strokeStyle = "#d59a5b";
  ctx.lineWidth = 0.032;
  ctx.stroke();
  // A small black pennant.
  polygon(ctx, [
    [0.01, -0.78],
    [0.2, -0.72 + Math.sin(wave) * 0.015],
    [0.01, -0.66],
  ]);
  ctx.fillStyle = INK;
  ctx.fill();
}

/** The ship from its side, sailing to the right. */
function drawHullFromSide(ctx: Ctx, team: TeamColors): void {
  // Bowsprit and the jib that hangs from it.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.moveTo(0.36, -0.06);
  ctx.lineTo(0.5, -0.17);
  ctx.stroke();
  polygon(ctx, [
    [0.33, -0.52],
    [0.5, -0.17],
    [0.33, -0.12],
  ]);
  ctx.fillStyle = "#fffaf0";
  ctx.fill();
  ctx.lineWidth = 0.028;
  ctx.stroke();
  const hull = () => {
    ctx.beginPath();
    ctx.moveTo(-0.43, -0.16);
    ctx.lineTo(-0.23, -0.14);
    ctx.lineTo(-0.2, -0.05);
    ctx.quadraticCurveTo(0.08, 0, 0.24, -0.05);
    ctx.quadraticCurveTo(0.36, -0.08, 0.44, -0.14);
    ctx.quadraticCurveTo(0.38, 0.14, 0.24, 0.24);
    ctx.lineTo(-0.28, 0.24);
    ctx.quadraticCurveTo(-0.4, 0.14, -0.43, -0.16);
    ctx.closePath();
  };
  paintHull(ctx, hull, team, 0.02, 0.09);
  ctx.fillStyle = INK;
  for (const x of [-0.2, -0.04, 0.12]) ctx.fillRect(x, 0.04, 0.055, 0.05);
  ctx.fillStyle = GOLD;
  ctx.fillRect(-0.37, -0.1, 0.07, 0.06);
}

/** The ship from its bow (coming toward you) or its stern (sailing away). */
function drawHullFromEnd(ctx: Ctx, team: TeamColors, stern: boolean): void {
  const hull = () => {
    ctx.beginPath();
    if (stern) {
      ctx.moveTo(-0.27, -0.15);
      ctx.lineTo(0.27, -0.15);
      ctx.quadraticCurveTo(0.29, 0.08, 0.16, 0.24);
      ctx.lineTo(-0.16, 0.24);
      ctx.quadraticCurveTo(-0.29, 0.08, -0.27, -0.15);
    } else {
      ctx.moveTo(-0.27, -0.1);
      ctx.quadraticCurveTo(0, -0.2, 0.27, -0.1);
      ctx.quadraticCurveTo(0.26, 0.16, 0, 0.29);
      ctx.quadraticCurveTo(-0.26, 0.16, -0.27, -0.1);
    }
    ctx.closePath();
  };
  paintHull(ctx, hull, team, 0.03, 0.09);
  if (stern) {
    ctx.fillStyle = GOLD;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.02;
    for (const x of [-0.17, -0.045, 0.08]) {
      ctx.fillRect(x, -0.09, 0.09, 0.075);
      ctx.strokeRect(x, -0.09, 0.09, 0.075);
    }
  } else {
    // The stem, and the bowsprit pointing at you.
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    ctx.moveTo(0, -0.12);
    ctx.lineTo(0, 0.27);
    ctx.stroke();
    ellipse(ctx, 0, -0.04, 0.05, 0.05);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.stroke();
  }
}

/** Foam behind a ship under way. */
function drawWake(ctx: Ctx, facing: Facing, squash: number, time: number): void {
  const [dx, dy] = { left: [1, 0], right: [-1, 0], front: [0, -1], back: [0, 1] }[facing] as [number, number];
  ctx.strokeStyle = "#ffffff";
  ctx.lineCap = "round";
  for (let i = 0; i < 3; i++) {
    const t = (time * 1.6 + i / 3) % 1;
    const far = 0.3 + t * 0.42;
    const wide = 0.12 + t * 0.2;
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    for (const side of [-1, 1]) {
      const at = (along: number, aside: number) =>
        [dx * along + dy * aside * side, (dy * along + dx * aside * side) * squash] as const;
      ctx.moveTo(...at(far, wide));
      ctx.lineTo(...at(far + 0.12, wide + 0.05));
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/**
 * A squad: a pirate ship on a ring of its color. It fills the cell around the
 * origin, so what you see and what you click on is the same square; only the
 * top of the mast sticks out.
 */
export function drawSquad(ctx: Ctx, look: SquadLook, squash: number): void {
  const { team, facing, time } = look;
  ctx.lineJoin = "round";
  if (look.moving) drawWake(ctx, facing, squash, time);
  // The ring on the water, white and foamy so that a blue ship stands out too.
  ellipse(ctx, 0, 0.07, 0.45, 0.4 * squash);
  ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
  ctx.fill();
  if (look.selected) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.125;
    ctx.stroke();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 0.08;
    ctx.stroke();
  } else {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.09;
    ctx.stroke();
    ctx.strokeStyle = team.main;
    ctx.lineWidth = 0.05;
    ctx.stroke();
  }
  ellipse(ctx, 0.03, 0.2, 0.36, 0.13 * squash);
  ctx.fillStyle = "rgba(20, 50, 80, 0.35)";
  ctx.fill();

  ctx.save();
  ctx.translate(0, 0.08 + Math.sin(time * 2.2) * 0.012);
  ctx.rotate(Math.sin(time * 1.7) * 0.025);
  const sideways = facing === "left" || facing === "right";
  const ahead = facing === "left" ? -1 : 1;
  drawMast(ctx, time * 4);
  if (sideways) {
    ctx.save();
    ctx.scale(ahead, 1);
    drawHullFromSide(ctx, team);
    ctx.restore();
  }
  drawMainSail(ctx, team, look.label, sideways ? ahead * 0.03 : 0);
  if (!sideways) drawHullFromEnd(ctx, team, facing === "back");
  if (look.carrying) {
    ctx.save();
    // Low on the hull, so the number on the sail stays free.
    ctx.translate(sideways ? ahead * -0.2 : -0.2, 0.21);
    drawChest(ctx, 0.36, squash);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * A pennant with a ship's number, marking where it goes next. The pole stands
 * on the origin and the pennant flies to the right.
 */
export function drawNextFlag(ctx: Ctx, team: TeamColors, label: string, time: number): void {
  const wave = Math.sin(time * 4) * 0.025;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const pole = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -0.78);
  };
  const cloth = () => {
    ctx.beginPath();
    ctx.moveTo(0, -0.78);
    ctx.quadraticCurveTo(0.2, -0.78 + wave, 0.42, -0.72 + wave);
    ctx.lineTo(0.34, -0.57 + wave);
    ctx.lineTo(0.42, -0.42 + wave);
    ctx.quadraticCurveTo(0.2, -0.4 + wave, 0, -0.4);
    ctx.closePath();
  };
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 0.14;
  pole();
  ctx.stroke();
  cloth();
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.065;
  pole();
  ctx.stroke();
  cloth();
  ctx.fillStyle = team.main;
  ctx.fill();
  ctx.lineWidth = 0.03;
  ctx.stroke();
  ctx.font = "900 0.34px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(label, 0.17, -0.575 + wave * 0.5);
}

/** Colors of the kinds of wall pictures: built, planned, and refused. */
export interface WallPaint {
  body: readonly [light: string, middle: string, dark: string];
  hoop: string;
  lid: string;
  rope: string;
  outline: string;
}

export const WALL_PAINTS: Record<"p0" | "p1" | "plan" | "refused", WallPaint> = {
  p0: { body: ["#5b9bff", "#2469dc", "#17479b"], hoop: "#ffffff", lid: "#a9cbff", rope: "#f3dcae", outline: INK },
  p1: { body: ["#ff7468", "#e2382f", "#a3211b"], hoop: "#ffffff", lid: "#ffc0b5", rope: "#f3dcae", outline: INK },
  plan: {
    body: ["#ffffff", "#f1f5f9", "#bccad8"],
    hoop: "#5f7488",
    lid: "#ffffff",
    rope: "#ffffff",
    outline: "#22313f",
  },
  refused: {
    body: ["#e0463d", "#b3201c", "#7d100e"],
    hoop: "#4d0907",
    lid: "#ff8d83",
    rope: "#7d100e",
    outline: "#3d0605",
  },
};

export const BARREL_HEIGHT = 0.27;
export const BARREL_RADIUS = 0.112;

/** One floating barrel of a boom, standing in the water at the origin. */
export function drawBarrel(ctx: Ctx, paint: WallPaint, squash: number): void {
  const r = BARREL_RADIUS;
  const h = BARREL_HEIGHT;
  const flat = r * 0.72 * squash;
  // Foam where it sits in the water.
  ellipse(ctx, 0, 0.01, r * 1.38, flat * 1.45);
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.fill();
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(-r * 0.86, 0);
    ctx.quadraticCurveTo(-r * 1.22, -h / 2, -r * 0.86, -h);
    ctx.ellipse(0, -h, r * 0.86, flat * 0.86, 0, Math.PI, 0);
    ctx.quadraticCurveTo(r * 1.22, -h / 2, r * 0.86, 0);
    ctx.ellipse(0, 0, r * 0.86, flat * 0.86, 0, 0, Math.PI);
    ctx.closePath();
  };
  outline();
  haloStroke(ctx, 0.028);
  ctx.fillStyle = paint.body[1];
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = paint.body[0];
  ctx.fillRect(-r * 1.3, -h, r * 0.75, h * 1.5);
  ctx.fillStyle = paint.body[2];
  ctx.fillRect(r * 0.45, -h, r, h * 1.5);
  ctx.strokeStyle = paint.hoop;
  ctx.lineWidth = 0.042;
  ctx.beginPath();
  ctx.ellipse(0, -h * 0.42, r * 1.15, flat, 0, 0, Math.PI);
  ctx.stroke();
  ctx.restore();
  outline();
  ctx.strokeStyle = paint.outline;
  ctx.lineWidth = 0.028;
  ctx.lineJoin = "round";
  ctx.stroke();
  ellipse(ctx, 0, -h, r * 0.8, flat * 0.8);
  ctx.fillStyle = paint.lid;
  ctx.fill();
  ctx.lineWidth = 0.022;
  ctx.stroke();
}

/** A palm tree. `lean` tips the trunk sideways. */
export function drawPalm(ctx: Ctx, height: number, lean: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ellipse(ctx, 0.22, 0.05, 0.5, 0.17);
  ctx.fillStyle = "rgba(40, 60, 50, 0.22)";
  ctx.fill();
  const tx = lean;
  const ty = -height;
  const trunk = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(lean * 0.1, -height * 0.55, tx, ty);
  };
  trunk();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.17;
  ctx.stroke();
  trunk();
  ctx.strokeStyle = "#a87545";
  ctx.lineWidth = 0.12;
  ctx.stroke();
  trunk();
  ctx.setLineDash([0.02, 0.11]);
  ctx.lineCap = "butt";
  ctx.strokeStyle = "#74492a";
  ctx.lineWidth = 0.12;
  ctx.stroke();
  ctx.setLineDash([]);
  const leaf = (angle: number, length: number, color: string) => {
    const ex = tx + Math.cos(angle) * length;
    const ey = ty + Math.sin(angle) * length * 0.55 + 0.2 * length;
    const mx = tx + Math.cos(angle) * length * 0.55;
    const my = ty + Math.sin(angle) * length * 0.55 - 0.24 * length;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.quadraticCurveTo(mx, my + 0.25 * length, tx, ty);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "#17452f";
    ctx.lineWidth = 0.022;
    ctx.stroke();
  };
  for (const a of [-2.5, -1.9, -1.1, -0.5]) leaf(a, height * 0.5, "#2f8d4e");
  for (const a of [3.0, 2.3, 0.9, 0.15]) leaf(a, height * 0.56, "#49b063");
  leaf(1.6, height * 0.42, "#69c873");
  for (const [dx, dy] of [
    [-0.06, 0.05],
    [0.07, 0.07],
  ] as const) {
    ellipse(ctx, tx + dx, ty + dy, 0.055, 0.055);
    ctx.fillStyle = "#6b4022";
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
}

/** A boulder half in the sand or the water. */
export function drawRock(ctx: Ctx, size: number): void {
  const s = size;
  polygon(ctx, [
    [-0.5 * s, 0],
    [-0.4 * s, -0.34 * s],
    [-0.05 * s, -0.52 * s],
    [0.32 * s, -0.4 * s],
    [0.5 * s, 0],
    [0.2 * s, 0.1 * s],
    [-0.25 * s, 0.1 * s],
  ]);
  ctx.fillStyle = "#8f9aa3";
  ctx.fill();
  ctx.save();
  ctx.clip();
  polygon(ctx, [
    [-0.5 * s, 0],
    [-0.4 * s, -0.34 * s],
    [-0.05 * s, -0.52 * s],
    [0.05 * s, -0.25 * s],
    [-0.15 * s, 0],
  ]);
  ctx.fillStyle = "#c3ccd2";
  ctx.fill();
  polygon(ctx, [
    [0.32 * s, -0.42 * s],
    [0.6 * s, 0.1 * s],
    [0.18 * s, 0.12 * s],
    [0.2 * s, -0.15 * s],
  ]);
  ctx.fillStyle = "#66717b";
  ctx.fill();
  ctx.restore();
  polygon(ctx, [
    [-0.5 * s, 0],
    [-0.4 * s, -0.34 * s],
    [-0.05 * s, -0.52 * s],
    [0.32 * s, -0.4 * s],
    [0.5 * s, 0],
    [0.2 * s, 0.1 * s],
    [-0.25 * s, 0.1 * s],
  ]);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.03;
  ctx.lineJoin = "round";
  ctx.stroke();
}

/** A post at a corner of the board with a small streamer in a team's color. */
export function drawCornerPost(ctx: Ctx, team: TeamColors, toward: 1 | -1): void {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  polygon(ctx, [
    [0, -0.86],
    [toward * 0.4, -0.76],
    [0, -0.62],
  ]);
  ctx.fillStyle = team.main;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.03;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 0.02);
  ctx.lineTo(0, -0.86);
  ctx.lineWidth = 0.15;
  ctx.stroke();
  ctx.strokeStyle = "#c08a58";
  ctx.lineWidth = 0.1;
  ctx.stroke();
  ctx.strokeStyle = "#ffffff";
  ctx.lineCap = "butt";
  ctx.beginPath();
  ctx.moveTo(0, -0.3);
  ctx.lineTo(0, -0.4);
  ctx.stroke();
  ellipse(ctx, 0, -0.89, 0.075, 0.075);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.028;
  ctx.stroke();
}

/** The sign over a wall that can't go there, so it does not rest on the red alone. */
export function drawRefusedSign(ctx: Ctx): void {
  ellipse(ctx, 0, 0, 0.17, 0.17);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#c81e18";
  ctx.lineWidth = 0.05;
  ctx.stroke();
  ctx.lineCap = "round";
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.moveTo(-0.07, -0.07);
  ctx.lineTo(0.07, 0.07);
  ctx.moveTo(0.07, -0.07);
  ctx.lineTo(-0.07, 0.07);
  ctx.stroke();
}

/** A clump of coral seen through the water. */
export function drawCoral(ctx: Ctx, size: number, squash: number, color: string): void {
  ctx.save();
  ctx.scale(size, size * squash);
  ctx.globalAlpha *= 0.6;
  ellipse(ctx, 0, 0.04, 0.62, 0.42);
  ctx.fillStyle = "rgba(8, 90, 120, 0.35)";
  ctx.fill();
  for (const [x, y, r] of [
    [-0.26, 0.05, 0.2],
    [0.22, 0.1, 0.18],
    [0.02, -0.12, 0.22],
    [0.36, -0.1, 0.12],
    [-0.42, -0.12, 0.11],
  ] as const) {
    // Frilly round heads.
    ctx.beginPath();
    for (let i = 0; i <= 28; i++) {
      const t = (i / 28) * TAU;
      const reach = r * (1 + Math.sin(t * 7) * 0.12);
      ctx.lineTo(x + Math.cos(t) * reach, y + Math.sin(t) * reach);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ellipse(ctx, x - r * 0.2, y - r * 0.25, r * 0.45, r * 0.4);
    ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
    ctx.fill();
  }
  ctx.restore();
}

/** Red hibiscus flowers on a low bush. */
export function drawHibiscus(ctx: Ctx, size: number): void {
  for (const [x, y] of [
    [-1.3, -0.4],
    [1.2, -0.3],
    [0, -1],
    [0, 0],
  ] as const) {
    ellipse(ctx, x * size, y * size, size * 1.15, size * 0.9);
    ctx.fillStyle = "#2f9a5a";
    ctx.fill();
    ctx.strokeStyle = "#17452f";
    ctx.lineWidth = 0.02;
    ctx.stroke();
  }
  for (const [x, y] of [
    [-1.2, -0.6],
    [0.9, -0.5],
    [-0.1, -1.3],
  ] as const) {
    for (let i = 0; i < 5; i++) {
      const t = (i / 5) * TAU;
      ellipse(ctx, x * size + Math.cos(t) * size * 0.35, y * size + Math.sin(t) * size * 0.3, size * 0.32, size * 0.28);
      ctx.fillStyle = "#ff5f86";
      ctx.fill();
    }
    ellipse(ctx, x * size, y * size, size * 0.16, size * 0.16);
    ctx.fillStyle = GOLD;
    ctx.fill();
  }
}

/** The back fin of a shark cruising past. */
export function drawSharkFin(ctx: Ctx, size: number): void {
  ctx.save();
  ctx.scale(size, size);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(-0.5, 0.05);
  ctx.quadraticCurveTo(0, 0.14, 0.42, 0.03);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-0.24, 0.03);
  ctx.quadraticCurveTo(-0.02, -0.18, 0.2, -0.46);
  ctx.quadraticCurveTo(0.14, -0.16, 0.27, 0.02);
  ctx.quadraticCurveTo(0, 0.09, -0.24, 0.03);
  ctx.closePath();
  ctx.fillStyle = "#5f7486";
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.04;
  ctx.stroke();
  ctx.restore();
}

/** A parrot, its feet at the origin. Green and yellow, so it takes no side. */
export function drawParrot(ctx: Ctx, size: number): void {
  ctx.save();
  ctx.scale(size, size);
  ctx.lineJoin = "round";
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.055;
  // Tail.
  polygon(ctx, [
    [0.02, -0.12],
    [0.24, 0.42],
    [0.36, 0.34],
    [0.2, -0.16],
  ]);
  ctx.fillStyle = "#f2b632";
  ctx.fill();
  ctx.stroke();
  // Body and head in one.
  ctx.beginPath();
  ctx.ellipse(0.02, -0.28, 0.19, 0.29, -0.25, 0, TAU);
  ctx.fillStyle = "#35b36b";
  ctx.fill();
  ctx.stroke();
  ellipse(ctx, -0.08, -0.58, 0.18, 0.17);
  ctx.fillStyle = "#4bcb7f";
  ctx.fill();
  ctx.stroke();
  // Wing.
  ctx.beginPath();
  ctx.ellipse(0.1, -0.25, 0.1, 0.21, -0.35, 0, TAU);
  ctx.fillStyle = "#1f8f86";
  ctx.fill();
  ctx.stroke();
  // Face and beak.
  ellipse(ctx, -0.13, -0.6, 0.075, 0.075);
  ctx.fillStyle = "#fffaf0";
  ctx.fill();
  ellipse(ctx, -0.14, -0.6, 0.032, 0.032);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-0.23, -0.64);
  ctx.quadraticCurveTo(-0.4, -0.58, -0.3, -0.43);
  ctx.quadraticCurveTo(-0.26, -0.5, -0.2, -0.5);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
