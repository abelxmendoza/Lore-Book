import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchCareerSummary } from '../../api/career';
import { useDiscoverySummary } from '../../hooks/useDiscoverySummary';
import { fireEvent, render, screen } from '../../test/utils';

import { ReviewQueueCard } from './ReviewQueueCard';

const navigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('../../api/career', () => ({ fetchCareerSummary: vi.fn() }));
vi.mock('../../hooks/useDiscoverySummary', () => ({ useDiscoverySummary: vi.fn() }));

function mockCounts(proposals: number, unverifiedClaims: number) {
  vi.mocked(useDiscoverySummary).mockReturnValue({
    summary: {
      pendingProposals: proposals,
      openContradictions: 0,
      fadingMemories: 0,
      topInsight: null,
      currentChapter: null,
    },
    loading: false,
  });
  vi.mocked(fetchCareerSummary).mockResolvedValue({
    stats: { unverifiedClaims },
  } as Awaited<ReturnType<typeof fetchCareerSummary>>);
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

  it('shows the empty state when nothing is waiting', async () => {
    mockCounts(0, 0);
    render(<ReviewQueueCard />);

    expect(await screen.findByText(/Nothing waiting/)).toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-document-claims')).not.toBeInTheDocument();
    expect(screen.queryByTestId('review-queue-proposals')).not.toBeInTheDocument();
  });
});
