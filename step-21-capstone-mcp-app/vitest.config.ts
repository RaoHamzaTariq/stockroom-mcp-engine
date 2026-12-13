import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The test runner needs a Hyperdrive address to start. This placeholder is not a
// real database, and the unit tests never connect to it.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??=
  "postgres://unused:unused@127.0.0.1:5432/unused";

export default defineConfig({
  resolve: {
    alias: [{ find: /^pg$/, replacement: fileURLToPath(new URL("./test/pg-stub.ts", import.meta.url)) }],
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
