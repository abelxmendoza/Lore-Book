import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { consumeAuthReturnPath } from '../../lib/authReturnPath';
import { MultiAiSection } from './MultiAiSection';

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock('../../lib/supabase', () => ({ useAuth: () => auth }));

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function open() {
  render(
    <MemoryRouter>
      <MultiAiSection />
      <Where />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Connect your AI/i }));
}

describe('MultiAiSection', () => {
  beforeEach(() => {
    sessionStorage.clear();
    auth.user = null;
  });

  it('presents AI connections as available now', () => {
    render(<MemoryRouter><MultiAiSection /></MemoryRouter>);
    expect(screen.queryByText(/coming soon|future feature/i)).not.toBeInTheDocument();
  });

  it('opens the connection guide for signed-in visitors', () => {
    auth.user = { id: 'u1' };
    open();
    expect(screen.getByText('/account?tab=integrations')).toBeInTheDocument();
  });

  it('signs visitors in first, then returns them to the guide', () => {
    open();
    expect(screen.getByText('/login')).toBeInTheDocument();
    expect(consumeAuthReturnPath()).toBe('/account?tab=integrations');
  });

  it('shows how to install the Claude Code and Muse plugins', () => {
    render(<MemoryRouter><MultiAiSection /></MemoryRouter>);
    expect(screen.getByText(/plugin install lorebook@lorebook/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Get the Muse plugin/i })).toHaveAttribute(
      'href',
      'https://github.com/abelxmendoza/Lore-Book/tree/main/plugins/muse',
    );
  });
});
