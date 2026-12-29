import { describe, expect, it } from 'vitest';

import { effectiveCharacterStatus } from './characterLifecycle';

describe('effectiveCharacterStatus — sweep approvals reflect in People', () => {
  it('keeps an active person active', () => {
    expect(effectiveCharacterStatus('active', {})).toBe('active');
    expect(effectiveCharacterStatus(null, null)).toBe('active');
    expect(effectiveCharacterStatus('active', { entity_type: 'person' })).toBe('active');
  });

  it('reflects a metadata-only archive approval', () => {
    expect(effectiveCharacterStatus('active', { archived: true })).toBe('archived');
    expect(
      effectiveCharacterStatus('active', { lifecycle_status: 'archived' }),
    ).toBe('archived');
  });

  it('reflects a metadata-only retype approval as reclassified', () => {
    expect(
      effectiveCharacterStatus('active', { entity_type: 'organization' }),
    ).toBe('reclassified');
  });

  it('stored terminal statuses win', () => {
    expect(effectiveCharacterStatus('archived', {})).toBe('archived');
    expect(effectiveCharacterStatus('reclassified', {})).toBe('reclassified');
    expect(
      effectiveCharacterStatus('pending_deletion', { entity_type: 'organization' }),
    ).toBe('pending_deletion');
  });
});
