/**
 * Activation-funnel metrics — counts and enums only, never lore content.
 *
 * The funnel that decides whether LoreBook is a startup: a stranger imports
 * something real, previews it, connects one AI, and asks "What chapters of
 * my life do you know?". These events measure that path. By construction
 * they cannot carry lore: the sanitizer keeps only allowlisted enum values
 * and finite numbers, and drops every other key (text, titles, filenames,
 * emails, queries) before anything reaches analytics.
 */

import { analytics } from './monitoring';

export const ACTIVATION_EVENTS = [
  'activation_import_started',
  'activation_import_preview_ready',
  'activation_import_completed',
  'activation_import_failed',
  'activation_connect_started',
  'activation_chapters_prompt_copied',
  'activation_trust_proof_clicked',
  'activation_pricing_interest_clicked',
  'activation_mem_import_clicked',
] as const;

export type ActivationEvent = (typeof ACTIVATION_EVENTS)[number];

/** Import sources / file kinds — enums, never filenames or note titles. */
export const ACTIVATION_SOURCES = [
  'chatgpt',
  'claude',
  'email',
  'social',
  'spotify',
  'linkedin',
  'maps',
  'mem',
  'calendar',
  'photos',
  'notes',
  'github',
  'ticketmaster',
  'eventbrite',
  'meetup',
  'dice',
  'partiful',
  'posh',
  'plots',
  'luma',
  'fandango',
  'amc',
  'regal',
  'cinemark',
  'atom',
  'instagram-flyer',
  'facebook-events',
  'health',
  'messages',
  'youtube',
  'music',
  'travel',
  'own-content',
  'markdown',
  'paste',
  'zip',
  'json',
  'csv',
  'txt',
  'mbox',
  'other',
] as const;

export type ActivationSource = (typeof ACTIVATION_SOURCES)[number];

/** Landing proof/pricing targets — enums, never URLs with user data. */
export const ACTIVATION_TARGETS = [
  'privacy_policy',
  'terms',
  'llms_txt',
  'github',
  'demo',
  'login',
  'founding',
  'pro',
  'free',
  'mem_guide',
] as const;

export type ActivationTarget = (typeof ACTIVATION_TARGETS)[number];

export type ActivationProps = {
  source?: ActivationSource;
  target?: ActivationTarget;
  /** Counts only (entries, created, merged, failed, notes). */
  entryCount?: number;
  createdCount?: number;
  mergedCount?: number;
  failedCount?: number;
  noteCount?: number;
  durationMs?: number;
};

const COUNT_KEYS = [
  'entryCount',
  'createdCount',
  'mergedCount',
  'failedCount',
  'noteCount',
  'durationMs',
] as const;

/**
 * Keep only allowlisted enums and sane finite numbers. Anything else —
 * including any lore text a caller mistakenly passes — is dropped.
 */
export function sanitizeActivationProps(
  props: Record<string, unknown> | undefined,
): ActivationProps {
  const clean: ActivationProps = {};
  if (!props) return clean;
  if (
    typeof props.source === 'string' &&
    (ACTIVATION_SOURCES as readonly string[]).includes(props.source)
  ) {
    clean.source = props.source as ActivationSource;
  }
  if (
    typeof props.target === 'string' &&
    (ACTIVATION_TARGETS as readonly string[]).includes(props.target)
  ) {
    clean.target = props.target as ActivationTarget;
  }
  for (const key of COUNT_KEYS) {
    const value = props[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      clean[key] = Math.round(value);
    }
  }
  return clean;
}

type ActivationSink = (event: string, properties: Record<string, unknown>) => void;

/**
 * Fire one activation event through the existing analytics sink (PostHog
 * when configured; a no-op otherwise). Unknown event names are refused so
 * the funnel stays a closed, auditable set.
 */
export function trackActivation(
  event: ActivationEvent,
  props?: ActivationProps,
  sink: ActivationSink = (name, properties) => analytics.track(name, properties),
): void {
  if (!(ACTIVATION_EVENTS as readonly string[]).includes(event)) return;
  sink(event, { ...sanitizeActivationProps(props as Record<string, unknown> | undefined) });
}
