import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { lorebookAgentSetupPrompt } from '../../features/integrations/ConnectAiGuide';
import { AgentSetupSection } from './AgentSetupSection';

describe('AgentSetupSection', () => {
  it('shows the one-prompt heading, exact setup prompt, and llms.txt link', () => {
    render(<AgentSetupSection />);
    expect(screen.getByRole('heading', { name: /Connect your AI in one prompt/i })).toBeInTheDocument();
    expect(screen.getByText(lorebookAgentSetupPrompt())).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'llms.txt' })).toHaveAttribute('href', '/llms.txt');
  });

  it('copies the setup prompt', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<AgentSetupSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy setup prompt' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(lorebookAgentSetupPrompt()));
    expect(await screen.findByRole('button', { name: 'Copied setup prompt' })).toBeInTheDocument();
  });
});
