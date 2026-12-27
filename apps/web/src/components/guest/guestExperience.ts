import type { GuestState } from '../../contexts/GuestContext';
import { GUEST_CHAT_LIMIT } from '../../contexts/GuestContext';

export type GuestUsage = {
  limit: number;
  used: number;
  remaining: number;
  limitReached: boolean;
  percentUsed: number;
};

export function getGuestUsage(guestState: GuestState | null | undefined): GuestUsage {
  const limit = guestState?.chatLimit ?? GUEST_CHAT_LIMIT;
  const used = guestState?.chatMessagesUsed ?? 0;
  const remaining = Math.max(0, limit - used);
  return {
    limit,
    used,
    remaining,
    limitReached: remaining <= 0,
    percentUsed: limit > 0 ? Math.min(100, (used / limit) * 100) : 0,
  };
}

export const GUEST_SESSION_FEATURES = [
  'Simulated preview chat — replies are scripted, not live AI',
  'Basic on-device name & place spotting (it can be wrong — check Characters)',
  'Temporary characters, memories & locations, in this browser only',
  'Export this guest session as JSON from here',
] as const;

export const GUEST_UNLOCK_FEATURES = [
  'Live AI chat with persistent memory',
  'Save conversations across devices',
  'Dashboard Insights, People, Themes & Timeline (unavailable as guest)',
  'Full timeline, characters, and lore book',
] as const;
