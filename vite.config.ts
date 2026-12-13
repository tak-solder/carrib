import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// `cf build` and `cf dev` run Vite. Vite bundles the browser client from
// index.html into the Worker's static assets, and the Cloudflare plugin builds
// the Worker described in cloudflare.config.ts.
export default defineConfig({
  plugins: [cloudflare()],
  // Keep the port `cf dev` used before the move to Vite.
  server: { port: 8787 },
});
