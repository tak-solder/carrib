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
  light: string;
  dark: string;
  /** Paint on the planks of the home row, two alternating shades. */
  deck: readonly [string, string];
}

export const TEAMS: readonly [TeamColors, TeamColors] = [
  { main: "#2f7de8", light: "#8ec5ff", dark: "#153f86", deck: ["#a9cdf0", "#98c0e8"] },
  { main: "#e5443c", light: "#ffab9c", dark: "#861d1b", deck: ["#f3b7a6", "#eaa795"] },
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

/** One deckhand, feet at (x, y). `step` swings the legs, from -1 to 1. */
function drawSailor(
  ctx: Ctx,
  x: number,
  y: number,
  size: number,
  team: TeamColors,
  facing: Facing,
  step: number,
  armsUp: boolean,
): void {
  ctx.save();
  ctx.translate(x, y - Math.abs(step) * 0.025);
  ctx.scale(size, size);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Legs.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.075;
  const sideways = facing === "left" || facing === "right";
  for (const leg of [-1, 1]) {
    const swing = step * leg;
    ctx.beginPath();
    ctx.moveTo(leg * 0.045, -0.12);
    if (sideways) ctx.lineTo(leg * 0.02 + swing * 0.07, 0);
    else ctx.lineTo(leg * 0.05, Math.max(swing, 0) * -0.05);
    ctx.stroke();
  }

  // Shirt: team color with white stripes.
  const shirt = () => {
    ctx.beginPath();
    ctx.moveTo(-0.09, -0.29);
    ctx.quadraticCurveTo(0, -0.33, 0.09, -0.29);
    ctx.quadraticCurveTo(0.135, -0.18, 0.12, -0.09);
    ctx.quadraticCurveTo(0, -0.05, -0.12, -0.09);
    ctx.quadraticCurveTo(-0.135, -0.18, -0.09, -0.29);
    ctx.closePath();
  };
  shirt();
  ctx.fillStyle = team.main;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
  ctx.fillRect(-0.2, -0.235, 0.4, 0.035);
  ctx.fillRect(-0.2, -0.155, 0.4, 0.035);
  ctx.fillStyle = "rgba(20, 10, 30, 0.2)";
  ctx.fillRect(0.045, -0.4, 0.2, 0.4);
  ctx.restore();
  shirt();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.028;
  ctx.stroke();

  // Arms.
  for (const arm of [-1, 1]) {
    const line = () => {
      ctx.beginPath();
      ctx.moveTo(arm * 0.105, -0.26);
      if (armsUp) ctx.lineTo(arm * 0.16, -0.47);
      else ctx.lineTo(arm * 0.155, -0.15 - step * arm * 0.03);
    };
    line();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.09;
    ctx.stroke();
    line();
    ctx.strokeStyle = "#f2bf94";
    ctx.lineWidth = 0.05;
    ctx.stroke();
  }

  // Head with a bandana.
  const hy = -0.415;
  ellipse(ctx, 0, hy, 0.135, 0.13);
  ctx.fillStyle = "#f7cba2";
  ctx.fill();
  if (facing !== "back") {
    const shift = facing === "left" ? -0.05 : facing === "right" ? 0.05 : 0;
    ctx.fillStyle = INK;
    for (const eye of [-0.045, 0.045]) {
      ellipse(ctx, eye + shift, hy + 0.035, 0.017, 0.024);
      ctx.fill();
    }
  }
  ctx.beginPath();
  if (facing === "back") {
    ctx.ellipse(0, hy, 0.137, 0.132, 0, 0, TAU);
  } else {
    ctx.ellipse(0, hy, 0.137, 0.132, 0, Math.PI * 0.97, Math.PI * 2.03);
    ctx.quadraticCurveTo(0, hy - 0.05, -0.136, hy + 0.012);
  }
  ctx.closePath();
  ctx.fillStyle = team.main;
  ctx.fill();
  // Shine on the bandana, then the knot at the back.
  ctx.strokeStyle = team.light;
  ctx.lineWidth = 0.026;
  ctx.beginPath();
  ctx.ellipse(-0.01, hy, 0.095, 0.095, 0, Math.PI * 1.12, Math.PI * 1.45);
  ctx.stroke();
  ellipse(ctx, 0, hy, 0.137, 0.132);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.028;
  ctx.stroke();
  if (facing !== "front") {
    const kx = facing === "left" ? 0.135 : facing === "right" ? -0.135 : 0;
    polygon(ctx, [
      [kx - 0.05, hy + 0.09],
      [kx, hy + 0.01],
      [kx + 0.05, hy + 0.09],
    ]);
    ctx.fillStyle = team.dark;
    ctx.fill();
  }
  ctx.restore();
}

/** A pennant on a pole. The pole stands at the origin; `wave` is the time in radians. */
function drawFlag(ctx: Ctx, team: TeamColors, label: string | null, wave: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.055;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -0.8);
  ctx.stroke();
  ctx.strokeStyle = "#e9c48c";
  ctx.lineWidth = 0.025;
  ctx.stroke();
  const w = 0.44;
  const top = -0.79;
  const bottom = -0.43;
  const a = Math.sin(wave) * 0.018;
  const b = Math.sin(wave + 1.6) * 0.022;
  ctx.beginPath();
  ctx.moveTo(0, top);
  ctx.bezierCurveTo(-w * 0.35, top + a, -w * 0.7, top - a, -w, top + b);
  if (label === null) ctx.lineTo(-w * 0.78, (top + bottom) / 2 + b);
  ctx.lineTo(-w, bottom + b);
  ctx.bezierCurveTo(-w * 0.7, bottom - a, -w * 0.35, bottom + a, 0, bottom);
  ctx.closePath();
  ctx.fillStyle = label === null ? team.main : team.dark;
  ctx.fill();
  ctx.strokeStyle = label === null ? INK : "#ffffff";
  ctx.lineWidth = 0.03;
  ctx.stroke();
  if (label !== null) {
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 0.35px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(label, -w / 2, -0.485 + b * 0.5);
  }
}

/** The point a share `t` of the way from p to q. */
const mix = (p: Cell, q: Cell, t: number): Cell => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });

/** The cargo everybody is after: a roped crate, turned a little so two sides show. */
export function drawCrate(ctx: Ctx, size: number, squash: number, angle = 0.3): void {
  const r = (size / 2) * Math.SQRT2;
  // Seen from high above, so the sides look shorter than they are.
  const h = size * 0.62;
  const corner = (i: number): Cell => {
    const t = angle + Math.PI / 4 + (i * Math.PI) / 2;
    return { x: Math.cos(t) * r, y: Math.sin(t) * r * squash };
  };
  const c = [0, 1, 2, 3].map(corner) as [Cell, Cell, Cell, Cell];
  ctx.lineJoin = "round";

  /** A side between floor corners p and q, with a plank gap and a rope band. */
  const side = (p: Cell, q: Cell, fill: string, plank: string) => {
    polygon(ctx, [
      [p.x, p.y],
      [q.x, q.y],
      [q.x, q.y - h],
      [p.x, p.y - h],
    ]);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = plank;
    ctx.lineWidth = 0.018;
    for (const t of [0.34, 0.67]) {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - h * t);
      ctx.lineTo(q.x, q.y - h * t);
      ctx.stroke();
    }
    const [m, n] = [mix(p, q, 0.4), mix(p, q, 0.6)];
    polygon(ctx, [
      [m.x, m.y],
      [n.x, n.y],
      [n.x, n.y - h],
      [m.x, m.y - h],
    ]);
    ctx.fillStyle = "#fff3cf";
    ctx.fill();
  };
  side(c[1], c[0], "#e08a1e", "#a95f0e");
  if (angle > 0.05) side(c[0], c[3], "#b96a12", "#83480a");

  polygon(
    ctx,
    c.map((p) => [p.x, p.y - h] as const),
  );
  ctx.fillStyle = "#ffbd4a";
  ctx.fill();
  // The rope crosses on the lid.
  ctx.fillStyle = "#fff8e3";
  for (const [i, j, k, l] of [
    [0, 1, 2, 3],
    [1, 2, 3, 0],
  ] as const) {
    const pts = [mix(c[i], c[j], 0.4), mix(c[i], c[j], 0.6), mix(c[k], c[l], 0.4), mix(c[k], c[l], 0.6)];
    polygon(
      ctx,
      pts.map((p) => [p.x, p.y - h] as const),
    );
    ctx.fill();
  }
  // Outline: around the whole box, then the inner edges.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.03;
  polygon(ctx, [
    [c[1].x, c[1].y],
    [c[0].x, c[0].y],
    [c[3].x, c[3].y],
    [c[3].x, c[3].y - h],
    [c[2].x, c[2].y - h],
    [c[1].x, c[1].y - h],
  ]);
  ctx.stroke();
  ctx.lineWidth = 0.02;
  ctx.beginPath();
  ctx.moveTo(c[1].x, c[1].y - h);
  ctx.lineTo(c[0].x, c[0].y - h);
  ctx.lineTo(c[3].x, c[3].y - h);
  ctx.moveTo(c[0].x, c[0].y - h);
  ctx.lineTo(c[0].x, c[0].y);
  ctx.stroke();
}

export interface SquadLook {
  team: TeamColors;
  facing: Facing;
  walking: boolean;
  carrying: boolean;
  /** The number on the flag, or `null` for the opponent's squads. */
  label: string | null;
  selected: boolean;
  /** Seconds, for the idle and walking animation. */
  time: number;
}

/**
 * A squad: three deckhands on a ring of their color, one with the flag. It
 * fills the cell around the origin, so what you see and what you click on is
 * the same square; only the top of the flag and the cargo stick out.
 */
export function drawSquad(ctx: Ctx, look: SquadLook, squash: number): void {
  const { team, time } = look;
  // The ring on the floor.
  ellipse(ctx, 0.05, 0.09, 0.46, 0.44 * squash);
  ctx.fillStyle = "rgba(20, 30, 40, 0.24)";
  ctx.fill();
  ellipse(ctx, 0, 0.04, 0.42, 0.4 * squash);
  ctx.fillStyle = team.main;
  ctx.globalAlpha *= 0.5;
  ctx.fill();
  ctx.globalAlpha *= 2;
  if (look.selected) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.125;
    ctx.stroke();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 0.075;
    ctx.stroke();
  } else {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.075;
    ctx.stroke();
    ctx.strokeStyle = team.main;
    ctx.lineWidth = 0.04;
    ctx.stroke();
  }

  const step = (offset: number) => (look.walking ? Math.sin(time * 13 + offset) : 0);
  const breathe = look.walking ? 0 : Math.sin(time * 2.4) * 0.008;
  const up = look.carrying;
  drawSailor(ctx, -0.2, 0.13 + breathe, 0.86, team, look.facing, step(0), up);
  drawSailor(ctx, 0.2, 0.13 - breathe, 0.86, team, look.facing, step(2.1), false);
  drawSailor(ctx, -0.02, 0.31 + breathe, 0.98, team, look.facing, step(4.2), up);
  if (look.carrying) {
    ctx.save();
    ctx.translate(-0.17, -0.2 + step(1) * 0.012);
    drawCrate(ctx, 0.36, squash);
    ctx.restore();
  }
  // Last, so neither heads nor cargo cover the number.
  ctx.save();
  ctx.translate(0.4, 0.14);
  drawFlag(ctx, team, look.label, time * 4);
  ctx.restore();
}

/** Colors of the three kinds of wall pictures: built, planned, and refused. */
export interface WallPaint {
  wood: readonly [string, string, string];
  tip: string;
  tipShade: string;
  band: string;
  outline: string;
}

const WOOD = ["#c98d55", "#9c6235", "#6d3f20"] as const;
export const WALL_PAINTS: Record<"p0" | "p1" | "plan" | "refused", WallPaint> = {
  p0: { wood: WOOD, tip: "#4a97ff", tipShade: "#1d57b5", band: TEAMS[0].main, outline: INK },
  p1: { wood: WOOD, tip: "#ff5a4f", tipShade: "#c02a24", band: TEAMS[1].main, outline: INK },
  plan: {
    wood: ["#ffffff", "#f4f7fb", "#c3d0de"],
    tip: "#ffffff",
    tipShade: "#c3d0de",
    band: "#5f7488",
    outline: "#22313f",
  },
  refused: {
    wood: ["#ff9d92", "#ee4a40", "#b3201c"],
    tip: "#ff6a5e",
    tipShade: "#a81a17",
    band: "#7d100e",
    outline: "#5c0b0a",
  },
};

export const STAKE_HEIGHT = 0.34;
export const STAKE_RADIUS = 0.082;

/** One sharpened stake of a palisade, standing at the origin. */
export function drawStake(ctx: Ctx, paint: WallPaint, height: number, squash: number): void {
  const r = STAKE_RADIUS;
  const shoulder = -height + 0.13;
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.ellipse(0, 0, r, r * squash, 0, Math.PI, 0, true);
    ctx.lineTo(r, shoulder);
    ctx.lineTo(0, -height);
    ctx.lineTo(-r, shoulder);
    ctx.closePath();
  };
  outline();
  ctx.fillStyle = paint.wood[1];
  ctx.fill();
  ctx.fillStyle = paint.wood[0];
  ctx.fillRect(-r, shoulder, r * 0.7, -shoulder);
  ctx.fillStyle = paint.wood[2];
  ctx.fillRect(r * 0.4, shoulder, r * 0.6, -shoulder);
  // The painted tip and a rope of the team's color.
  polygon(ctx, [
    [-r, shoulder],
    [0, -height],
    [r * 0.25, shoulder + 0.02],
  ]);
  ctx.fillStyle = paint.tip;
  ctx.fill();
  polygon(ctx, [
    [0, -height],
    [r, shoulder],
    [r * 0.25, shoulder + 0.02],
  ]);
  ctx.fillStyle = paint.tipShade;
  ctx.fill();
  ctx.fillStyle = paint.band;
  ctx.fillRect(-r, -height * 0.45, r * 2, 0.1);
  outline();
  ctx.strokeStyle = paint.outline;
  ctx.lineWidth = 0.026;
  ctx.lineJoin = "round";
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

/** A small sailing boat at anchor. */
export function drawSloop(ctx: Ctx, size: number): void {
  ctx.save();
  ctx.scale(size, size);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ellipse(ctx, 0.02, 0.02, 0.56, 0.12);
  ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
  ctx.fill();
  // Mast, then the two sails.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.07;
  ctx.beginPath();
  ctx.moveTo(-0.04, -0.2);
  ctx.lineTo(-0.04, -1.22);
  ctx.stroke();
  ctx.strokeStyle = "#a87545";
  ctx.lineWidth = 0.035;
  ctx.stroke();
  const sail = (points: readonly (readonly [number, number])[], bend: number, color: string) => {
    const [a, b, c] = points as [readonly [number, number], readonly [number, number], readonly [number, number]];
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.quadraticCurveTo((a[0] + b[0]) / 2 + bend, (a[1] + b[1]) / 2, b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.03;
    ctx.stroke();
  };
  sail(
    [
      [0.01, -1.16],
      [0.5, -0.32],
      [0.01, -0.32],
    ],
    0.12,
    "#fffaf0",
  );
  sail(
    [
      [-0.1, -1.05],
      [-0.5, -0.32],
      [-0.1, -0.32],
    ],
    -0.08,
    "#ffd98a",
  );
  // Hull with a painted stripe.
  const hull = () => {
    ctx.beginPath();
    ctx.moveTo(-0.52, -0.24);
    ctx.quadraticCurveTo(0, -0.17, 0.58, -0.28);
    ctx.quadraticCurveTo(0.5, 0, 0.3, 0.04);
    ctx.lineTo(-0.34, 0.04);
    ctx.quadraticCurveTo(-0.5, -0.04, -0.52, -0.24);
    ctx.closePath();
  };
  hull();
  ctx.fillStyle = "#9c6235";
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "#ff9a76";
  ctx.fillRect(-0.7, -0.3, 1.4, 0.13);
  ctx.restore();
  hull();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.035;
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
