// Bundles the browser client into dist/client, which Workers Assets serves.
// Usage: node scripts/build-client.mjs [--watch]
import { cp, mkdir } from "node:fs/promises";
import * as esbuild from "esbuild";

const outdir = "dist/client";
const watch = process.argv.includes("--watch");

await mkdir(outdir, { recursive: true });
await cp("client", outdir, { recursive: true });

const options = {
  entryPoints: ["src/client/main.ts"],
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: true,
  outfile: `${outdir}/app.js`,
  logLevel: "info",
};

if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  await esbuild.build(options);
}
