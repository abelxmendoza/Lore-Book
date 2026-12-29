/**
 * Entity Resolution Engine Type Definitions
 */

export type EntityType = 'person' | 'place' | 'org' | 'event' | 'thing' | 'unknown';

export interface ExtractedEntity {
  raw: string;
  type: EntityType;
  memoryId: string;
  timestamp: string;
  userId?: string;
  /**
   * Extraction-guard disposition. 'confirm_queue' = phrase fragment
   * ("Assembly Integration", "Me"): type is 'unknown', never 'person',
   * and downstream must route it to the owner confirm queue instead
   * of minting a card. Absent = 'accept'.
   */
  disposition?: 'accept' | 'confirm_queue';
  /** Guard signal/reason when disposition is 'confirm_queue'. */
  guardReason?: string;
}

export interface ResolvedEntity {
  id: string;
  canonical: string;
  aliases: string[];
  type: EntityType;
  confidence: number;
  user_id?: string;
  created_at?: string;
  updated_at?: string;
}

export interface EntityMention {
  id?: string;
  user_id: string;
  entity_id: string;
  memory_id: string;
  raw_text: string;
  created_at?: string;
}

