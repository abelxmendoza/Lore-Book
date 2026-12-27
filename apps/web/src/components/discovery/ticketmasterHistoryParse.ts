/**
 * Ticketmaster / Live Nation import — thin wrapper over the generic
 * event-platform parser (eventHistoryParse.ts), kept for the original
 * import:ticketmaster surface and tests.
 */

import {
  eventPlatformForFile,
  parseEventHistory,
  scrubEventFragment,
  type EventParseResult,
  type PlatformEvent,
} from './eventHistoryParse';

export type TicketmasterEvent = PlatformEvent;
export type TicketmasterParseResult = EventParseResult;
export const scrubTicketFragment = scrubEventFragment;

export function isTicketmasterFile(name: string, raw: string): boolean {
  return eventPlatformForFile(name, raw) === 'ticketmaster';
}

export function parseTicketmasterHistory(
  raw: string,
  today?: string,
): TicketmasterParseResult {
  return parseEventHistory(raw, 'ticketmaster', today);
}
