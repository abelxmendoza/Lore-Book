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
});
