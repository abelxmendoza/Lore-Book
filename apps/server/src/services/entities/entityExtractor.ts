import { logger } from '../../logger';

import type { ExtractedEntity, EntityType } from './types';
import { classifyEntity } from './entityClassifier';
import { assessExtractionCandidate } from './extractionGuard';

function toLegacyEntityType(name: string, context: string): EntityType {
  const classification = classifyEntity(name, context);
  switch (classification.type) {
    case 'PERSON':
      return 'person';
    case 'PLACE':
    case 'LOCATION':
    case 'HOUSEHOLD':
      return 'place';
    case 'ORGANIZATION':
    case 'COMPANY':
    case 'GROUP':
    case 'FAMILY':
    case 'BRAND':
      return 'org';
    case 'EVENT':
      return 'event';
    case 'PRODUCT':
    case 'APP':
    case 'PROJECT':
    case 'SKILL':
    case 'PET':
    case 'VEHICLE':
    case 'MEDIA':
    case 'FOOD_DRINK':
      return 'thing';
    case 'UNKNOWN':
    case 'UNCLASSIFIED':
      return 'unknown';
  }
}

/**
 * Extracts entities from journal entries using rule-based patterns
 * For V1, we use simple regex patterns instead of compromise library
 */
export class EntityExtractor {
  /**
   * Extract entities from entries
   */
  extract(entries: any[]): ExtractedEntity[] {
    const out: ExtractedEntity[] = [];

    try {
      // Person patterns (names, pronouns, relationships)
      const personPatterns = [
        /\b([A-Z][a-z]+ [A-Z][a-z]+)\b/g, // Full names
        /\b(mom|dad|mother|father|brother|sister|friend|coach|boss|teacher)\b/gi,
        /\b([A-Z][a-z]+)\b/g, // Capitalized words (potential names)
        /\b([A-Z][a-z]+[A-Z][a-z]+)\b/g, // CamelCase compounds (AnySignal) — guard types org/unknown, never person by default
      ];

      // Place patterns
      const placePatterns = [
        /\b(in|at|to|from) ([A-Z][a-z]+(?: [A-Z][a-z]+)*)\b/g, // "in Los Angeles", "at Starbucks"
        /\b([A-Z][a-z]+ (?:Street|Avenue|Road|Park|Beach|City|State|Country))\b/g,
        /\b(LA|NYC|SF|NY|CA|TX|FL)\b/gi, // Common abbreviations
      ];

      // Organization patterns
      const orgPatterns = [
        /\b([A-Z][a-z]+ (?:Inc|LLC|Corp|Company|University|College|School|Hospital))\b/g,
        /\b(Google|Apple|Microsoft|Amazon|Facebook|Twitter|Instagram)\b/gi,
      ];

      // Event patterns
      const eventPatterns = [
        /\b(conference|meeting|wedding|birthday|party|event|festival|concert)\b/gi,
      ];

      for (const entry of entries) {
        const text = entry.content || entry.text || '';
        if (!text) continue;

        // Extract people
        for (const pattern of personPatterns) {
          const matches = text.matchAll(pattern);
          for (const match of matches) {
            const name = match[1] || match[0];
            if (name && name.length > 1) {
              // Extraction guard first: org/company context types 'org'
              // (never 'person'); phrase fragments go to the confirm
              // queue as 'unknown' instead of minting a person card.
              const guard = assessExtractionCandidate(name.trim(), text);
              const type: EntityType =
                guard.disposition === 'confirm_queue'
                  ? 'unknown'
                  : guard.suggestedType === 'organization'
                    ? 'org'
                    : toLegacyEntityType(name.trim(), text);
              out.push({
                raw: name.trim(),
                type,
                memoryId: entry.id,
                timestamp: entry.date || entry.created_at || entry.timestamp,
                userId: entry.user_id,
                disposition: guard.disposition,
                ...(guard.disposition === 'confirm_queue'
                  ? { guardReason: `${guard.signal}: ${guard.reason}` }
                  : {}),
              });
            }
          }
        }

        // Extract places
        for (const pattern of placePatterns) {
          const matches = text.matchAll(pattern);
          for (const match of matches) {
            const place = match[2] || match[1] || match[0];
            if (place && place.length > 1) {
              out.push({
                raw: place.trim(),
                type: 'place',
                memoryId: entry.id,
                timestamp: entry.date || entry.created_at || entry.timestamp,
                userId: entry.user_id,
              });
            }
          }
        }

        // Extract organizations
        for (const pattern of orgPatterns) {
          const matches = text.matchAll(pattern);
          for (const match of matches) {
            const org = match[1] || match[0];
            if (org && org.length > 1) {
              out.push({
                raw: org.trim(),
                type: 'org',
                memoryId: entry.id,
                timestamp: entry.date || entry.created_at || entry.timestamp,
                userId: entry.user_id,
              });
            }
          }
        }

        // Extract events
        for (const pattern of eventPatterns) {
          const matches = text.matchAll(pattern);
          for (const match of matches) {
            const event = match[0];
            if (event && event.length > 1) {
              out.push({
                raw: event.trim(),
                type: 'event',
                memoryId: entry.id,
                timestamp: entry.date || entry.created_at || entry.timestamp,
                userId: entry.user_id,
              });
            }
          }
        }
      }

      // Deduplicate within same entry by name (not name+type, which let
      // the same employer land once as 'person' and once as 'org').
      // A typed verdict beats 'unknown'/confirm-queue for the same name.
      const byKey = new Map<string, ExtractedEntity>();
      const rank = (e: ExtractedEntity) =>
        e.disposition === 'confirm_queue' ? 0 : e.type === 'unknown' ? 1 : 2;
      for (const e of out) {
        const key = `${e.memoryId}:${e.raw.toLowerCase()}`;
        const existing = byKey.get(key);
        if (!existing || rank(e) > rank(existing)) byKey.set(key, e);
      }
      const deduplicated = [...byKey.values()];

      logger.debug({ extracted: deduplicated.length, entries: entries.length }, 'Extracted entities');

      return deduplicated;
    } catch (error) {
      logger.error({ error }, 'Failed to extract entities');
      return [];
    }
  }
}

