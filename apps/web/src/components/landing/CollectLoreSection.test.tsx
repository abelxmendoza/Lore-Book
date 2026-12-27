import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { CollectLoreSection } from './CollectLoreSection';

describe('CollectLoreSection', () => {
  it('covers socials, LinkedIn, Maps, playlists, handles, and eras honestly', () => {
    render(<CollectLoreSection />);
    expect(
      screen.getByRole('heading', { name: /Your life already left a trail/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Instagram, Facebook, Threads, X/i)).toBeInTheDocument();
    expect(screen.getByText(/No DMs/i)).toBeInTheDocument();
    expect(screen.getByText(/LinkedIn is your career chapter/i)).toBeInTheDocument();
    expect(screen.getByText(/Google Maps places, opt-in/i)).toBeInTheDocument();
    expect(screen.getByText(/no live tracking/i)).toBeInTheDocument();
    expect(screen.getByText(/Handles belong to people/i)).toBeInTheDocument();
    expect(screen.getByText(/What chapters of my life do you know/i)).toBeInTheDocument();
  });
});
