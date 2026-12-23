import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SwimlaneEraBands, type SwimlaneBand } from './SwimlaneEraBands';

const eraBand: SwimlaneBand = {
  id: 'era-college',
  label: 'College years',
  kind: 'era',
  x: 100,
  width: 400,
  selected: false,
};
const arcBand: SwimlaneBand = {
  id: 'arc-1',
  label: 'Career chapter',
  kind: 'arc',
  x: 150,
  width: 200,
  selected: true,
};

describe('SwimlaneEraBands', () => {
  it('renders era and arc bands as pressed-state buttons and reports selection', async () => {
    const user = userEvent.setup();
    const onSelectEra = vi.fn();
    const onSelectArc = vi.fn();
    render(
      <SwimlaneEraBands
        eraBands={[eraBand]}
        arcBands={[arcBand]}
        top={48}
        onSelectEra={onSelectEra}
        onSelectArc={onSelectArc}
      />,
    );

    const era = screen.getByRole('button', { name: 'Life era: College years' });
    const arc = screen.getByRole('button', { name: 'Arc: Career chapter (selected)' });
    expect(era).toHaveAttribute('aria-pressed', 'false');
    expect(arc).toHaveAttribute('aria-pressed', 'true');
    expect(era.style.left).toBe('100px');
    expect(era.style.width).toBe('400px');

    await user.click(era);
    expect(onSelectEra).toHaveBeenCalledWith('era-college');
    await user.click(arc);
    expect(onSelectArc).toHaveBeenCalledWith('arc-1');
  });

  it('keeps true width for narrow bands and hides the label instead of distorting', () => {
    render(
      <SwimlaneEraBands
        eraBands={[{ ...eraBand, width: 12 }]}
        arcBands={[]}
        top={48}
        onSelectEra={vi.fn()}
        onSelectArc={vi.fn()}
      />,
    );
    const era = screen.getByRole('button', { name: 'Life era: College years' });
    expect(era.style.width).toBe('12px');
    expect(era).toHaveAttribute('title', 'College years');
    expect(era.textContent).toBe('');
  });

  it('renders nothing when there are no bands', () => {
    const { container } = render(
      <SwimlaneEraBands
        eraBands={[]}
        arcBands={[]}
        top={48}
        onSelectEra={vi.fn()}
        onSelectArc={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
