import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';

// ── Mock heavy dependencies before component import ──────────────────────────

vi.mock('../lib/supabase', () => ({
  useAuth: vi.fn(() => ({ user: { id: 'user-123', email: 'test@example.com' }, loading: false })),
  supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) } },
  isSupabaseConfigured: () => true,
  getConfigDebug: () => ({}),
}));

vi.mock('../lib/api', () => ({
  fetchJson: vi.fn(),
}));

vi.mock('../api/whatChanged', () => ({
  fetchWhatChanged: vi.fn().mockResolvedValue({ summary: { hasChanges: false }, lines: [] }),
}));

vi.mock('../api/skills', () => ({
  skillsApi: {
    getSkills: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('../hooks/useQuests', () => ({
  useQuestBoard: vi.fn(() => ({
    data: null,
    isLoading: false,
    error: null,
  })),
}));

// Stub LivingBiographyCard to avoid its own fetch complexity
vi.mock('./biography/LivingBiographyCard', () => ({
  LivingBiographyCard: () => <div data-testid="living-biography-card">Biography Card</div>,
}));

vi.mock('../contexts/ChatThreadContext', () => ({
  useRecentChatThreads: vi.fn(() => []),
  useChatThreadContext: vi.fn(() => ({
    threadListState: { status: 'ready', error: null },
  })),
}));

// HomeScreen consumes demo-mode state via useShouldUseMockData → MockDataContext
vi.mock('../contexts/MockDataContext', () => ({
  useMockData: () => ({ useMockData: false }),
  getGlobalMockDataEnabled: () => false,
  getGlobalIsGuest: () => false,
  getIsUserLoggedIn: () => true,
  setGlobalMockDataEnabled: vi.fn(),
  subscribeToMockDataState: vi.fn(() => vi.fn()),
  MockDataProvider: ({ children }: { children?: React.ReactNode }) => children,
}));

vi.mock('../contexts/GuestContext', () => ({
  useGuest: () => ({ isGuest: false }),
}));

// Controls demo mode per-test (default: real mode)
vi.mock('../hooks/useDiscoverySummary', () => ({
  useDiscoverySummary: vi.fn(() => ({ summary: null, loading: false })),
}));

vi.mock('../hooks/useShouldUseMockData', () => ({
  useShouldUseMockData: vi.fn(() => false),
}));

import { HomeScreen } from './HomeScreen';

function wrap(ui: React.ReactElement) {
  return render(<BrowserRouter>{ui}</BrowserRouter>);
}

describe('HomeScreen', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    const { useChatThreadContext, useRecentChatThreads } = await import('../contexts/ChatThreadContext');
    vi.mocked(useRecentChatThreads).mockReturnValue([]);
    vi.mocked(useChatThreadContext).mockReturnValue({
      threadListState: { status: 'ready', error: null },
    } as never);
  });

  it('renders without crashing', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockResolvedValue({ characters: [] });

    const { container } = wrap(<HomeScreen />);
    await waitFor(() => {
      expect(container.innerHTML.length).toBeGreaterThan(0);
    });
  });

  it('leaves vertical scrolling to the app shell', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockResolvedValue({ characters: [] });

    const { container } = wrap(<HomeScreen />);
    const homeContent = container.firstElementChild;

    expect(homeContent).not.toHaveClass('overflow-y-auto');
  });

  it('shows a time-appropriate greeting', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockResolvedValue({ characters: [] });

    wrap(<HomeScreen />);
    await waitFor(() => {
      const greeting = screen.queryByText(/Good (morning|afternoon|evening)/i);
      expect(greeting).toBeInTheDocument();
    });
  });

  it('does not render the Ask LoreBook query panel', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockResolvedValue({ characters: [] });

    wrap(<HomeScreen />);
    await waitFor(() => {
      expect(screen.getByText(/Good (morning|afternoon|evening)/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('region', { name: 'Ask LoreBook' })).not.toBeInTheDocument();
    expect(screen.queryByText('Ask LoreBook')).not.toBeInTheDocument();
    expect(screen.queryByText(/What skills support my active quests/)).not.toBeInTheDocument();
  });

  it('renders the LivingBiographyCard section', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockResolvedValue({ characters: [] });

    wrap(<HomeScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('living-biography-card')).toBeInTheDocument();
    });
  });

  it('leads with connected AIs and one review queue, no ranking panels', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockResolvedValue({ apps: [], items: [], characters: [] });

    wrap(<HomeScreen />);
    await waitFor(() => {
      expect(screen.getByText(/Connected AIs/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Review queue/i)).toBeInTheDocument();
    expect(screen.queryByText(/Who matters most/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Working toward/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/How you're growing/i)).not.toBeInTheDocument();
    // Exactly one New chat CTA
    expect(screen.getAllByRole('button', { name: /new chat/i })).toHaveLength(1);
  });

  it('handles character fetch error gracefully', async () => {
    const { fetchJson } = await import('../lib/api');
    vi.mocked(fetchJson).mockRejectedValue(new Error('network error'));

    const { container } = wrap(<HomeScreen />);
    await waitFor(() => {
      // Should still render the page without crashing
      expect(container.innerHTML.length).toBeGreaterThan(0);
    });
  });

  it('links to integrations instead of embedding the full X panel', async () => {
    vi.mocked((await import('../lib/api')).fetchJson).mockResolvedValue({ apps: [] });
    wrap(<HomeScreen />);
    await waitFor(() => {
      expect(screen.getByText(/integrations live in Account/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('@demo_user')).not.toBeInTheDocument();
  });

  it('does not claim there are no conversations while the thread list is loading', async () => {
    const { useChatThreadContext, useRecentChatThreads } = await import('../contexts/ChatThreadContext');
    vi.mocked(useRecentChatThreads).mockReturnValue([]);
    vi.mocked(useChatThreadContext).mockReturnValue({
      threadListState: { status: 'loading', error: null },
    } as never);
    vi.mocked((await import('../lib/api')).fetchJson).mockResolvedValue({ characters: [] });

    wrap(<HomeScreen />);
    await waitFor(() => {
      expect(screen.getByText('Loading conversations…')).toBeInTheDocument();
    });
    expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
  });

  it('shows an unavailable state instead of empty when thread list fetch fails', async () => {
    const { useChatThreadContext, useRecentChatThreads } = await import('../contexts/ChatThreadContext');
    vi.mocked(useRecentChatThreads).mockReturnValue([]);
    vi.mocked(useChatThreadContext).mockReturnValue({
      threadListState: { status: 'error', error: 'Network unavailable' },
    } as never);
    vi.mocked((await import('../lib/api')).fetchJson).mockResolvedValue({ characters: [] });

    wrap(<HomeScreen />);
    await waitFor(() => {
      expect(screen.getByText('Conversations unavailable')).toBeInTheDocument();
    });
    expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
  });
});
