import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ConnectAiGuide, lorebookMcpUrl, lorebookOAuthEndpoints } from './ConnectAiGuide';

describe('lorebookMcpUrl', () => {
  it('uses the backend origin when it is a public URL', () => {
    expect(lorebookMcpUrl('https://api.example.com/')).toBe('https://api.example.com/mcp');
  });

  it('falls back to the production server for relative or local URLs', () => {
    expect(lorebookMcpUrl('')).toBe('https://lore-book-production.up.railway.app/mcp');
    expect(lorebookMcpUrl('http://localhost:4000')).toBe('https://lore-book-production.up.railway.app/mcp');
  });
});

describe('lorebookOAuthEndpoints', () => {
  it('matches the paths the server publishes in its OAuth metadata', () => {
    expect(lorebookOAuthEndpoints('https://api.example.com/').map((e) => e.url)).toEqual([
      'https://api.example.com/oauth/authorize',
      'https://api.example.com/oauth/token',
      'https://api.example.com/oauth/register',
      'https://api.example.com/oauth/revoke',
    ]);
  });

  it('falls back to the production server for relative or local URLs', () => {
    expect(lorebookOAuthEndpoints('http://localhost:4000')[0].url).toBe(
      'https://lore-book-production.up.railway.app/oauth/authorize',
    );
  });
});

describe('ConnectAiGuide', () => {
  it('shows the address and Claude steps first', () => {
    render(<ConnectAiGuide />);
    expect(screen.getByTestId('mcp-url').textContent).toMatch(/\/mcp$/);
    expect(screen.getByRole('tab', { name: 'Claude' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('link', { name: /Open Claude connectors/i })).toHaveAttribute(
      'href',
      'https://claude.ai/customize/connectors',
    );
  });

  it('shows the Claude Code command on its tab', async () => {
    const user = userEvent.setup();
    render(<ConnectAiGuide />);
    await user.click(screen.getByRole('tab', { name: 'Claude Code' }));
    expect(screen.getByText(/claude mcp add --transport http lorebook https:\/\/.+\/mcp/)).toBeInTheDocument();
  });

  it('shows the Gemini CLI command and auth step on its tab', async () => {
    const user = userEvent.setup();
    render(<ConnectAiGuide />);
    await user.click(screen.getByRole('tab', { name: 'Gemini' }));
    expect(screen.getByText(/gemini mcp add --transport http -s user lorebook https:\/\/.+\/mcp/)).toBeInTheDocument();
    expect(screen.getByText(/\/mcp auth lorebook/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Gemini command' })).toBeInTheDocument();
  });

  it('offers copyable OAuth endpoints for custom integrations', () => {
    render(<ConnectAiGuide />);
    expect(screen.getByText('Building your own integration?')).toBeInTheDocument();
    expect(screen.getByText(/\/oauth\/authorize$/)).toBeInTheDocument();
    expect(screen.getByText(/\/oauth\/token$/)).toBeInTheDocument();
    expect(screen.getByText(/\/oauth\/register$/)).toBeInTheDocument();
    expect(screen.getByText(/\/oauth\/revoke$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Authorize endpoint' })).toBeInTheDocument();
  });
});
