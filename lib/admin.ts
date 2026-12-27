// Admin authorization. Roles live in the database and are derived on sign-in
// (lib/auth.ts): a pitva-domain Google account is EVENT_ADMIN, everyone else is
// USER. SUPERADMIN is the one manual grant (set under /admin/users, or
// bootstrapped with `pnpm db:seed` / `pnpm db:admin <email>`).
//
//   SUPERADMIN  : full access: orders, all items, categories, users, reports,
//                 payouts, plus everything an event admin can do.
//   EVENT_ADMIN : events only: create / edit / hide events.
//   USER        : no admin access (parents never need to log in at all).

import { prisma } from '@/lib/prisma';

export type Role = 'USER' | 'EVENT_ADMIN' | 'SUPERADMIN';

/** Current role of a User row, or null when the user has never signed in. */
export async function getUserRole(email: string | null | undefined): Promise<Role | null> {
  if (!email) return null;
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  return (user?.role as Role) ?? null;
}

/** Can reach the admin area at all (event admin or superadmin). */
export function isEventAdmin(role: Role | null | undefined): boolean {
  return role === 'EVENT_ADMIN' || role === 'SUPERADMIN';
}

/** Full access to every admin screen and setting. */
export function isSuperAdmin(role: Role | null | undefined): boolean {
  return role === 'SUPERADMIN';
}

/**
 * The role a signing-in person should have, derived from their email domain.
 * A standing SUPERADMIN is preserved (never auto-downgraded); an address in the
 * configured Workspace domain (`GOOGLE_WORKSPACE_DOMAIN`, or the
 * `KAUPPA_DEV_DOMAIN` fallback in non-production) is an EVENT_ADMIN; everyone
 * else is a plain USER. The nightly Workspace sync (`lib/userSync.ts`) applies
 * the same derivation when it provisions a row.
 *
 * SECURITY: membership in that domain is the *entire* authorization boundary
 * for EVENT_ADMIN. An event admin is NOT scoped to events they created or own:
 * every event admin can view every event's registrant names, answers and
 * contact data, and administer all events. Adding a person to the Workspace
 * domain (or to the sync source) therefore grants access to all event
 * registrant PII, so only trusted staff accounts belong there. This is an
 * accepted organisation-level trust model, not per-event authorization.
 */
export function deriveRole(email: string, currentRole: Role | null): Role {
  if (currentRole === 'SUPERADMIN') return 'SUPERADMIN';
  const domain = (process.env.GOOGLE_WORKSPACE_DOMAIN || process.env.KAUPPA_DEV_DOMAIN || '')
    .trim()
    .toLowerCase();
  if (domain && email.trim().toLowerCase().endsWith(`@${domain}`)) return 'EVENT_ADMIN';
  return 'USER';
}

export function isDevLoginEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.KAUPPA_DEV_LOGIN === '1';
}
