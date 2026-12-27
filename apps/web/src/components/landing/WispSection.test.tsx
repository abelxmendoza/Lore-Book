import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { WispSection } from './WispSection';

describe('WispSection', () => {
  it('introduces Wisp as the soul/ghost mascot, not a chatbot', () => {
    render(<WispSection />);
    expect(screen.getByRole('heading', { name: /Wisp, the Lorekeeper/i })).toBeInTheDocument();
    expect(screen.getByText(/your soul in the machine/i)).toBeInTheDocument();
    expect(screen.getByText(/ghost of who you have been/i)).toBeInTheDocument();
    expect(screen.getByText(/not a chatbot pretending to be you/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Wisp the Lorekeeper/i })).toBeInTheDocument();
  });

  it('explains Wisp states so app appearances mean the same thing', () => {
    render(<WispSection />);
    expect(screen.getByText('Weaving')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Keeping watch')).toBeInTheDocument();
    expect(screen.getByText(/same Wisp in onboarding/i)).toBeInTheDocument();
    expect(document.querySelectorAll('[data-wisp-emoji]').length).toBeGreaterThan(0);
    document.querySelectorAll('[data-wisp-emoji]').forEach((el) => expect(el).toHaveAttribute('aria-hidden', 'true'));
  });
});
