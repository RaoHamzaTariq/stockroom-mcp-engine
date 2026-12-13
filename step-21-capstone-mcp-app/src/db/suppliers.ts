import type { TenantContext } from "../auth/tenant";
import { forTenant } from "./db";
import { record } from "./audit";

/** A rule the caller can fix; its message is safe to show. */
export class SupplierError extends Error {}

export interface SupplierRow {
  id: string;
  name: string;
  contact_email: string | null;
  lead_time_days: number;
}

/**
 * Lists the company's suppliers, optionally filtered by name, newest first.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope; RLS limits rows to this company.
 * @param search - Optional case-insensitive name fragment.
 * @returns Supplier rows (id, name, contact email, lead time in days).
 */
export function listSuppliers(env: Env, tenant: TenantContext, search?: string) {
  return forTenant(env, tenant, async (client) => {
    const { rows } = await client.query<SupplierRow>(
      `SELECT id, name, contact_email, lead_time_days
       FROM suppliers
       WHERE ($1::text IS NULL OR name ILIKE '%' || $1 || '%')
       ORDER BY name
       LIMIT 100`,
      [search ?? null]
    );
    return rows;
  });
}

/**
 * Creates a supplier, or updates the one with the same name (upsert on the
 * company's unique name). Admin/owner only — enforced in the tool layer.
 *
 * @param env - Worker bindings (Hyperdrive → Neon).
 * @param tenant - Verified company scope.
 * @param input - Name, optional contact email, lead time in days.
 * @returns The saved supplier's id and name.
 * @throws {SupplierError} When the name is empty or lead time is out of range.
 */
export function saveSupplier(
  env: Env,
  tenant: TenantContext,
  input: { name: string; contactEmail?: string; leadTimeDays?: number }
) {
  const name = input.name.trim();
  if (!name) throw new SupplierError("Supplier name cannot be empty.");
  const leadTime = input.leadTimeDays ?? 7;
  if (leadTime < 0 || leadTime > 365) {
    throw new SupplierError("Lead time must be between 0 and 365 days.");
  }
  return forTenant(env, tenant, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO suppliers (org_id, name, contact_email, lead_time_days)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, name)
       DO UPDATE SET contact_email = EXCLUDED.contact_email,
                     lead_time_days = EXCLUDED.lead_time_days
       RETURNING id`,
      [tenant.orgId, name, input.contactEmail ?? null, leadTime]
    );
    await record(client, tenant, "supplier.saved", rows[0].id, { name });
    return { id: rows[0].id, name };
  });
}
