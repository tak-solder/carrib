import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "rules",
          include: ["test/*.test.ts"],
        },
      },
      {
        // Runs inside workerd with the Worker and Durable Object from cloudflare.config.ts.
        plugins: [cloudflareTest({ config: true })],
        test: {
          name: "worker",
          include: ["test/worker/**/*.test.ts"],
          testTimeout: 20_000,
        },
      },
    ],
  },
});
