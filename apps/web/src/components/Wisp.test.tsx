import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { Wisp } from './Wisp';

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
});
