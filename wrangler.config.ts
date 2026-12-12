import { defineWranglerConfig } from "wrangler/experimental-config";

// cf builds this project with the Wrangler bundler. Run `pnpm build:client` first.
export default defineWranglerConfig({
  assetsDirectory: "./dist/client",
});
