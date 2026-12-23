import { describe, it, expect, vi, beforeEach } from 'vitest';
import { supabaseFromMock, makeSupabaseChain } from '../setup';
import { omegaMemoryService } from '../../src/services/omegaMemoryService';

describe('omegaMemoryService.promoteMentionIfNeeded — local entity mutation', () => {
  let updates: Array<Record<string, any>>;

  beforeEach(() => {
    updates = [];
    supabaseFromMock.mockImplementation(() => {
      const chain: any = makeSupabaseChain({ data: [], error: null });
      chain.update = (row: Record<string, any>) => {
        updates.push(row);
        return chain;
      };
      return chain;
    });
  });

  const promote = (entity: Record<string, any>) =>
    (omegaMemoryService as any).promoteMentionIfNeeded('user-1', entity);

  it('mutates mention_count and mention_status on the in-hand entity, not just the row', () => {
    const entity: Record<string, any> = {
      id: 'entity-1',
      primary_name: 'Jamie',
      mention_count: 1,
      mention_status: 'mentioned_only',
    };
    promote(entity);
    // Same-pass callers (character promotion) read these fields directly.
    expect(entity.mention_count).toBe(2);
    expect(entity.mention_status).toBe('confirmed');
    expect(updates).toContainEqual({ mention_count: 2, mention_status: 'confirmed' });
  });

  it('keeps counting on later mentions of an already-confirmed entity', () => {
    const entity: Record<string, any> = {
      id: 'entity-2',
      primary_name: 'Marcus',
      mention_count: 2,
      mention_status: 'confirmed',
    };
    promote(entity);
    expect(entity.mention_count).toBe(3);
    expect(entity.mention_status).toBe('confirmed');
  });

  it('defaults a missing count/status before incrementing', () => {
    const entity: Record<string, any> = { id: 'entity-3', primary_name: 'Alex' };
    promote(entity);
    expect(entity.mention_count).toBe(2);
    expect(entity.mention_status).toBe('mentioned_only');
  });
});
