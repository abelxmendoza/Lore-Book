import { describe, expect, it } from 'vitest';
import { deriveProjectDisplayStatus } from './projectDisplayStatus';

const NOW = Date.parse('2026-12-22T00:00:00Z');

describe('deriveProjectDisplayStatus', () => {
  it('does not present ended employment as an active project', () => {
    const result = deriveProjectDisplayStatus(
      { name: 'New job at Vanguard Robotics', type: 'career', status: 'active' },
      [
        { company: 'Vanguard Robotics', isCurrent: false, endDate: '2026-07-31' },
        { company: 'MemoVault', isCurrent: true, endDate: null },
      ],
      NOW,
    );
    expect(result).toEqual({ status: 'completed', basis: 'employment_ended' });
  });

  it('keeps a current-employer career project active', () => {
    const result = deriveProjectDisplayStatus(
      { name: 'New job at MemoVault', type: 'career', status: 'active' },
      [{ company: 'MemoVault', isCurrent: true, endDate: null }],
      NOW,
    );
    expect(result.status).toBe('active');
  });

  it('past ended_at completes any project type', () => {
    expect(deriveProjectDisplayStatus(
      { name: 'Album', type: 'creative', status: 'active', ended_at: '2025-01-01' },
      [],
      NOW,
    )).toEqual({ status: 'completed', basis: 'ended_at' });
  });

  it('never overrides explicit terminal or paused statuses', () => {
    expect(deriveProjectDisplayStatus(
      { name: 'New job at Vanguard Robotics', type: 'career', status: 'abandoned' },
      [{ company: 'Vanguard Robotics', isCurrent: false, endDate: '2026-07-31' }],
      NOW,
    ).status).toBe('abandoned');
    expect(deriveProjectDisplayStatus(
      { name: 'Side build', type: 'software', status: 'paused' },
      [],
      NOW,
    ).status).toBe('paused');
  });

  it('non-career projects mentioning a former employer stay as stored', () => {
    expect(deriveProjectDisplayStatus(
      { name: 'Vanguard Robotics reunion video', type: 'creative', status: 'active' },
      [{ company: 'Vanguard Robotics', isCurrent: false, endDate: '2026-07-31' }],
      NOW,
    ).status).toBe('active');
  });
});
