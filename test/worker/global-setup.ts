import { execFileSync } from "node:child_process";

/** Workers Assets needs dist/client to exist before the Worker can start. */
export default function setup(): void {
  // Inherit the output so a failed client build shows its errors.
  execFileSync(process.execPath, ["scripts/build-client.mjs"], { stdio: "inherit" });
}
