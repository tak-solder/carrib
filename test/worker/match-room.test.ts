import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, EASY_CONFIG } from "../../src/shared/config";
import type { PublicMatchState } from "../../src/shared/types";
import { TestClient, workerFetch } from "./client";

const open: TestClient[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

let roomCounter = 0;
/** A fresh room code for each test so rooms never share state. */
const newRoom = () => `ROOM${++roomCounter}`;
const player = (name: string) => `player-${name}-${roomCounter}`;

async function join(room: string, playerId: string, extra: Record<string, string> = {}): Promise<TestClient> {
  const client = await TestClient.connect(room, playerId, extra);
  open.push(client);
  return client;
}

/** Joins two players and waits until both see the match countdown. */
async function startMatch(room: string) {
  const a = await join(room, player("a"));
  await a.next("welcome");
  const b = await join(room, player("b"));
  await b.next("welcome");
  for (const c of [a, b]) await c.next("state", (m) => m.match?.phase === "countdown");
  return { a, b };
}

/** Player 0's first ship in a `state` message. */
const ship = (m: { match: PublicMatchState | null }) => m.match?.units.find((u) => u.id === "p0-u0");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retries `attempt` until it returns a value, for state the room updates asynchronously. */
async function retry<T>(attempt: () => Promise<T | null>, tries = 20): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const result = await attempt();
    if (result !== null) return result;
    await sleep(100);
  }
  throw new Error(`gave up after ${tries} tries`);
}

describe("HTTP routing", () => {
  it("answers 404 for unknown API paths", async () => {
    expect((await workerFetch("/api/nothing")).status).toBe(404);
    expect((await workerFetch("/api/rooms/ABCD")).status).toBe(404);
  });

  it("rejects malformed room codes", async () => {
    for (const code of ["ABC", "ABCDEFGHI", "AB-CD"]) {
      expect((await workerFetch(`/api/rooms/${code}/ws`)).status).toBe(400);
    }
  });

  it("asks for a WebSocket upgrade", async () => {
    expect((await workerFetch("/api/rooms/ABCD/ws?player=player-http-1")).status).toBe(426);
  });

  it("rejects malformed player ids", async () => {
    const response = await workerFetch("/api/rooms/ABCD/ws?player=bad", { headers: { Upgrade: "websocket" } });
    expect(response.status).toBe(400);
  });
});

describe("joining a room", () => {
  it("seats the first player and waits for the second", async () => {
    const a = await join(newRoom(), player("a"));
    const welcome = await a.next("welcome");
    expect(welcome.you).toBe(0);
    expect(welcome.config).toEqual(DEFAULT_CONFIG);
    const state = await a.next("state");
    expect(state.connected).toEqual([true, false]);
    expect(state.match).toBeNull();
  });

  it("starts the countdown when the second player joins", async () => {
    const { a, b } = await startMatch(newRoom());
    expect((await b.next("welcome")).you).toBe(1);
    const state = await a.next("state", (m) => m.match !== null);
    expect(state.connected).toEqual([true, true]);
    // During the countdown each player sees only their own squads.
    expect(state.match?.phase).toBe("countdown");
    expect(state.match?.units).toHaveLength(DEFAULT_CONFIG.unitsPerPlayer);
    expect(state.match?.units.every((u) => u.owner === 0)).toBe(true);
  });

  it("treats room codes case-insensitively", async () => {
    const room = newRoom();
    const a = await join(room, player("a"));
    await a.next("welcome");
    const b = await join(room.toLowerCase(), player("b"));
    expect((await b.next("welcome")).you).toBe(1);
  });

  it("turns away a third player", async () => {
    const room = newRoom();
    await startMatch(room);
    const c = await join(room, player("c"));
    await c.next("room_full");
    expect(await c.waitUntilClosed()).toBe(4000);
    expect(c.messages.some((m) => m.type === "welcome")).toBe(false);
  });

  it("frees a seat when its player leaves before the match starts", async () => {
    const room = newRoom();
    const a = await join(room, player("a"));
    await a.next("welcome");
    await a.close();
    // The room may take a moment to process the close.
    const welcome = await retry(async () => {
      const b = await join(room, player("b"));
      const message = await b.next("welcome");
      if (message.you !== 0) await b.close();
      return message.you === 0 ? message : null;
    });
    expect(welcome.you).toBe(0);
  });
});

describe("reconnecting", () => {
  it("keeps the seat for a returning player and closes the old socket", async () => {
    const room = newRoom();
    const { a, b } = await startMatch(room);
    const again = await join(room, player("b"));
    expect((await again.next("welcome")).you).toBe(1);
    expect(await b.waitUntilClosed()).toBe(4001);
    const state = await again.next("state", (m) => m.match !== null);
    expect(state.connected).toEqual([true, true]);
    await a.next("state", (m) => m.connected[1]);
  });

  it("tells the other player when someone drops during a match, and lets them back in", async () => {
    const room = newRoom();
    const { a, b } = await startMatch(room);
    a.clear();
    await b.close();
    const dropped = await a.next("state", (m) => !m.connected[1]);
    expect(dropped.match).not.toBeNull();
    // Forget the states from before the drop, so only the rejoin can match below.
    a.clear();
    const back = await join(room, player("b"));
    expect((await back.next("welcome")).you).toBe(1);
    await a.next("state", (m) => m.connected[1]);
  });

  it(
    "makes a player who alone stays disconnected lose once the limit passes",
    async () => {
      const room = newRoom();
      const { a, b } = await startMatch(room);
      await b.close();
      const counting = await a.next("state", (m) => m.disconnectForfeit !== null);
      expect(counting.disconnectForfeit?.slot).toBe(1);
      expect(counting.disconnectForfeit?.remainingMs).toBeLessThanOrEqual(DEFAULT_CONFIG.disconnectForfeitMs);
      const over = await a.next(
        "state",
        (m) => m.match?.phase === "finished",
        DEFAULT_CONFIG.disconnectForfeitMs + 5_000,
      );
      expect(over.match?.winner).toBe(0);
      expect(over.match?.forfeitedBy).toBe(1);
      expect(over.disconnectForfeit).toBeNull();

      // Coming back afterwards shows them the result instead of a new match.
      const back = await join(room, player("b"));
      expect((await back.next("welcome")).you).toBe(1);
      const seen = await back.next("state");
      expect(seen.match?.phase).toBe("finished");
      expect(seen.match?.forfeitedBy).toBe(1);
    },
    DEFAULT_CONFIG.disconnectForfeitMs + 15_000,
  );

  it("keeps a running match for a while after everyone has left, so a reload can rejoin it", async () => {
    const room = newRoom();
    const { a, b } = await startMatch(room);
    await a.close();
    await b.close();
    const back = await join(room, player("b"));
    expect((await back.next("welcome")).you).toBe(1);
    const state = await back.next("state");
    expect(state.match).not.toBeNull();
    expect(state.connected).toEqual([false, true]);
  });

  it("starts empty again once the only person leaves before a match", async () => {
    const room = newRoom();
    const a = await join(room, player("a"));
    await a.next("welcome");
    await a.close();
    const c = await retry(async () => {
      const client = await join(room, player("c"));
      return (await client.first()).type === "welcome" ? client : null;
    });
    expect(await c.next("welcome")).toMatchObject({ you: 0 });
    expect((await c.next("state")).match).toBeNull();
  });
});

describe("messages", () => {
  it("rejects malformed messages and commands during the countdown", async () => {
    const { a } = await startMatch(newRoom());
    a.send("not json");
    expect((await a.next("rejected")).reason).toBe("bad_message");
    a.clear();
    a.send({ type: "command", command: { type: "move", unitId: "p0-u0", to: { x: 3, y: 3 } } });
    expect((await a.next("rejected")).reason).toBe("not_playing");
  });

  it("ignores a rematch vote before the match has finished", async () => {
    const { a } = await startMatch(newRoom());
    a.clear();
    a.send({ type: "rematch" });
    // Something the room always answers, to know the vote was handled.
    a.send("not json");
    await a.next("rejected");
    expect(a.messages.some((m) => m.type === "state" && m.rematchVotes[0])).toBe(false);
  });

  it(
    "applies valid commands once the match is playing and rejects the opponent's units",
    async () => {
      const { a, b } = await startMatch(newRoom());
      await a.next("state", (m) => m.match?.phase === "playing", DEFAULT_CONFIG.countdownMs + 5_000);
      a.send({ type: "command", command: { type: "move", unitId: "p0-u0", to: { x: 3, y: 3 } } });
      const moved = await b.next("state", (m) =>
        Boolean(m.match?.units.some((u) => u.id === "p0-u0" && u.target?.x === 3 && u.target.y === 3)),
      );
      expect(moved.match?.phase).toBe("playing");

      b.send({ type: "command", command: { type: "move", unitId: "p0-u1", to: { x: 3, y: 3 } } });
      expect((await b.next("rejected")).reason).toBe("not_your_unit");
      b.clear();
      b.send({ type: "command", command: { type: "placeWall", at: { x: 0, y: 0 }, orientation: "horizontal" } });
      expect((await b.next("rejected")).reason).toBe("home_zone");

      // Only the sender hears about a rejected command.
      await sleep(300);
      expect(a.messages.filter((m) => m.type === "rejected")).toEqual([]);
    },
    DEFAULT_CONFIG.countdownMs + 15_000,
  );

  it(
    "keeps where a ship goes after a delivery through a reload, and never tells the opponent",
    async () => {
      const room = newRoom();
      const { a, b } = await startMatch(room);
      const start = await a.next("state", (m) => m.match?.phase === "playing", DEFAULT_CONFIG.countdownMs + 5_000);
      const { x, y } = start.match!.packages[0]!;
      a.send({ type: "command", command: { type: "move", unitId: "p0-u0", to: { x, y } } });
      await a.next("state", (m) => ship(m)?.carrying === 1, 15 * DEFAULT_CONFIG.moveMsPerCell);
      a.send({ type: "command", command: { type: "move", unitId: "p0-u0", to: { x: 1, y: 0 } } });
      await a.next("state", (m) => ship(m)?.nextTarget?.x === 1);

      const again = await join(room, player("a"));
      const reloaded = await again.next("state");
      expect(ship(reloaded)).toMatchObject({ carrying: 1, nextTarget: { x: 1, y: 0 } });
      // The ship turned home without an order, and goes on by itself once it is there.
      await again.next("state", (m) => m.match?.players[0].score === 1, 10 * DEFAULT_CONFIG.moveMsPerCell);
      await again.next("state", (m) => ship(m)?.carrying === null && ship(m)?.target?.x === 1);

      const seenByB = b.messages.filter((m) => m.type === "state").map((m) => ship(m)?.nextTarget ?? null);
      expect(seenByB.length).toBeGreaterThan(0);
      expect(seenByB.every((next) => next === null)).toBe(true);
    },
    DEFAULT_CONFIG.countdownMs + 25_000,
  );

  it("uses the rules the first visitor asks for, and keeps them for the second", async () => {
    const room = newRoom();
    const a = await join(room, player("a"), { mode: "easy" });
    expect(await a.next("welcome")).toMatchObject({ mode: "easy", config: EASY_CONFIG });
    const b = await join(room, player("b"), { mode: "normal" });
    expect(await b.next("welcome")).toMatchObject({ mode: "easy", config: EASY_CONFIG });
    const state = await a.next("state", (m) => m.match?.phase === "countdown");
    expect(state.match!.units.filter((u) => u.owner === 0)).toHaveLength(1);
  });

  it("uses the normal rules when no mode is asked for", async () => {
    const a = await join(newRoom(), player("a"));
    expect(await a.next("welcome")).toMatchObject({ mode: "normal", config: DEFAULT_CONFIG });
  });

  it("starts a match against a bot opponent when the first visitor asks for one", async () => {
    const a = await join(newRoom(), player("a"), { opponent: "bot" });
    expect((await a.next("welcome")).you).toBe(0);
    await a.next("state", (m) => m.match?.phase === "countdown");
  });
});
