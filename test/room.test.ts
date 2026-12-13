import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/worker/rate-limit";
import {
  addAiRematchVotes,
  claimHumanSeat,
  hasHumanSeat,
  holdsSeat,
  isSocketAlive,
  releaseDisconnected,
  restoreSeats,
  seatsReady,
  watchDisconnects,
  type DisconnectWatch,
  type Seats,
} from "../src/worker/seats";

describe("seats", () => {
  it("gives a returning player the same seat and refuses a third person", () => {
    const seats: Seats = [null, null];
    expect(claimHumanSeat(seats, "alice")).toBe(0);
    expect(claimHumanSeat(seats, "bob")).toBe(1);
    expect(claimHumanSeat(seats, "alice")).toBe(0);
    expect(claimHumanSeat(seats, "carol")).toBeNull();
  });

  it("tells a returning player from someone new", () => {
    const seats: Seats = [
      { kind: "human", playerId: "alice" },
      { kind: "ai", bot: "simple", difficulty: "normal" },
    ];
    expect(holdsSeat(seats, "alice")).toBe(true);
    expect(holdsSeat(seats, "bob")).toBe(false);
  });

  it("treats an AI seat as always ready", () => {
    const seats: Seats = [null, { kind: "ai", bot: "simple", difficulty: "normal" }];
    expect(seatsReady(seats, () => true)).toBe(false);
    claimHumanSeat(seats, "alice");
    expect(seatsReady(seats, (slot) => slot === 0)).toBe(true);
    expect(seatsReady(seats, () => false)).toBe(false);
  });

  it("frees the seat and vote of a person who left, but never an AI seat", () => {
    const seats: Seats = [
      { kind: "human", playerId: "alice" },
      { kind: "ai", bot: "simple", difficulty: "hard" },
    ];
    const votes: [boolean, boolean] = [true, false];
    addAiRematchVotes(seats, votes);
    expect(votes).toEqual([true, true]);
    expect(releaseDisconnected(seats, votes, () => false)).toBe(true);
    expect(seats).toEqual([null, { kind: "ai", bot: "simple", difficulty: "hard" }]);
    expect(votes).toEqual([false, true]);
    // A newcomer can now take the free seat.
    expect(claimHumanSeat(seats, "bob")).toBe(0);
  });
});

describe("RateLimiter", () => {
  it("allows a burst, then refills over time, and reports the first drop once", () => {
    const limiter = new RateLimiter(3, 2, 0);
    expect([limiter.take(0), limiter.take(0), limiter.take(0)]).toEqual(["ok", "ok", "ok"]);
    expect(limiter.take(0)).toBe("first_drop");
    expect(limiter.take(100)).toBe("drop");
    expect(limiter.take(500)).toBe("ok"); // 0.5 s at 2/s refills one token
    expect(limiter.take(500)).toBe("first_drop");
  });
});

describe("restoring seats after a restart", () => {
  it("frees people who did not come back and keeps those who did", () => {
    const seats: Seats = [
      { kind: "human", playerId: "alice" },
      { kind: "human", playerId: "bob" },
    ];
    const votes: [boolean, boolean] = [true, true];
    restoreSeats(seats, votes, (slot) => slot === 0);
    expect(seats).toEqual([{ kind: "human", playerId: "alice" }, null]);
    expect(votes).toEqual([true, false]);
  });

  it("empties a room that would be left with only an AI", () => {
    const seats: Seats = [
      { kind: "human", playerId: "alice" },
      { kind: "ai", bot: "simple", difficulty: "easy" },
    ];
    const votes: [boolean, boolean] = [false, true];
    restoreSeats(seats, votes, () => false);
    expect(seats).toEqual([null, null]);
    expect(votes).toEqual([false, false]);
    expect(hasHumanSeat(seats)).toBe(false);
  });
});

describe("isSocketAlive", () => {
  it("needs an open socket that was heard from within the timeout", () => {
    expect(isSocketAlive(true, 1_000, 40_000, 45_000)).toBe(true);
    expect(isSocketAlive(true, 1_000, 47_000, 45_000)).toBe(false);
    expect(isSocketAlive(false, 40_000, 40_000, 45_000)).toBe(false);
  });
});

describe("watchDisconnects", () => {
  const people: Seats = [
    { kind: "human", playerId: "alice" },
    { kind: "human", playerId: "bob" },
  ];
  const LIMIT = 15_000;
  /** Feeds `watchDisconnects` one moment at a time, keeping its watch. */
  const watcher = (seats: Seats) => {
    let watch: DisconnectWatch | null = null;
    return (nowMs: number, connected: [boolean, boolean]) => {
      const result = watchDisconnects(seats, watch, (slot) => connected[slot], nowMs, LIMIT);
      watch = result.watch;
      return result.loser;
    };
  };

  it("makes the one person who stays away for the limit lose", () => {
    const at = watcher(people);
    expect(at(0, [true, true])).toBeNull();
    expect(at(1_000, [true, false])).toBeNull();
    expect(at(15_999, [true, false])).toBeNull();
    expect(at(16_000, [true, false])).toBe(1);
  });

  it("starts the time again when they come back", () => {
    const at = watcher(people);
    at(0, [false, true]);
    at(10_000, [true, true]);
    expect(at(11_000, [false, true])).toBeNull();
    expect(at(25_000, [false, true])).toBeNull();
    expect(at(26_000, [false, true])).toBe(0);
  });

  it("does nothing while both are gone, and starts again when one returns", () => {
    const at = watcher(people);
    at(0, [true, false]);
    expect(at(5_000, [false, false])).toBeNull();
    expect(at(30_000, [false, false])).toBeNull();
    // Alice is back: Bob is now the only one gone, from this moment on.
    expect(at(31_000, [true, false])).toBeNull();
    expect(at(45_999, [true, false])).toBeNull();
    expect(at(46_000, [true, false])).toBe(1);
  });

  it("starts again when the other person is the one gone", () => {
    const at = watcher(people);
    at(0, [true, false]);
    expect(at(10_000, [false, true])).toBeNull();
    expect(at(20_000, [false, true])).toBeNull();
    expect(at(25_000, [false, true])).toBe(0);
  });

  it("never applies to a match against an AI", () => {
    const at = watcher([
      { kind: "human", playerId: "alice" },
      { kind: "ai", bot: "simple", difficulty: "normal" },
    ]);
    at(0, [false, true]);
    expect(at(60_000, [false, true])).toBeNull();
  });
});
