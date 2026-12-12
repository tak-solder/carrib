import { createTestHarness } from "wrangler";
import cloudflareConfig from "../../cloudflare.config";
import wranglerConfig from "../../wrangler.config";

export interface WorkerSettings {
  name: string;
  compatibilityDate: string;
  entrypoint: string;
  env?: Record<string, { type: string; [key: string]: unknown }>;
  exports?: Record<string, { type: string; [key: string]: unknown }>;
}

/**
 * Wrangler's test harness reads Wrangler configuration, not cloudflare.config.ts,
 * so this builds the equivalent inline config from the project's cf config.
 * Bindings it can't translate throw, so a new binding never goes missing in
 * the tests without anyone noticing.
 */
export function toWranglerConfig(worker: WorkerSettings, assetsDirectory: string) {
  const durableObjects: { name: string; class_name: string }[] = [];
  const d1Databases: { binding: string; database_name: string; database_id: string }[] = [];
  for (const [name, binding] of Object.entries(worker.env ?? {})) {
    if (binding.type === "durable-object" && (binding.worker === undefined || binding.worker === worker.name)) {
      durableObjects.push({ name, class_name: String(binding.exportName) });
    } else if (binding.type === "d1") {
      // Tests use a local database, so the name doubles as its local ID.
      const database = String(binding.name);
      d1Databases.push({ binding: name, database_name: database, database_id: database });
    } else {
      throw new Error(`test/worker/harness.ts can't translate binding ${name} (${binding.type}) yet; add it there.`);
    }
  }
  const sqliteClasses = Object.entries(worker.exports ?? {})
    .filter(([, value]) => value.type === "durable-object" && value.storage === "sqlite")
    .map(([name]) => name);
  return {
    name: worker.name,
    main: worker.entrypoint,
    compatibility_date: worker.compatibilityDate,
    assets: { directory: assetsDirectory },
    durable_objects: { bindings: durableObjects },
    d1_databases: d1Databases,
    migrations: [{ tag: "v1", new_sqlite_classes: sqliteClasses }],
  };
}

export function createServer() {
  const { worker } = cloudflareConfig as unknown as { worker: WorkerSettings };
  const { assetsDirectory } = wranglerConfig as { assetsDirectory: string };
  return createTestHarness({ workers: [{ config: toWranglerConfig(worker, assetsDirectory) }] });
}
