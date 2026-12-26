import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { McpAuditEntry } from '../../api/connectedApps';

const fetchMcpAuditLog = vi.fn<(limit?: number) => Promise<McpAuditEntry[]>>();

vi.mock('../../api/connectedApps', () => ({
  fetchMcpAuditLog: (limit?: number) => fetchMcpAuditLog(limit),
}));

import { PrivacySimplePanel } from './PrivacySimplePanel';
import { PRIVACY_CHECKLIST, humanizeToolName } from './privacyChecklist';

beforeEach(() => {
  fetchMcpAuditLog.mockReset();
  window.localStorage.clear();
});

describe('PrivacySimplePanel', () => {
  it('shows the simple honest copy and a training opt-out step per AI', async () => {
    fetchMcpAuditLog.mockResolvedValue([]);
    render(<PrivacySimplePanel />);

    expect(screen.getByText('Your lore. Your AIs. Your call.')).toBeInTheDocument();
    expect(screen.getByText(/Improve the model for everyone/)).toBeInTheDocument();
    expect(screen.getByText(/Help improve our AI models/)).toBeInTheDocument();
    expect(screen.getByText(/Grok & Third-party Collaborators/)).toBeInTheDocument();
    expect(screen.getByText(/may not offer a training opt-out/)).toBeInTheDocument();
    expect(
      await screen.findByText(/No AI has read or written your lore yet/)
    ).toBeInTheDocument();
    // Honest delete scope, no "private everywhere" claim.
    expect(screen.getByText(/cannot delete copies already shared/)).toBeInTheDocument();
  });

  it('checkmarks persist in this browser only', async () => {
    fetchMcpAuditLog.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<PrivacySimplePanel />);

    await user.click(screen.getByLabelText('Done: turn off training in ChatGPT'));
    expect(screen.getByText(`(1/${PRIVACY_CHECKLIST.length} done)`)).toBeInTheDocument();
    expect(window.localStorage.getItem('lorebook.privacyChecklist.done.v1')).toContain(
      '"chatgpt":true'
    );
  });

  it('lists audit entries as who did what, when', async () => {
    fetchMcpAuditLog.mockResolvedValue([
      {
        clientId: 'mcp_testclient',
        clientName: 'Test Agent',
        toolName: 'search_memories',
        status: 'ok',
        createdAt: '2026-12-25T20:00:00.000Z',
      },
      {
        clientId: 'mcp_testclient',
        clientName: 'Test Agent',
        toolName: 'ingest_story',
        status: 'denied',
        createdAt: '2026-12-25T20:01:00.000Z',
      },
    ]);
    render(<PrivacySimplePanel />);

    expect(await screen.findByText('Read lore')).toBeInTheDocument();
    expect(screen.getByText('Wrote lore')).toBeInTheDocument();
    expect(screen.getByText('denied')).toBeInTheDocument();
    expect(screen.getAllByText('Test Agent')).toHaveLength(2);
  });
});

describe('humanizeToolName', () => {
  it('maps known tools and prettifies unknown ones', () => {
    expect(humanizeToolName('search_memories')).toBe('Read lore');
    expect(humanizeToolName('some_new_tool')).toBe('Some new tool');
    expect(humanizeToolName('')).toBe('Used LoreBook');
  });
});
