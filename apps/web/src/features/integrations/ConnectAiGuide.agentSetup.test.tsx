import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ConnectAiGuide, lorebookAgentSetupPrompt } from './ConnectAiGuide';

describe('lorebookAgentSetupPrompt', () => {
  it('names the MCP endpoint, approval page, and onboarding skill', () => {
    const prompt = lorebookAgentSetupPrompt('https://lore-book-production.up.railway.app/mcp');
    expect(prompt).toContain('https://lore-book-production.up.railway.app/mcp');
    expect(prompt).toContain('https://lorebookai.com/connect');
    expect(prompt).toContain('https://lorebookai.com/agent-onboarding/SKILL.md');
    expect(prompt).toContain('Never ask me for a password or token');
  });
});

describe('ConnectAiGuide agent setup', () => {
  it('offers the copyable setup prompt and agent-readable docs', () => {
    render(<ConnectAiGuide />);
    expect(screen.getByText(/paste this prompt into your AI/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy agent setup prompt' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'llms.txt' })).toHaveAttribute('href', '/llms.txt');
    expect(screen.getByRole('link', { name: 'llms-full.txt' })).toHaveAttribute(
      'href',
      '/llms-full.txt',
    );
    expect(screen.getByRole('link', { name: 'agent-onboarding/SKILL.md' })).toHaveAttribute(
      'href',
      '/agent-onboarding/SKILL.md',
    );
  });
});
