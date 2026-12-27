import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { Wisp, WispEmoji, WISP_EMOJI } from './Wisp';

describe('Wisp', () => {
  it('renders the canonical labelled ghost by default', () => {
    render(<Wisp className="h-24 w-24" />);
    const wisp = screen.getByRole('img', { name: /Wisp the Lorekeeper/i });
    expect(wisp).toBeInTheDocument();
    expect(wisp).toHaveAttribute('data-wisp-mood', 'idle');
  });

  it('maps moods to product states', () => {
    const { rerender } = render(<Wisp mood="weaving" />);
    expect(screen.getByRole('img', { name: /weaving your lore/i })).toHaveAttribute(
      'data-wisp-mood',
      'weaving',
    );
    rerender(<Wisp mood="ready" />);
    expect(screen.getByRole('img', { name: /woven and ready/i })).toBeInTheDocument();
    rerender(<Wisp mood="lost" />);
    expect(screen.getByRole('img', { name: /not here/i })).toBeInTheDocument();
  });

  it('can be decorative when nearby text names Wisp', () => {
    const { container } = render(<Wisp labelled={false} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('can wear the logo face', () => {
    const { container } = render(<Wisp face="logo" />);
    expect(container.querySelector('[data-wisp-face="logo"]')).toBeInTheDocument();
    expect(container.querySelector('[data-wisp-face="kind"]')).not.toBeInTheDocument();
  });

  it('rains into and out of the book', () => {
    const { container, rerender } = render(<Wisp rain="in" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-wisp-rain', 'in');
    expect(svg).toHaveClass('wisp-rain-in');
    expect(container.querySelector('.wisp-rain')).toBeInTheDocument();
    rerender(<Wisp rain="out" />);
    expect(container.querySelector('svg')).toHaveClass('wisp-rain-out');
  });

  it('only rains while weaving when no entrance is asked for', () => {
    const { container, rerender } = render(<Wisp />);
    expect(container.querySelector('.wisp-rain')).not.toBeInTheDocument();
    rerender(<Wisp mood="weaving" />);
    expect(container.querySelector('.wisp-rain')).toBeInTheDocument();
  });

  it('offers a decorative ghost emoji for text surfaces', () => {
    const { container } = render(<p><WispEmoji /> Wisp keeps watch</p>);
    const emoji = container.querySelector('[data-wisp-emoji]');
    expect(WISP_EMOJI).toBe('👻');
    expect(emoji).toHaveTextContent('👻');
    expect(emoji).toHaveAttribute('aria-hidden', 'true');
  });

  it('drops the book for small marks', () => {
    const { container } = render(<Wisp book={false} />);
    expect(container.querySelector('.wisp-book')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveClass('wisp-no-book');
  });
});
