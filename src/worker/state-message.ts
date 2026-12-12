import { toPublicState } from "../shared/game";
import type { ServerMessage } from "../shared/protocol";
import type { MatchState, PlayerIndex } from "../shared/types";

export type RoomStatus = Omit<Extract<ServerMessage, { type: "state" }>, "type" | "match">;

/**
 * The `state` message for each seat, already serialized. Each player gets
 * their own view: during the countdown it leaves out the opponent's units, so
 * neither side can read the other's placement from the wire.
 */
export function statePayloads(status: RoomStatus, match: MatchState | null): [string, string] {
  const forSeat = (slot: PlayerIndex): string => {
    const message: ServerMessage = {
      type: "state",
      ...status,
      match: match ? toPublicState(match, slot) : null,
    };
    return JSON.stringify(message);
  };
  return [forSeat(0), forSeat(1)];
}
