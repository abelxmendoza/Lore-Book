import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DevelopmentNotice } from './DevelopmentNotice';
import * as envConfig from '../config/env';
import {
  latestWhatsNewId,
  WHATS_NEW,
  WHATS_NEW_LEGACY_DISMISS_KEY,
  WHATS_NEW_SEEN_KEY,
  WHATS_NEW_TEST_SUPPRESS,
} from '../data/whatsNew';

vi.mock('../config/env', () => ({
  config: {
    dev: {
      showDevNotice: true,
    },
  },
}));

function renderNotice(path = '/home') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DevelopmentNotice />
    </MemoryRouter>,
  );
}

describe('DevelopmentNotice', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    (envConfig.config.dev as { showDevNotice: boolean }).showDevNotice = true;
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('shows a welcome for first-time visitors', () => {
    renderNotice();
    expect(screen.getByRole('heading', { name: /Welcome to LoreBook/i })).toBeInTheDocument();
    expect(screen.getByText(/early alpha/i)).toBeInTheDocument();
    expect(screen.getByText(/Hivemind is open to everyone/i)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeLessThanOrEqual(3);
  });

  it('does not show when disabled in config', () => {
    (envConfig.config.dev as { showDevNotice: boolean }).showDevNotice = false;
    const { container } = renderNotice();
    expect(container.firstChild).toBeNull();
  });

  it('stays out of the public demo', () => {
    sessionStorage.setItem('lk_demo_runtime', 'true');
    const { container } = renderNotice();
    sessionStorage.clear();
    expect(container.firstChild).toBeNull();
  });

  it('does not show after the latest update was seen', () => {
    localStorage.setItem(WHATS_NEW_SEEN_KEY, latestWhatsNewId());
    const { container } = renderNotice();
    expect(container.firstChild).toBeNull();
  });

  it('reopens for returning users who only dismissed the old notice', () => {
    localStorage.setItem(WHATS_NEW_LEGACY_DISMISS_KEY, 'true');
    renderNotice();
    expect(screen.getByRole('heading', { name: /What's new in LoreBook/i })).toBeInTheDocument();
    expect(screen.getByText(/New since your last visit/i)).toBeInTheDocument();
    expect(screen.getByText(/early alpha/i)).toBeInTheDocument();
  });

  it('reopens when a newer update ships', () => {
    localStorage.setItem(WHATS_NEW_SEEN_KEY, WHATS_NEW[1]?.id ?? '');
    renderNotice();
    expect(screen.getByRole('heading', { name: /What's new in LoreBook/i })).toBeInTheDocument();
    expect(screen.getByText('NEW')).toBeInTheDocument();
  });

  it('marks the latest update seen on continue', async () => {
    const user = userEvent.setup();
    renderNotice();
    await user.click(screen.getByRole('button', { name: /got it, continue to app/i }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: /Welcome to LoreBook/i })).not.toBeInTheDocument();
    });
    expect(localStorage.getItem(WHATS_NEW_SEEN_KEY)).toBe(latestWhatsNewId());
  });

  it.each(['/', '/features', '/lore', '/about', '/pricing', '/login'])(
    'never covers the public landing page at %s for first-time visitors',
    (path) => {
      const { container } = renderNotice(path);
      expect(container.firstChild).toBeNull();
      expect(screen.queryByRole('heading', { name: /Welcome to LoreBook/i })).not.toBeInTheDocument();
      // Not marked seen on the landing, so the welcome still greets them in-app.
      expect(localStorage.getItem(WHATS_NEW_SEEN_KEY)).toBeNull();
    },
  );

  it('lets automated tests suppress the modal', () => {
    localStorage.setItem(WHATS_NEW_SEEN_KEY, WHATS_NEW_TEST_SUPPRESS);
    const { container } = renderNotice();
    expect(container.firstChild).toBeNull();
  });
});
