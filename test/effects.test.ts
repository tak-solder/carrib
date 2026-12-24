import { describe, expect, it } from "vitest";
import { effectsBetween } from "../src/client/effects";
import { DEFAULT_CONFIG } from "../src/shared/config";
import { createMatch } from "../src/shared/game";
import type { MatchState } from "../src/shared/types";

function playing(change: (match: MatchState) => void = () => {}): MatchState {
  const match = createMatch(DEFAULT_CONFIG, 1);
  match.phase = "playing";
  match.elapsedMs = 1_000;
  change(match);
  return match;
}

describe("effects between snapshots", () => {
  it("shows nothing when nothing was picked up or delivered", () => {
    expect(effectsBetween(null, playing())).toEqual([]);
    expect(effectsBetween(playing(), null)).toEqual([]);
    expect(effectsBetween(playing(), playing())).toEqual([]);
  });

  it("shows a pickup and a delivery where the squad stands", () => {
    const empty = playing();
    const loaded = playing((m) => (m.units[0]!.carrying = 2));
    const unit = loaded.units[0]!;
    const at = { x: unit.x, y: unit.y };
    expect(effectsBetween(empty, loaded)).toEqual([{ kind: "pickup", owner: unit.owner, at, points: 2 }]);
    expect(effectsBetween(loaded, empty)).toEqual([{ kind: "delivery", owner: unit.owner, at, points: 2 }]);
  });

  it("does not take a rematch for a delivery", () => {
    const loaded = playing((m) => (m.units[0]!.carrying = 1));
    const rematch = playing((m) => {
      m.phase = "countdown";
      m.elapsedMs = 0;
    });
    expect(effectsBetween(loaded, rematch)).toEqual([]);
  });
});
