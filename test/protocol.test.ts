import { describe, expect, it } from "vitest";
import { PLAYER_ID_PATTERN, ROOM_CODE_PATTERN, parseClientMessage } from "../src/shared/protocol";

describe("parseClientMessage", () => {
  it("accepts a rematch vote and a move", () => {
    expect(parseClientMessage('{"type":"rematch"}')).toEqual({ type: "rematch" });
    expect(
      parseClientMessage('{"type":"command","command":{"type":"move","unitId":"p1-u2","to":{"x":0,"y":10}}}'),
    ).toEqual({
      type: "command",
      command: { type: "move", unitId: "p1-u2", to: { x: 0, y: 10 } },
    });
  });

  it("keeps whether a move is for right now", () => {
    for (const now of [true, false]) {
      const command = { type: "move", unitId: "p0-u0", to: { x: 3, y: 4 }, now };
      expect(parseClientMessage(JSON.stringify({ type: "command", command }))).toEqual({ type: "command", command });
    }
  });

  it("drops fields it does not know about", () => {
    const parsed = parseClientMessage(
      '{"type":"command","extra":1,"command":{"type":"placeWall","at":{"x":1,"y":2,"z":3},"orientation":"horizontal","owner":0}}',
    );
    expect(parsed).toEqual({
      type: "command",
      command: { type: "placeWall", at: { x: 1, y: 2 }, orientation: "horizontal" },
    });
  });

  it.each([
    ["an empty string", ""],
    ["null", "null"],
    ["a number", "42"],
    ["an array", "[]"],
    ["an unknown message type", '{"type":"chat","text":"hi"}'],
    ["a command without a body", '{"type":"command"}'],
    ["a null command", '{"type":"command","command":null}'],
    ["an unknown command", '{"type":"command","command":{"type":"teleport","at":{"x":1,"y":1}}}'],
    ["a move without a unit", '{"type":"command","command":{"type":"move","to":{"x":1,"y":1}}}'],
    ["a move with a numeric unit id", '{"type":"command","command":{"type":"move","unitId":3,"to":{"x":1,"y":1}}}'],
    [
      "a move with a `now` that is not true or false",
      '{"type":"command","command":{"type":"move","unitId":"p0-u0","to":{"x":1,"y":1},"now":"yes"}}',
    ],
    ["a cell given as a string", '{"type":"command","command":{"type":"move","unitId":"p0-u0","to":{"x":"1","y":1}}}'],
    ["a cell missing y", '{"type":"command","command":{"type":"move","unitId":"p0-u0","to":{"x":1}}}'],
    [
      "a fractional coordinate",
      '{"type":"command","command":{"type":"placeWall","at":{"x":1,"y":0.5},"orientation":"vertical"}}',
    ],
    [
      "an infinite coordinate",
      '{"type":"command","command":{"type":"placeWall","at":{"x":1e999,"y":0},"orientation":"vertical"}}',
    ],
    ["a wall without an orientation", '{"type":"command","command":{"type":"placeWall","at":{"x":1,"y":1}}}'],
    [
      "a wall with an unknown orientation",
      '{"type":"command","command":{"type":"placeWall","at":{"x":1,"y":1},"orientation":"diagonal"}}',
    ],
  ])("rejects %s", (_name, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });
});

describe("id patterns", () => {
  it("accepts 4 to 8 upper-case letters and digits as a room code", () => {
    expect(ROOM_CODE_PATTERN.test("AB12")).toBe(true);
    expect(ROOM_CODE_PATTERN.test("ABCD1234")).toBe(true);
    for (const bad of ["ABC", "ABCD12345", "abcd", "AB-C", "AB C1", ""]) {
      expect(ROOM_CODE_PATTERN.test(bad)).toBe(false);
    }
  });

  it("accepts 8 to 64 URL-safe characters as a player id", () => {
    expect(PLAYER_ID_PATTERN.test("abcd_EF-")).toBe(true);
    expect(PLAYER_ID_PATTERN.test("x".repeat(64))).toBe(true);
    for (const bad of ["short", "x".repeat(65), "has space1", "semi;colon", "slash/1234"]) {
      expect(PLAYER_ID_PATTERN.test(bad)).toBe(false);
    }
  });
});
