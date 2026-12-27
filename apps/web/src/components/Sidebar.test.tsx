import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '../test/utils';
import { Sidebar } from './Sidebar';
import { NAV_SECTIONS } from '../utils/navSections';

const { mockNavigate, demoRuntime, mockClearDemoSession, entityCounts } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  demoRuntime: { current: false },
  mockClearDemoSession: vi.fn(),
  entityCounts: {
    characters: 11,
    family: 12,
    romantic: 13,
    organizations: 14,
    locations: 15,
    events: 16,
    projects: 17,
    skills: 18,
    anchors: 19,
  },
}));

vi.mock('../hooks/useEntityCounts', () => ({
  useEntityCounts: () => entityCounts,
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useLocation: () => ({ pathname: '/chat', search: '' }),
  };
});

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
    },
  },
  useAuth: () => ({ user: { id: 'user-1' }, session: null, loading: false, signOut: vi.fn() }),
  isSupabaseConfigured: vi.fn().mockReturnValue(false),
  getConfigDebug: vi.fn().mockReturnValue({}),
}));

vi.mock('../hooks/useAccountAuthority', () => ({
  useAccountAuthority: () => ({ authority: null, loading: false, error: null, refresh: vi.fn() }),
}));

vi.mock('../contexts/GuestContext', () => ({
  GUEST_CHAT_LIMIT: 5,
  useGuest: () => ({
    isGuest: false,
    guestState: null,
    startGuestSession: vi.fn(),
    endGuestSession: vi.fn(),
    incrementChatMessage: vi.fn(() => false),
    canSendChatMessage: () => true,
  }),
}));

vi.mock('../middleware/roleGuard', () => ({
  canAccessAdmin: () => false,
}));

vi.mock('../lib/demoRuntime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/demoRuntime')>()),
  isDemoRuntimeActive: () => demoRuntime.current,
  clearDemoSession: mockClearDemoSession,
}));

describe('Sidebar', () => {
  const defaultProps = {
    activeSurface: 'chat' as const,
    onMobileDrawerClose: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    demoRuntime.current = false;
  });

  /** Desktop and mobile drawers both render the menu; read the first. */
  const menu = () => {
    const [desktop] = screen.getAllByTestId('sidebar-scroll');
    return within(desktop);
  };

  it('lists the eleven menu entries in order', () => {
    render(<Sidebar {...defaultProps} />);
    const entries = NAV_SECTIONS.map((section) => menu().getByTestId(`sidebar-${section.id}`));
    expect(entries.map((entry) => entry.querySelector('span')?.textContent)).toEqual([
      'Home', 'Chat', 'People', 'Places', 'Timeline', 'Projects & Skills',
      'LoreBooks', 'Files', 'Review', 'Connected AIs', 'Account',
    ]);
  });

  it('leaves Quests, Discovery Hub and Entities out of the menu', () => {
    render(<Sidebar {...defaultProps} />);
    for (const name of [/quests/i, /discovery/i, /entit/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('marks the entry that owns the open page', () => {
    render(<Sidebar {...defaultProps} activeSurface="family" />);
    expect(menu().getByTestId('sidebar-people')).toHaveAttribute('aria-current', 'page');
    expect(menu().getByTestId('sidebar-chat')).not.toHaveAttribute('aria-current');
  });

  it('locks the mobile drawer to vertical scrolling only', () => {
    render(<Sidebar {...defaultProps} isMobileDrawerOpen />);

    const drawer = screen.getByTestId('mobile-sidebar-drawer');
    expect(drawer).toHaveClass('overflow-x-hidden', 'overscroll-x-none', 'touch-pan-y');

    // Desktop + mobile instances both render SidebarContent; every vertical
    // scroller must explicitly suppress the computed x-axis auto overflow.
    for (const scroller of screen.getAllByTestId('sidebar-scroll')) {
      expect(scroller).toHaveClass('overflow-x-hidden', 'overflow-y-auto', 'max-w-full');
    }
  });

  it('shows the canonical counts', () => {
    render(<Sidebar {...defaultProps} />);
    expect(menu().getByTestId('sidebar-people')).toHaveTextContent('11');
    expect(menu().getByTestId('sidebar-places')).toHaveTextContent('15');
    expect(menu().getByTestId('sidebar-timeline')).toHaveTextContent('16');
    expect(menu().getByTestId('sidebar-work')).toHaveTextContent('17');
  });

  it('navigates and closes the mobile drawer', async () => {
    const user = userEvent.setup();
    render(<Sidebar {...defaultProps} />);
    await user.click(screen.getAllByTestId('sidebar-review')[1]); // the drawer's copy
    expect(mockNavigate).toHaveBeenCalledWith('/review');
    expect(defaultProps.onMobileDrawerClose).toHaveBeenCalled();
  });

  it('stays inside the demo, and leaves out the account pages it has no account for', async () => {
    demoRuntime.current = true;
    const user = userEvent.setup();
    render(<Sidebar {...defaultProps} />);
    await user.click(menu().getByTestId('sidebar-people'));
    expect(mockNavigate).toHaveBeenCalledWith('/demo/characters');
    expect(menu().queryByTestId('sidebar-connected')).not.toBeInTheDocument();
    expect(menu().queryByTestId('sidebar-account')).not.toBeInTheDocument();
  });

  it('clears the demo session before navigating to login when Exit is clicked', async () => {
    // Regression test: this button used to navigate to /login without
    // clearing the demo flag, so a subsequent real sign-in in the same tab
    // left isDemoRuntimeActive() stuck true — mixing demo state into the
    // authenticated (e.g. admin) session.
    demoRuntime.current = true;
    const user = userEvent.setup();
    render(<Sidebar {...defaultProps} />);

    const exitButton = screen.getByRole('button', { name: /^Exit$/i });
    await user.click(exitButton);

    expect(mockClearDemoSession).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });
});
