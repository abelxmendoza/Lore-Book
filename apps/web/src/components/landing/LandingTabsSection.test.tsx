import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../lib/monitoring', () => ({ analytics: { track: vi.fn() } }));

import { LandingTabsSection } from './LandingTabsSection';

describe('LandingTabsSection', () => {
  it('shows Wisp guiding six tabs, starting on How it works', () => {
    render(<LandingTabsSection />);
    for (const label of ['How it works', 'Import', 'Connected AIs', 'Eras', 'Trust', 'Pricing']) {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('tab', { name: 'How it works' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Wisp, the Lorekeeper/i)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic demo entry/i)).toBeInTheDocument();
    // Vision arc, honestly labeled: collect, weave, print (PDF), carry.
    expect(screen.getByText(/Collect\. Weave\. Print\. Carry\./i)).toBeInTheDocument();
    expect(screen.getByText(/Print biography/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Print it, carry it/i }));
    expect(screen.getByText(/does not print or ship a physical book/i)).toBeInTheDocument();
  });

  it('switches panels with synthetic mini demos', () => {
    render(<LandingTabsSection />);

    fireEvent.click(screen.getByRole('tab', { name: 'Import' }));
    expect(screen.getByText(/nothing imported in this demo/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Claude$/i }));
    expect(screen.getByText(/import:claude/i)).toBeInTheDocument();
    expect(screen.getByText(/not yet tested against a real Claude export/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Mem notes/i }));
    expect(screen.getByText(/import:mem/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Connected AIs' }));
    expect(screen.getByText(/toggling here connects nothing/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy setup prompt/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Eras' }));
    expect(screen.getByText(/What chapters of my life do you know/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Trust' }));
    expect(screen.getByText(/Who touched your lore/i)).toBeInTheDocument();
    expect(screen.getByText(/We do not claim SOC 2 or end-to-end encryption/i)).toBeInTheDocument();
  });

  it('presents pricing as proposal only, with no checkout and no invented caps', () => {
    render(<LandingTabsSection />);
    fireEvent.click(screen.getByRole('tab', { name: 'Pricing' }));
    expect(screen.getByText(/\$79\/yr or \$10\/mo/)).toBeInTheDocument();
    expect(screen.getByText(/This page takes no payment today/i)).toBeInTheDocument();
    expect(screen.getByText(/Usage caps are not decided yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/ingestions\/mo|connected AIs, read-only|unlimited/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /checkout|buy|pay now/i })).toBeNull();
  });
});
