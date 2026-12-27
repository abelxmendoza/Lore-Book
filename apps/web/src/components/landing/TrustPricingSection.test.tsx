import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../lib/monitoring', () => ({ analytics: { track: vi.fn() } }));

import { TrustPricingSection } from './TrustPricingSection';

describe('TrustPricingSection', () => {
  it('shows checkable trust proof without invented compliance claims', () => {
    render(<TrustPricingSection />);
    expect(screen.getByRole('heading', { name: /Trust you can check/i })).toBeInTheDocument();
    expect(screen.getByText(/Who touched your lore/i)).toBeInTheDocument();
    expect(screen.getByText(/Export is never hostage/i)).toBeInTheDocument();
    expect(screen.getByText(/We do not claim SOC 2 or end-to-end encryption/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Privacy policy/i })).toHaveAttribute(
      'href',
      '/privacy-policy',
    );
    expect(screen.getByRole('link', { name: /llms\.txt/i })).toHaveAttribute('href', '/llms.txt');
  });

  it('presents founding pricing as planned, pay-after-magic, with no checkout', () => {
    render(<TrustPricingSection />);
    expect(screen.getByRole('heading', { name: /Pay after the magic/i })).toBeInTheDocument();
    expect(screen.getByText(/\$79\/yr or \$10\/mo/)).toBeInTheDocument();
    expect(screen.getByText(/This page takes no payment today/i)).toBeInTheDocument();
    expect(screen.getByText(/Canceling a subscription never deletes your account/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /checkout|buy|pay now/i })).toBeNull();
  });

  it('gives Mem refugees the deadline and the markdown import path', () => {
    render(<TrustPricingSection />);
    expect(
      screen.getByRole('heading', { name: /Coming from Mem\? Bring your chapters before January 15, 2027/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/import:mem/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Import your Mem notes/i })).toHaveAttribute(
      'href',
      '/login',
    );
  });
});
