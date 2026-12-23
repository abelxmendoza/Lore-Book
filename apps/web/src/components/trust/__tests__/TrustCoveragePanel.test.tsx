import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TrustCoveragePanel } from '../TrustCoveragePanel';
import { getMockTrustOverview } from '../../../mocks/trustOverview';

describe('TrustCoveragePanel', () => {
  it('renders lore coverage rollup with review queue', () => {
    const overview = getMockTrustOverview();

    render(
      <MemoryRouter>
        <TrustCoveragePanel overview={overview} demoMode />
      </MemoryRouter>
    );

    expect(screen.getByTestId('trust-coverage-panel')).toBeInTheDocument();
    expect(screen.getByText('Lore coverage')).toBeInTheDocument();
    // Coverage is presented as counts, never a percentage.
    const known = overview.state_totals.known ?? 0;
    const total = Object.values(overview.state_totals).reduce((sum, n) => sum + (n ?? 0), 0);
    expect(screen.getByText(`${known} of ${total}`)).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.getByText('Review next')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /review/i }).length).toBeGreaterThan(0);
  });
});
