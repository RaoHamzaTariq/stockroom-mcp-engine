/**
 * One place that reads company membership from D1, so every caller agrees on
 * the camelCase Better Auth columns (`organizationId`, `userId`) and on what
 * counts as an admin. Tenant resolution, background jobs and workflows all
 * re-check membership through here — never from a role captured earlier.
 */

export type Role = "owner" | "admin" | "member";

export interface Membership {
  orgId: string;
  role: Role;
  orgName?: string;
}

/**
 * Maps any stored role string to the three roles this product understands.
 * Unknown or missing roles degrade to "member" (least privilege) instead of
 * failing the request or silently granting more access.
 *
 * @param role - Raw role value from the `member` table.
 * @returns The normalized role.
 */
function normalizeRole(role: string): Role {
  return role === "owner" || role === "admin" ? role : "member";
}

/**
 * Reads the user's current role in one company, straight from D1.
 * Called on every request and before every consequential background action,
 * so a removal or demotion takes effect on the next call instead of the next
 * sign-in.
 *
 * @param db - The D1 database bound to the Worker.
 * @param userId - The authenticated user's ID.
 * @param orgId - The company to check membership in.
 * @returns The membership, or null when the user was removed from the company.
 */
export async function getMembership(
  db: D1Database,
  userId: string,
  orgId: string
): Promise<Membership | null> {
  const row = await db
    .prepare("SELECT role FROM member WHERE organizationId = ? AND userId = ?")
    .bind(orgId, userId)
    .first<{ role: string }>();
  return row ? { orgId, role: normalizeRole(row.role) } : null;
}

/**
 * Lists every company the user belongs to, joined with its display name.
 * Used by the sign-in picker and by the "choose a company" error, so the
 * client can show real names instead of opaque IDs.
 *
 * @param db - The D1 database bound to the Worker.
 * @param userId - The authenticated user's ID.
 * @returns All current memberships of that user.
 */
export async function listMemberships(
  db: D1Database,
  userId: string
): Promise<Membership[]> {
  const { results } = await db
    .prepare(
      `SELECT m.organizationId AS orgId, m.role AS role, o.name AS orgName
       FROM member m JOIN organization o ON o.id = m.organizationId
       WHERE m.userId = ?`
    )
    .bind(userId)
    .all<{ orgId: string; role: string; orgName: string }>();
  return results.map((r) => ({
    orgId: r.orgId,
    role: normalizeRole(r.role),
    orgName: r.orgName,
  }));
}

/**
 * The company this user chose at sign-in. Bearer tokens carry no session, so
 * this row is how a token resolves to one of several memberships. A saved
 * choice whose membership has since been revoked is ignored (returns null),
 * so removal still wins over an old preference.
 *
 * @param db - The D1 database bound to the Worker.
 * @param userId - The authenticated user's ID.
 * @returns The chosen company ID, or null if none is valid.
 */
export async function getActiveOrg(
  db: D1Database,
  userId: string
): Promise<string | null> {
  const row = await db
    .prepare("SELECT organizationId FROM user_active_org WHERE userId = ?")
    .bind(userId)
    .first<{ organizationId: string }>();
  if (!row) return null;
  const membership = await getMembership(db, userId, row.organizationId);
  return membership ? row.organizationId : null;
}

/**
 * Records the company chosen at sign-in (one row per user, upserted).
 * Written only by the signed-in user through /api/auth/active-org, never from
 * tool input, so a model cannot pick a company on the user's behalf.
 *
 * @param db - The D1 database bound to the Worker.
 * @param userId - The authenticated user's ID.
 * @param orgId - The company the user picked (already membership-checked).
 * @returns Resolves when the choice is stored.
 */
export async function setActiveOrg(
  db: D1Database,
  userId: string,
  orgId: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO user_active_org (userId, organizationId, updatedAt)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(userId) DO UPDATE SET
         organizationId = excluded.organizationId,
         updatedAt = datetime('now')`
    )
    .bind(userId, orgId)
    .run();
}

export interface CompanyMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

/**
 * Lists everyone in one company with their current role. Scoped to the
 * verified `orgId` (never tool input), so a caller only ever sees their own
 * company's members.
 *
 * @param db - The D1 database bound to the Worker.
 * @param orgId - The verified company ID.
 * @returns Members with display name, email and normalized role.
 */
export async function listCompanyMembers(
  db: D1Database,
  orgId: string
): Promise<CompanyMember[]> {
  const { results } = await db
    .prepare(
      `SELECT m.userId AS userId, m.role AS role, u.name AS name, u.email AS email
       FROM member m JOIN user u ON u.id = m.userId
       WHERE m.organizationId = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.name`
    )
    .bind(orgId)
    .all<{ userId: string; role: string; name: string; email: string }>();
  return results.map((r) => ({
    userId: r.userId,
    name: r.name,
    email: r.email,
    role: normalizeRole(r.role),
  }));
}
