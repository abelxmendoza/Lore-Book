import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn(), onAuthStateChange: vi.fn() } },
  useAuth: () => ({ user: null, session: null, loading: false }),
  isSupabaseConfigured: () => false,
}));
vi.mock('../../routes/Demo', async () => {
  const { DiscoveryHub } = await import('./DiscoveryHub');
  return { default: () => <DiscoveryHub /> };
});
function CurrentPath() {
  return <p data-testid="path">{useLocation().pathname}</p>;
}

vi.mock('./DiscoveryLayout', () => ({
  DiscoveryLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('./DiscoveryOverview', () => ({ DiscoveryOverview: () => <p>overview</p> }));
vi.mock('./LifeStatsPanel', () => ({ LifeStatsPanel: () => <p>life stats panel</p> }));
vi.mock('./DiscoveryDevelopmentNotice', () => ({ DiscoveryDevelopmentNotice: () => null }));

import { clearDemoSession, enterDemoRuntime } from '../../lib/demoRuntime';
import { MOVED_DISCOVERY_PANELS } from '../../utils/navSections';
import { Router } from '../../pages/Router';
import { GuestProvider } from '../../contexts/GuestContext';
import { MockDataProvider } from '../../contexts/MockDataContext';
import { ReduxProvider } from '../../store/ReduxProvider';

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ReduxProvider>
        <MockDataProvider>
          <GuestProvider>
            <Router />
            <CurrentPath />
          </GuestProvider>
        </MockDataProvider>
      </ReduxProvider>
    </MemoryRouter>
  );
}

describe('Discovery Hub inside the demo', () => {
  beforeEach(() => enterDemoRuntime());
  afterEach(() => clearDemoSession());

  it('renders the overview', async () => {
    open('/demo/discovery');
    expect(await screen.findByText('overview', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('renders a panel', async () => {
    open('/demo/discovery/life-stats');
    expect(await screen.findByText('life stats panel', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it.each(Object.entries(MOVED_DISCOVERY_PANELS))('sends the old %s link to %s', async (segment, route) => {
    open(`/demo/discovery/${segment}`);
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`/demo${route}`), { timeout: 5000 });
  });
});
