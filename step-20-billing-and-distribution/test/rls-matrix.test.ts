import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;

describe("Step 06: RLS, Least-Privilege Role & Query Isolation", () => {
  it("every business query in sales-tools.ts filters by org_id", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/tools/sales-tools.ts"),
      "utf8"
    );
    expect(src).toContain("forTenant(env, authCtx");
    expect(src).toContain("org_id = $1");
  });

  it.skipIf(!databaseUrl)(
    "mcp_connector role has NOBYPASSRLS (rolbypassrls = false)",
    async () => {
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        const { rows } = await client.query(
          "SELECT rolbypassrls FROM pg_roles WHERE rolname = 'mcp_connector'"
        );
        expect(rows[0]?.rolbypassrls).toBe(false);
      } finally {
        await client.end();
      }
    }
  );

  it.skipIf(!databaseUrl)(
    "data matrix: org_a cannot read or write org_b rows, and unset tenant fails closed",
    async () => {
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      try {
        await client.query("BEGIN");
        // Unset tenant -> 0 rows
        const unsetRes = await client.query("SELECT * FROM public.orders");
        expect(unsetRes.rowCount).toBe(0);

        // Set tenant to org-b -> cannot see demo-org rows
        await client.query("SELECT set_config('app.tenant_id', 'org-b', true)");
        const orgBRes = await client.query(
          "SELECT * FROM public.orders WHERE org_id = 'demo-org'"
        );
        expect(orgBRes.rowCount).toBe(0);

        // Attempting to insert a row for demo-org while tenant is org-b fails WITH CHECK
        await expect(
          client.query(
            "INSERT INTO public.categories (org_id, category_id, name) VALUES ('demo-org', 'CAT-X', 'X')"
          )
        ).rejects.toThrow();

        await client.query("ROLLBACK");
      } finally {
        await client.end();
      }
    }
  );
});
