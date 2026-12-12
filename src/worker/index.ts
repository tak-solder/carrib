import { ROOM_CODE_PATTERN } from "../shared/protocol";

export { MatchRoom } from "./match-room";

interface Env {
  MATCH_ROOM: DurableObjectNamespace;
}

const ROOM_SOCKET_PATH = /^\/api\/rooms\/([^/]+)\/ws$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Static files in dist/client are served by Workers Assets before this runs.
    const url = new URL(request.url);
    const match = ROOM_SOCKET_PATH.exec(url.pathname);
    if (match) {
      const code = match[1]!.toUpperCase();
      if (!ROOM_CODE_PATTERN.test(code)) return new Response("Invalid room code", { status: 400 });
      const stub = env.MATCH_ROOM.get(env.MATCH_ROOM.idFromName(code));
      return stub.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
