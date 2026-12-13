import pg, { type PoolClient } from "pg";
export type DbClient = PoolClient;
import type { TenantContext } from "../auth/tenant";

/** Every company shares one database; row-level security keeps them apart. */
export function getConnectionString(env: Env): string {
  const conn = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!conn) {
    throw new Error("No database connection string configured (HYPERDRIVE or DATABASE_URL).");
  }
  return conn;
}

export async function withNeonClient<T>(
  connectionString: string,
  fn: (client: pg.Client) => Promise<T>
): Promise<T> {
  const client = new pg.Client({ connectionString });
  client.on("error", (err) => {
    console.error("Neon pg.Client error:", err.message);
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Runs a callback inside a transaction with `app.tenant_id` set to `tenant.orgId`
 * for this transaction only (`is_local = true`). Fails closed if `orgId` is missing.
 */
export async function forTenant<T>(
  env: Env,
  tenant: Pick<TenantContext, "orgId" | "tier">,
  fn: (client: pg.Client) => Promise<T>
): Promise<T> {
  if (!tenant.orgId) {
    throw new Error("Missing tenant orgId in tenant context.");
  }
  return withNeonClient(getConnectionString(env), async (client) => {
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [
        tenant.orgId,
      ]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}
