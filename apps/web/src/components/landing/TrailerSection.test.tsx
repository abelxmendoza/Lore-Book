import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { TRAILER_POSTER, TRAILER_SRC, TrailerSection } from './TrailerSection';

describe('TrailerSection', () => {
  it('offers the trailer click-to-play with a poster and no preload', () => {
    const { container } = render(<TrailerSection />);
    expect(screen.getByRole('heading', { name: /Your ghost in the machine/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Play the LoreBook trailer/i })).toBeInTheDocument();
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(video?.getAttribute('src')).toBe(TRAILER_SRC);
    expect(video?.getAttribute('poster')).toBe(TRAILER_POSTER);
    expect(video?.getAttribute('preload')).toBe('none');
    expect(screen.getByText(/What chapters of my life do you know/i)).toBeInTheDocument();
  });

  it('removes itself instead of showing a broken player when the asset is missing', () => {
    const { container } = render(<TrailerSection />);
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    fireEvent.error(video as HTMLVideoElement);
    expect(screen.queryByRole('heading', { name: /Your ghost in the machine/i })).toBeNull();
  });
});
