import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentHandoffsPanel } from './AgentHandoffsPanel';

const { fetchHandoffs } = vi.hoisted(() => ({ fetchHandoffs: vi.fn() }));
vi.mock('../../api/agentHandoffs', () => ({ fetchAgentHandoffs: fetchHandoffs }));

beforeEach(() => {
  fetchHandoffs.mockReset();
});

describe('AgentHandoffsPanel', () => {
  it('loads on request and shows the source and summary', async () => {
    fetchHandoffs.mockResolvedValue([{
      idempotency_key: 'example-1',
      agent: 'Test Agent',
      source_ref: 'test:handoff:1',
      summary: 'A synthetic project update.',
      created_at: '2026-12-28T12:00:00Z',
    }]);
    const user = userEvent.setup();
    render(<AgentHandoffsPanel />);
    expect(fetchHandoffs).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Review handoffs' }));
    await user.click(await screen.findByText(/Test Agent/));
    expect(screen.getByText('Source: test:handoff:1')).toBeVisible();
    expect(screen.getByText('A synthetic project update.')).toBeVisible();
  });

  it('offers a retry after an error and handles an empty result', async () => {
    fetchHandoffs.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<AgentHandoffsPanel />);
    await user.click(screen.getByRole('button', { name: 'Review handoffs' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load handoffs');
    await user.click(screen.getByRole('button', { name: 'Review handoffs' }));
    expect(await screen.findByText('No agent handoffs saved yet.')).toBeVisible();
  });
});
