import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ConnectAiGuide, lorebookMcpUrl } from './ConnectAiGuide';

describe('lorebookMcpUrl', () => {
  it('uses the backend origin when it is a public URL', () => {
    expect(lorebookMcpUrl('https://api.example.com/')).toBe('https://api.example.com/mcp');
  });

  it('falls back to the production server for relative or local URLs', () => {
    expect(lorebookMcpUrl('')).toBe('https://lore-book-production.up.railway.app/mcp');
    expect(lorebookMcpUrl('http://localhost:4000')).toBe('https://lore-book-production.up.railway.app/mcp');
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
});
