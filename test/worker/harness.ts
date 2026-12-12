import { createTestHarness } from "wrangler";
import cloudflareConfig from "../../cloudflare.config";
import wranglerConfig from "../../wrangler.config";

interface DurableObjectBinding {
  type: "durable-object";
  exportName: string;
}

interface DurableObjectExport {
  type: "durable-object";
  storage: "sqlite" | "legacy-kv";
}

interface WorkerSettings {
  name: string;
  compatibilityDate: string;
  entrypoint: string;
  env?: Record<string, { type: string }>;
  exports?: Record<string, { type: string }>;
}

/**
 * Wrangler's test harness reads Wrangler configuration, not cloudflare.config.ts,
 * so this builds the equivalent inline config from the project's cf config.
 */
function inlineConfig() {
  const { worker } = cloudflareConfig as unknown as { worker: WorkerSettings };
  const bindings = Object.entries(worker.env ?? {})
    .filter((entry): entry is [string, DurableObjectBinding] => entry[1].type === "durable-object")
    .map(([name, binding]) => ({ name, class_name: binding.exportName }));
  const sqliteClasses = Object.entries(worker.exports ?? {})
    .filter(([, value]) => value.type === "durable-object" && (value as DurableObjectExport).storage === "sqlite")
    .map(([name]) => name);
  return {
    name: worker.name,
    main: worker.entrypoint,
    compatibility_date: worker.compatibilityDate,
    assets: { directory: (wranglerConfig as { assetsDirectory: string }).assetsDirectory },
    durable_objects: { bindings },
    migrations: [{ tag: "v1", new_sqlite_classes: sqliteClasses }],
  };
}

export function createServer() {
  return createTestHarness({ workers: [{ config: inlineConfig() }] });
}
