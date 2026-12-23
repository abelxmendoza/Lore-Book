import { describe, expect, it, vi } from 'vitest';

vi.mock('../memoryService', () => ({ memoryService: { searchEntries: vi.fn() } }));
vi.mock('../supabaseClient', () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock('../timeline', () => ({ timelineEngine: {} }));

import { deriveAtomDomains } from './narrativeAtomBuilder';

describe('deriveAtomDomains', () => {
  it('classifies a mother moving in as family, not generic personal', () => {
    expect(deriveAtomDomains({ content: 'My mother Elena moved in this week.' })).toContain(
      'family',
    );
    expect(deriveAtomDomains({ content: 'Grandma moved in after the hospital.' })).toContain(
      'family',
    );
    expect(deriveAtomDomains({ content: 'Started living with my roommate Sam.' })).toContain(
      'family',
    );
  });

  it('still defaults unrelated entries to personal', () => {
    expect(deriveAtomDomains({ content: 'A quiet afternoon reading.' })).toEqual(['personal']);
  });
});
