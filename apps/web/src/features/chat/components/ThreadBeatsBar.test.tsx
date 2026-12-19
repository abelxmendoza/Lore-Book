import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ThreadBeatsBar } from './ThreadBeatsBar';

const mocks = vi.hoisted(() => ({
  patchThreadStoryBeat: vi.fn(),
  reload: vi.fn(),
}));

let summaryData: {
  storyBeats: Array<{
    id: string;
    label: string;
    status: 'current' | 'open' | 'done';
    source: 'theme' | 'episode' | 'open_loop' | 'user';
    created_at: string;
  }>;
  showStoryBeats: boolean;
} | null = null;

vi.mock('../hooks/useThreadSummary', () => ({
  useThreadSummary: () => ({
    data: summaryData
      ? {
          success: true,
          summary: {
            short: null,
            medium: null,
            long: null,
            version: 1,
            messageCount: 8,
            people: [],
            places: [],
            themes: [],
          },
          continuity: '',
          recallText: '',
          ...summaryData,
        }
      : null,
    loading: false,
    refreshing: false,
    error: null,
    reload: mocks.reload,
    refresh: vi.fn(),
  }),
}));

vi.mock('../../../api/threadSummary', async () => {
  const actual = await vi.importActual<typeof import('../../../api/threadSummary')>(
    '../../../api/threadSummary',
  );
  return {
    ...actual,
    patchThreadStoryBeat: mocks.patchThreadStoryBeat,
  };
});

describe('ThreadBeatsBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    summaryData = {
      showStoryBeats: true,
      storyBeats: [
        {
          id: 'episode:exit-interview',
          label: 'Exit interview',
          status: 'current',
          source: 'episode',
          created_at: '2026-09-01T00:00:00.000Z',
        },
        {
          id: 'episode:packing-desk',
          label: 'Packing the desk',
          status: 'open',
          source: 'episode',
          created_at: '2026-09-01T00:00:01.000Z',
        },
      ],
    };
  });

  it('hides when the chat is still short', () => {
    const { container } = render(
      <ThreadBeatsBar threadId="t1" messageCount={3} onContinueAbout={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('lets the user jump back to the current beat', async () => {
    const onContinueAbout = vi.fn();
    render(
      <ThreadBeatsBar threadId="t1" messageCount={8} onContinueAbout={onContinueAbout} />,
    );

    expect(screen.getByTestId('thread-beats-bar')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('story-beat-continue'));
    expect(onContinueAbout).toHaveBeenCalledWith(
      "Let's get back to the main story about Exit interview.",
    );
  });

  it('can switch the current beat', async () => {
    mocks.patchThreadStoryBeat.mockResolvedValue({
      success: true,
      storyBeats: [
        {
          id: 'episode:exit-interview',
          label: 'Exit interview',
          status: 'open',
          source: 'episode',
          created_at: '2026-09-01T00:00:00.000Z',
        },
        {
          id: 'episode:packing-desk',
          label: 'Packing the desk',
          status: 'current',
          source: 'episode',
          created_at: '2026-09-01T00:00:01.000Z',
        },
      ],
      showStoryBeats: true,
      continueAbout: "Let's get back to the main story about Packing the desk.",
    });

    render(<ThreadBeatsBar threadId="t1" messageCount={8} />);
    await userEvent.click(screen.getByTestId('story-beat-episode:packing-desk'));
    expect(mocks.patchThreadStoryBeat).toHaveBeenCalledWith('t1', {
      action: 'set_current',
      beatId: 'episode:packing-desk',
    });
  });
});
