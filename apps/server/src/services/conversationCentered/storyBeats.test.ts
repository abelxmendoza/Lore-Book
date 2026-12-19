import { describe, expect, it } from 'vitest';

import {
  continueAboutPrompt,
  markStoryBeatDone,
  reconcileStoryBeats,
  setCurrentStoryBeat,
  shouldShowStoryBeats,
  tooSimilarToTitle,
} from './storyBeats';

describe('storyBeats', () => {
  it('skips labels that duplicate the thread title', () => {
    expect(tooSimilarToTitle('Leaving Vanguard', 'Leaving Vanguard Robotics')).toBe(true);
    expect(tooSimilarToTitle('Jamie wedding plans', 'Leaving Vanguard')).toBe(false);
  });

  it('derives multiple beats from episodes and themes without inventing text', () => {
    const beats = reconcileStoryBeats([], {
      title: 'Leaving Vanguard',
      episodes: ['Exit interview with Jeff', 'Packing the desk'],
      themes: ['Leaving Vanguard', 'career change'],
      open_loops: ['Ask Marcus about the handoff'],
    });

    expect(beats.map((beat) => beat.label)).toEqual(
      expect.arrayContaining(['Exit interview with Jeff', 'Packing the desk', 'career change']),
    );
    expect(beats.some((beat) => /leaving vanguard/i.test(beat.label))).toBe(false);
    expect(beats.filter((beat) => beat.status === 'current')).toHaveLength(1);
  });

  it('only shows the bar once the chat is long enough and has 2+ beats', () => {
    const beats = reconcileStoryBeats([], {
      episodes: ['Beat one', 'Beat two'],
    });
    expect(shouldShowStoryBeats(beats, 3)).toBe(false);
    expect(shouldShowStoryBeats(beats, 6)).toBe(true);
    expect(shouldShowStoryBeats(beats.slice(0, 1), 20)).toBe(false);
  });

  it('switches current beat and supports continue-about copy', () => {
    const beats = reconcileStoryBeats([], {
      episodes: ['Exit interview', 'Packing the desk'],
    });
    const second = beats.find((beat) => beat.status !== 'current')!;
    const switched = setCurrentStoryBeat(beats, second.id);
    expect(switched.find((beat) => beat.id === second.id)?.status).toBe('current');
    expect(switched.filter((beat) => beat.status === 'current')).toHaveLength(1);

    const done = markStoryBeatDone(switched, second.id);
    expect(done.find((beat) => beat.id === second.id)?.status).toBe('done');
    expect(continueAboutPrompt('Exit interview')).toBe(
      "Let's get back to the main story about Exit interview.",
    );
  });
});
