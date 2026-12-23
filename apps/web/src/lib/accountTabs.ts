/**
 * Account Center tabs (2026-12-22 restructure: six tabs → three).
 *
 * Legacy ?tab= values from before the restructure keep working by mapping
 * onto the tab that absorbed them, so old links and the PR #606 route
 * redirects (/privacy, /settings/integrations, /subscription) never strand
 * anyone on a dead tab.
 */
export type AccountTab = 'profile' | 'connected' | 'memory';

export const ACCOUNT_TABS: readonly AccountTab[] = ['profile', 'connected', 'memory'];

const LEGACY_TAB_MAP: Record<string, AccountTab> = {
  // Absorbed into Profile (plan + billing lives there now).
  subscription: 'profile',
  billing: 'profile',
  // Absorbed into Connected AIs & Imports.
  integrations: 'connected',
  // Absorbed into Memory & Data. The old Privacy tab's toggles had no
  // consumers (see docs/legacy-code-map.md); its real controls — Living
  // Memory, export, delete — live here.
  privacy: 'memory',
  activity: 'memory',
  data: 'memory',
  export: 'memory',
};

export function resolveAccountTab(requested: string | null | undefined): AccountTab {
  if (!requested) return 'profile';
  if ((ACCOUNT_TABS as readonly string[]).includes(requested)) {
    return requested as AccountTab;
  }
  return LEGACY_TAB_MAP[requested] ?? 'profile';
}
