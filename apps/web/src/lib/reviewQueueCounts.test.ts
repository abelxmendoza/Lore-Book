import { describe, expect, it } from 'vitest';
import { countUnresolvedTimelineMemories } from './reviewQueueCounts';

describe('countUnresolvedTimelineMemories', () => {
  it('dedupes the same memory arriving as multiple rows, like the Timeline tray', () => {
    expect(
      countUnresolvedTimelineMemories([
        { title: 'Coffee with Jamie Park', body: 'Talked about the move' },
        { title: 'Coffee with Jamie Park!', body: 'Talked about the move.' },
        { title: 'Started at Vanguard Robotics', body: '' },
      ]),
    ).toBe(2);
  });

  it('treats missing items as zero', () => {
    expect(countUnresolvedTimelineMemories(undefined)).toBe(0);
    expect(countUnresolvedTimelineMemories(null)).toBe(0);
    expect(countUnresolvedTimelineMemories([])).toBe(0);
  });
});
