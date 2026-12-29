import { describe, expect, it } from "vitest";
import { moveOrder, pressDuringMatch, routeAfterDelivery } from "../src/client/view";
import { applyCommand } from "../src/shared/game";
import { playing, unit } from "./helpers";

/** Player 0's ship 1 on its way home with a package from (3, 5), and ship 2 waiting at home. */
function returning() {
  const { cfg, state } = playing();
  const [one, two] = [unit(state, "p0-u0"), unit(state, "p0-u1")];
  Object.assign(one, { x: 3, y: 5, carrying: 1 });
  Object.assign(two, { x: 0, y: 8 });
  // Any order gets it going; the way home is worked out from there.
  applyCommand(cfg, state, 0, { type: "move", unitId: one.id, to: { x: 4, y: 2 } });
  return { cfg, state, one, two, own: [one, two] };
}

describe("pressing a cell during a match", () => {
  it("selects another of your ships, also at home while the selected one carries a package", () => {
    const { own } = returning();
    expect(pressDuringMatch(own, 0, { x: 0, y: 8 }, false)).toEqual({ select: 1 });
    expect(pressDuringMatch(own, 1, { x: 3, y: 5 }, false)).toEqual({ select: 0 });
  });

  it("sends the selected ship to any other cell", () => {
    const { own } = returning();
    expect(pressDuringMatch(own, 0, { x: 5, y: 5 }, false)).toEqual({
      order: { type: "move", unitId: "p0-u0", to: { x: 5, y: 5 } },
    });
  });

  it("with Shift, sends the selected ship right away, also onto another ship", () => {
    const { own } = returning();
    for (const to of [
      { x: 5, y: 5 },
      { x: 0, y: 8 },
    ]) {
      expect(pressDuringMatch(own, 0, to, true)).toEqual({
        order: { type: "move", unitId: "p0-u0", to, now: true },
      });
    }
  });

  it("does nothing on the selected ship itself while it carries a package", () => {
    const { own, one } = returning();
    expect(pressDuringMatch(own, 0, { x: 3, y: 5 }, false)).toBeNull();
    expect(moveOrder(one, { x: 3, y: 5 })).toBeNull();
    // Without a package this stops the ship.
    expect(pressDuringMatch(own, 1, { x: 0, y: 8 }, false)).toEqual({
      order: { type: "move", unitId: "p0-u1", to: { x: 0, y: 8 } },
    });
  });

  it("does nothing without a selected ship", () => {
    expect(pressDuringMatch([], 0, { x: 1, y: 1 }, false)).toBeNull();
  });
});

describe("the way shown for after a delivery", () => {
  it("starts where the ship delivers and ends on the cell", () => {
    const { cfg, state, one } = returning();
    const route = routeAfterDelivery(cfg, state, one, { x: 4, y: 2 })!;
    expect(route[0]).toEqual({ x: 0, y: 5 });
    expect(route.at(-1)).toEqual({ x: 4, y: 2 });
    expect(route).toHaveLength(1 + 4 + 3);
  });

  it("goes around walls", () => {
    const { cfg, state, one } = returning();
    state.walls.push({ x: 3, y: 5, orientation: "vertical", owner: 1, expiresAtMs: null });
    // Straight up row 5 is closed between columns 3 and 4.
    expect(routeAfterDelivery(cfg, state, one, { x: 6, y: 5 })).toHaveLength(1 + 6 + 2);
  });

  it("is empty for a ship without a package, or on its way somewhere else", () => {
    const { cfg, state, one, two } = returning();
    expect(routeAfterDelivery(cfg, state, two, { x: 4, y: 2 })).toBeNull();
    applyCommand(cfg, state, 0, { type: "move", unitId: one.id, to: { x: 7, y: 5 }, now: true });
    expect(routeAfterDelivery(cfg, state, one, { x: 4, y: 2 })).toBeNull();
  });
});
