import { describe, expect, it } from 'vitest';
import { ACCOUNT_TABS, resolveAccountTab } from './accountTabs';

describe('resolveAccountTab', () => {
  it('exposes exactly three tabs', () => {
    expect(ACCOUNT_TABS).toEqual(['profile', 'connected', 'memory']);
  });

  it('passes current tab values through', () => {
    expect(resolveAccountTab('profile')).toBe('profile');
    expect(resolveAccountTab('connected')).toBe('connected');
    expect(resolveAccountTab('memory')).toBe('memory');
  });

  it('maps every legacy six-tab value onto its absorbing tab', () => {
    expect(resolveAccountTab('subscription')).toBe('profile');
    expect(resolveAccountTab('integrations')).toBe('connected');
    expect(resolveAccountTab('privacy')).toBe('memory');
    expect(resolveAccountTab('activity')).toBe('memory');
    expect(resolveAccountTab('data')).toBe('memory');
  });

  it('defaults missing or unknown values to profile', () => {
    expect(resolveAccountTab(null)).toBe('profile');
    expect(resolveAccountTab(undefined)).toBe('profile');
    expect(resolveAccountTab('')).toBe('profile');
    expect(resolveAccountTab('nonsense')).toBe('profile');
  });
});
