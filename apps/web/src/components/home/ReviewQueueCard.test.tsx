import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchCareerSummary } from '../../api/career';
import { characterSuggestionsApi } from '../../api/entitySuggestions';
import { stitchedTimelineApi } from '../../api/stitchedTimeline';
import { useDiscoverySummary } from '../../hooks/useDiscoverySummary';
import { act, fireEvent, render, screen } from '../../test/utils';

import { ReviewQueueCard } from './ReviewQueueCard';

const navigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('../../api/career', () => ({ fetchCareerSummary: vi.fn() }));
vi.mock('../../api/entitySuggestions', () => ({
  characterSuggestionsApi: { list: vi.fn() },
}));
vi.mock('../../hooks/useDiscoverySummary', () => ({ useDiscoverySummary: vi.fn() }));
vi.mock('../../api/stitchedTimeline', () => ({
  stitchedTimelineApi: { get: vi.fn() },
}));

function mockCounts(proposals: number, unverifiedClaims: number, cardReviews = 0, timelineDateQueue = 0) {
  vi.mocked(useDiscoverySummary).mockReturnValue({
    summary: {
      pendingProposals: proposals,
      openContradictions: 0,
      fadingMemories: 0,
      topInsight: null,
      currentChapter: null,
    },
    loading: false,
    pendingProposalsLoading: false,
  });
  vi.mocked(fetchCareerSummary).mockResolvedValue({
    stats: { unverifiedClaims },
  } as Awaited<ReturnType<typeof fetchCareerSummary>>);
  vi.mocked(characterSuggestionsApi.list).mockResolvedValue({
    success: true,
    suggestions: [],
    cardReviewSuggestions: Array.from({ length: cardReviews }, (_, i) => ({
      id: `card-${i}`,
      characterId: `char-${i}`,
      name: `Person ${i}`,
      status: 'pending',
      reason: 'audit',
      reviewRound: 1,
      maxRounds: 2,
      source: 'card_audit' as const,
      context: '',
    })),
    count: 0,
  });
  vi.mocked(stitchedTimelineApi.get).mockResolvedValue({
    unresolved_items: Array.from({ length: timelineDateQueue }, (_, i) => ({
      id: `unresolved-${i}`,
      title: `Undated memory ${i}`,
      body: '',
    })),
  } as Awaited<ReturnType<typeof stitchedTimelineApi.get>>);
}

describe('ReviewQueueCard', () => {
  beforeEach(() => {
    navigate.mockClear();
  });

  it('routes document claims to Documents and proposals to Memory Review', async () => {
    mockCounts(3, 89);
    render(<ReviewQueueCard />);

    const claims = await screen.findByTestId('review-queue-document-claims');
    expect(claims).toHaveTextContent('89 unverified document claims');
    fireEvent.click(claims);
    expect(navigate).toHaveBeenCalledWith('/documents');

    const proposals = screen.getByTestId('review-queue-proposals');
    expect(proposals).toHaveTextContent('3 memory proposals');
    fireEvent.click(proposals);
    expect(navigate).toHaveBeenCalledWith('/discovery/memory-review');
    expect(screen.getByText('92 items waiting on you')).toBeInTheDocument();
  });

  it('shows only the source that has items waiting', async () => {
    mockCounts(0, 2);
    render(<ReviewQueueCard />);

    expect(await screen.findByTestId('review-queue-document-claims')).toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-proposals')).not.toBeInTheDocument();
  });

  it('counts character card reviews in the total and routes them to the Character Book', async () => {
    mockCounts(0, 0, 2);
    render(<ReviewQueueCard />);

    const cards = await screen.findByTestId('review-queue-character-cards');
    expect(cards).toHaveTextContent('2 character cards needing review');
    expect(screen.getByText('2 items waiting on you')).toBeInTheDocument();
    expect(screen.queryByText(/Nothing waiting/)).not.toBeInTheDocument();
    fireEvent.click(cards);
    expect(navigate).toHaveBeenCalledWith('/characters');
  });

  it('shows the empty state when nothing is waiting', async () => {
    mockCounts(0, 0);
    render(<ReviewQueueCard />);

    expect(await screen.findByText(/Nothing waiting/)).toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-document-claims')).not.toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-proposals')).not.toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-timeline-dates')).not.toBeInTheDocument();
  });

  it('counts the timeline date queue with the Timeline tray label and routes there', async () => {
    mockCounts(0, 0, 1, 16);
    render(<ReviewQueueCard />);

    const timeline = await screen.findByTestId('review-queue-timeline-dates');
    expect(timeline).toHaveTextContent('16 memories needing a date or review');
    expect(screen.getByTestId('review-queue-character-cards')).toHaveTextContent(
      '1 character card needing review',
    );
    expect(screen.getByText(/17 items waiting on you/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing waiting/)).not.toBeInTheDocument();
    fireEvent.click(timeline);
    expect(navigate).toHaveBeenCalledWith('/timeline');
    // Fresh read, never the shared GET cache.
    expect(stitchedTimelineApi.get).toHaveBeenCalledWith(
      { scope_type: 'global' },
      { cache: false },
    );
  });

  it('never says nothing waiting when a queue failed to load', async () => {
    mockCounts(0, 0);
    vi.mocked(stitchedTimelineApi.get).mockRejectedValue(new Error('timeline down'));
    render(<ReviewQueueCard />);

    expect(
      await screen.findByText(/Timeline date queue unavailable/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing waiting/)).not.toBeInTheDocument();
  });
});

describe('ReviewQueueCard — stable counts', () => {
  it('never shows a partial total that shifts as queues resolve', async () => {
    mockCounts(1, 0, 0, 4);
    let resolveTimeline: (
      value: Awaited<ReturnType<typeof stitchedTimelineApi.get>>,
    ) => void = () => undefined;
    vi.mocked(stitchedTimelineApi.get).mockReturnValue(
      new Promise((resolve) => { resolveTimeline = resolve; }) as ReturnType<
        typeof stitchedTimelineApi.get
      >,
    );
    render(<ReviewQueueCard />);

    // Proposals (1) are known, timeline (4) is not: no "1 item" flash.
    expect(await screen.findByText(/Loading review counts/)).toBeInTheDocument();
    expect(screen.queryByText(/1 item waiting/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-proposals')).not.toBeInTheDocument();

    await act(async () => {
      resolveTimeline({
        unresolved_items: Array.from({ length: 4 }, (_, i) => ({
          id: `unresolved-${i}`,
          title: `Undated memory ${i}`,
          body: '',
        })),
      } as Awaited<ReturnType<typeof stitchedTimelineApi.get>>);
    });
    expect(await screen.findByText('5 items waiting on you')).toBeInTheDocument();
  });
});
