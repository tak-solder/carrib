import { describe, expect, it } from "vitest";
import { COMPACT, WIDE, createCamera, project, unproject } from "../src/client/projection";
import { BORDER_REACH, nearBorder, rightClickWall, screenSize, wallAtScreenPoint } from "../src/client/view";
import { DEFAULT_CONFIG, type GameConfig } from "../src/shared/config";

// A board that is not square, so mixed-up width and height show up.
const oblong: GameConfig = { ...DEFAULT_CONFIG, boardWidth: 9, boardHeight: 5 };
const cases = [
  { name: "wide", framing: WIDE, config: DEFAULT_CONFIG },
  { name: "compact", framing: COMPACT, config: DEFAULT_CONFIG },
  { name: "wide, oblong board", framing: WIDE, config: oblong },
].map((c) => ({ ...c, camera: createCamera(screenSize(c.config), c.framing), ...screenSize(c.config) }));

describe.each(cases)("board camera ($name)", ({ camera, config, cols, rows }) => {
  it("reads every pixel back as the floor point drawn there", () => {
    for (let x = -0.5; x <= cols + 0.5; x += 0.25) {
      for (let y = -0.5; y <= rows + 0.5; y += 0.25) {
        const back = unproject(camera, project(camera, { x, y }));
        expect(back.x).toBeCloseTo(x, 8);
        expect(back.y).toBeCloseTo(y, 8);
      }
    }
  });

  it("hits the cell that is drawn under the pointer, right up to its edges", () => {
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows; y++) {
        for (const [dx, dy] of [
          [0.5, 0.5],
          [0.01, 0.01],
          [0.99, 0.01],
          [0.01, 0.99],
          [0.99, 0.99],
        ] as const) {
          const hit = unproject(camera, project(camera, { x: x + dx, y: y + dy }));
          expect([Math.floor(hit.x), Math.floor(hit.y)]).toEqual([x, y]);
        }
      }
    }
  });

  it("places the same walls through the camera as on the flat board", () => {
    // The steps differ so that no point is equally far from two lines, where rounding would decide.
    for (let x = 0.05; x < cols; x += 0.3) {
      for (let y = 0.083; y < rows; y += 0.317) {
        const hit = unproject(camera, project(camera, { x, y }));
        expect(wallAtScreenPoint(config, 0, hit)).toEqual(wallAtScreenPoint(config, 0, { x, y }));
        expect(rightClickWall(config, 1, hit)).toEqual(rightClickWall(config, 1, { x, y }));
      }
    }
  });

  it("keeps the whole board on the canvas and leaves clicks beside it off the board", () => {
    for (const corner of [
      { x: 0, y: 0 },
      { x: cols, y: 0 },
      { x: 0, y: rows },
      { x: cols, y: rows },
    ]) {
      const p = project(camera, corner);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(camera.width);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(camera.height);
    }
    expect(unproject(camera, { x: camera.width / 2, y: 0 }).y).toBeLessThan(0);
    expect(unproject(camera, { x: camera.width / 2, y: camera.height }).y).toBeGreaterThan(rows);
    expect(unproject(camera, { x: 0, y: camera.height / 2 }).x).toBeLessThan(0);
  });

  it("shows far rows smaller, and raised points straight above their place on the floor", () => {
    const far = project(camera, { x: 0, y: 0 });
    const near = project(camera, { x: 0, y: rows });
    expect(far.scale).toBeLessThan(near.scale);
    const raised = project(camera, { x: 1, y: 1 }, 0.5);
    const floor = project(camera, { x: 1, y: 1 });
    expect(raised.x).toBeCloseTo(floor.x);
    expect(floor.y - raised.y).toBeCloseTo(0.5 * floor.scale);
  });
});

describe("cell sizes on real screens", () => {
  const { cols, rows } = screenSize(DEFAULT_CONFIG);
  const smallest = (framing: typeof WIDE) => {
    const camera = createCamera({ cols, rows }, framing);
    const a = project(camera, { x: 0, y: 0 });
    const b = project(camera, { x: 1, y: 1 });
    return { width: a.scale, height: b.y - a.y };
  };

  it("keeps the farthest cells big enough to hit", () => {
    // The flat board had 48 px cells on computers and 34 px on a 390 px phone.
    expect(smallest(WIDE).width).toBeGreaterThan(46);
    expect(smallest(WIDE).height).toBeGreaterThan(36);
    expect(smallest(COMPACT).width).toBeGreaterThan(30);
    expect(smallest(COMPACT).height).toBeGreaterThan(29);
  });

  it("measures the reach of a border on the floor, not on the screen", () => {
    expect(nearBorder(DEFAULT_CONFIG, { x: 2.5, y: 1 + BORDER_REACH * 0.9 })).toBe(true);
    expect(nearBorder(DEFAULT_CONFIG, { x: 2.5, y: 1 + BORDER_REACH * 1.1 })).toBe(false);
  });
});
