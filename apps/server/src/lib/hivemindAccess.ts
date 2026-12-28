/**
 * Hivemind access policy — the single place that decides whether an account
 * can use Hivemind (the cross-agent workspace: checkpoints, shared agent
 * memories, milestones; REST at /api/hivemind and hivemind_* MCP tools).
 *
 * Hivemind ships as a LoreBook feature on the same account system, available
 * to every signed-in account who explicitly opts in. Consent is server-set
 * app_metadata.hivemind_opt_in (user toggles it via PUT /api/hivemind/consent;
 * user_metadata is never consulted). Revoking (false) overrides any grant.
 * Eligibility can be narrowed with one env var:
 *
 *   HIVEMIND_ACCESS=all         every signed-in account (default)
 *   HIVEMIND_ACCESS=privileged  owner + admin + developer
 *   HIVEMIND_ACCESS=founder     owner + admin
 *
 * Individual accounts (beta testers, a future paid plan) can be granted
 * access at any level with the server-set flag app_metadata.hivemind_access
 * = true. user_metadata is client-writable and is never consulted.
 */

import { config } from '../config';

import type { PlatformRole } from './accountAuthority';

export type HivemindAccessLevel = 'founder' | 'privileged' | 'all';

const ROLES_BY_LEVEL: Record<HivemindAccessLevel, ReadonlySet<PlatformRole> | 'all'> = {
  founder: new Set<PlatformRole>(['owner', 'admin']),
  privileged: new Set<PlatformRole>(['owner', 'admin', 'developer']),
  all: 'all',
};

export function hasHivemindGrant(appMetadata?: Record<string, unknown>): boolean {
  return appMetadata?.hivemind_access === true;
}

/** Explicit per-user consent. Undefined = never opted in = off. */
export function hivemindConsent(appMetadata?: Record<string, unknown>): 'opted_in'|'opted_out'|'never_asked' {
  if (appMetadata?.hivemind_opt_in === true) return 'opted_in';
  if (appMetadata?.hivemind_opt_in === false) return 'opted_out';
  return 'never_asked';
}

export function canUseHivemind(params: {
  role: PlatformRole;
  appMetadata?: Record<string, unknown>;
  level?: HivemindAccessLevel;
}): boolean {
  const level = params.level ?? config.hivemindAccess ?? 'all';
  const consent = hivemindConsent(params.appMetadata);
  if (consent === 'opted_out') return false; // revocation beats every grant
  // A server-set grant (beta/paid) is explicit enablement for that single
  // account: it bypasses the role-eligibility level (a standard account
  // granted at founder level is admitted) until revoked above.
  if (hasHivemindGrant(params.appMetadata)) return true;
  const allowed = ROLES_BY_LEVEL[level] ?? ROLES_BY_LEVEL.founder;
  const eligible = allowed === 'all' ? true : allowed.has(params.role);
  if (!eligible) return false;
  // Opt-in for all users: eligibility alone is not consent.
  return consent === 'opted_in';
}
