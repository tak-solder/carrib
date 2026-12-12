import { describe, expect, it } from "vitest";
import { toWranglerConfig, type WorkerSettings } from "./harness";

const base: WorkerSettings = { name: "carrib", compatibilityDate: "2026-12-01", entrypoint: "src/worker/index.ts" };

describe("test harness config", () => {
  it("carries Durable Object and D1 bindings over", () => {
    const config = toWranglerConfig(
      {
        ...base,
        env: {
          ROOM: { type: "durable-object", worker: "carrib", exportName: "Room" },
          DB: { type: "d1", name: "carrib-db" },
        },
        exports: { Room: { type: "durable-object", storage: "sqlite" } },
      },
      "./dist/client",
    );
    expect(config.durable_objects.bindings).toEqual([{ name: "ROOM", class_name: "Room" }]);
    expect(config.d1_databases).toEqual([{ binding: "DB", database_name: "carrib-db", database_id: "carrib-db" }]);
    expect(config.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["Room"] }]);
  });

  it("refuses bindings it can't translate instead of dropping them", () => {
    expect(() => toWranglerConfig({ ...base, env: { CACHE: { type: "kv", name: "cache" } } }, "./dist/client")).toThrow(
      /CACHE \(kv\)/,
    );
  });
});
