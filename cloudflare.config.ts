import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "carrib",
    compatibilityDate: "2026-12-01",
    entrypoint,
    env: {
      MATCH_ROOM: bindings.durableObject({
        worker: "carrib",
        exportName: "MatchRoom",
      }),
    },
    exports: {
      // One Durable Object per room. The Workers Free plan only supports SQLite-backed classes.
      MatchRoom: exports.durableObject({
        storage: "sqlite",
      }),
    },
  },
});
