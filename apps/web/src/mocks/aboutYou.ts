import type { AboutYouReport } from '../api/aboutYou';

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** Fictional sample for the public demo. */
export const MOCK_ABOUT_YOU: AboutYouReport = {
  generatedAt: daysAgo(0),
  topics: [
    {
      id: 'demo-topic-1', key: 'interest:music-production', label: 'Music production', type: 'interest',
      statedCount: 4, revealedCount: 21, dislikedCount: 0, alignmentLabel: 'aligned', trend: 0.08,
      sampleEvidence: [
        { signalType: 'revealed', source: 'journal', sourceId: 'demo-1', occurredAt: daysAgo(4), snippet: 'Worked on the second track until 3am and finally got the bridge right.' },
        { signalType: 'stated', source: 'chat', sourceId: 'demo-2', occurredAt: daysAgo(12), snippet: 'I want music to be the thing I do, not the thing I do after work.' },
      ],
    },
    {
      id: 'demo-topic-2', key: 'friends', label: 'Friends', type: 'value',
      statedCount: 1, revealedCount: 14, dislikedCount: 0, alignmentLabel: 'aligned', trend: 0,
      sampleEvidence: [
        { signalType: 'revealed', source: 'journal', sourceId: 'demo-3', occurredAt: daysAgo(6), snippet: 'Met Marcus and Jamie for dinner and stayed two hours longer than planned.' },
      ],
    },
    {
      id: 'demo-topic-3', key: 'fitness', label: 'Fitness', type: 'identity',
      statedCount: 9, revealedCount: 3, dislikedCount: 0, alignmentLabel: 'weakly_aligned', trend: -0.05,
      sampleEvidence: [
        { signalType: 'stated', source: 'chat', sourceId: 'demo-4', occurredAt: daysAgo(9), snippet: 'I need to get back to running before the winter.' },
        { signalType: 'revealed', source: 'journal', sourceId: 'demo-5', occurredAt: daysAgo(38), snippet: 'Ran the river loop with Jamie. Slow, but I went.' },
      ],
    },
  ],
  statements: [
    { id: 'demo-statement-1', kind: 'lesson', text: 'Hard conversations go better early', quote: 'I learned that waiting three weeks to say it made it twice as hard to say.' },
    { id: 'demo-statement-2', kind: 'behavior_change', text: 'Phone stays out of the studio', quote: 'I leave my phone in the kitchen now, and I finish things.' },
    { id: 'demo-statement-3', kind: 'intent', text: 'Release the EP in spring', quote: 'I am going to put the EP out in spring, even if it is only four songs.' },
  ],
  goals: [
    { id: 'demo-goal-1', title: 'Finish the music production EP', status: 'active', topic: { label: 'Music production', revealedCount: 21 } },
    { id: 'demo-goal-2', title: 'Run a half marathon', status: 'active', topic: null },
  ],
};
