import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { render, screen, waitFor } from '../../test/utils';
import { fetchJson } from '../../lib/api';
import { RepairDuplicatesPanel, type RepairSummary } from './RepairDuplicatesPanel';

vi.mock('../../lib/api', () => ({ fetchJson: vi.fn() }));

const base: RepairSummary = {
  dryRun: true,
  journalScanned: 10,
  resolvedScanned: 8,
  journalDuplicateGroups: 2,
  journalArchived: 3,
  resolvedDuplicateGroups: 1,
  resolvedArchived: 1,
  precisionRepaired: 2,
  plannedRepaired: 1,
  chronologyIndexSynced: 0,
  journalBackfillError: null,
};

describe('RepairDuplicatesPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('dry-runs first, shows counts, repairs only after confirm', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({ success: true, summary: base })
      .mockResolvedValueOnce({ success: true, summary: { ...base, dryRun: false } });
    render(<RepairDuplicatesPanel />);

    await user.click(screen.getByRole('button', { name: /check for duplicate memories/i }));

    expect(await screen.findByText(/3 duplicate groups found/i)).toBeInTheDocument();
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson).toHaveBeenCalledWith(
      '/api/chronology/repair-dedupe',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ dry_run: true }) }),
    );

    await user.click(screen.getByRole('button', { name: /repair duplicate memories/i }));

    expect(await screen.findByText(/repair complete/i)).toBeInTheDocument();
    expect(fetchJson).toHaveBeenLastCalledWith(
      '/api/chronology/repair-dedupe',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({}) }),
    );
  });

  it('cancel after dry-run runs no repair', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson).mockResolvedValueOnce({ success: true, summary: base });
    render(<RepairDuplicatesPanel />);

    await user.click(screen.getByRole('button', { name: /check for duplicate memories/i }));
    await user.click(await screen.findByRole('button', { name: /cancel/i }));

    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /check for duplicate memories/i })).toBeInTheDocument();
  });

  it('zero findings needs no confirm', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson).mockResolvedValueOnce({
      success: true,
      summary: { ...base, journalDuplicateGroups: 0, journalArchived: 0, resolvedDuplicateGroups: 0, resolvedArchived: 0, precisionRepaired: 0, plannedRepaired: 0 },
    });
    render(<RepairDuplicatesPanel />);

    await user.click(screen.getByRole('button', { name: /check for duplicate memories/i }));

    expect(await screen.findByText(/no duplicates found/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /repair duplicate memories/i })).not.toBeInTheDocument();
  });

  it('shows an honest error and allows retry', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson).mockRejectedValueOnce(new Error('Network down'));
    render(<RepairDuplicatesPanel />);

    await user.click(screen.getByRole('button', { name: /check for duplicate memories/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/network down/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /check again/i })).toBeEnabled();
    });
  });
});
