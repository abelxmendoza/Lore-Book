import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { render, screen, waitFor } from '../../test/utils';
import { fetchJson } from '../../lib/api';
import { FixImportDatesPanel, type FixImportDatesResult } from './FixImportDatesPanel';

vi.mock('../../lib/api', () => ({ fetchJson: vi.fn() }));

const preview: FixImportDatesResult = {
  dryRun: true,
  scanned: 37,
  candidates: [
    { id: 'a', occurredAt: '2022-01-01T00:00:00.000Z' },
    { id: 'b', occurredAt: '2026-01-01T00:00:00.000Z' },
  ],
  updated: 0,
  enqueued: 0,
  failures: [],
};

describe('FixImportDatesPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('dry-runs first, shows count and years, fixes only after confirm', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({ success: true, ...preview })
      .mockResolvedValueOnce({ success: true, ...preview, dryRun: false, updated: 2, enqueued: 2 });
    render(<FixImportDatesPanel />);

    await user.click(screen.getByRole('button', { name: /check import dates/i }));

    expect(await screen.findByText(/2 imported entries would move to 2022–2026/i)).toBeInTheDocument();
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson).toHaveBeenCalledWith(
      '/api/import/backfill-occurred-at',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({}) }),
      expect.objectContaining({ timeoutMs: 60_000 }),
    );

    await user.click(screen.getByRole('button', { name: /fix import dates/i }));

    expect(await screen.findByText(/dates fixed: 2 entries re-dated/i)).toBeInTheDocument();
    expect(fetchJson).toHaveBeenLastCalledWith(
      '/api/import/backfill-occurred-at',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ apply: true, limit: 50 }),
      }),
      expect.objectContaining({ timeoutMs: 60_000 }),
    );
  });

  it('cancel after dry-run applies nothing', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson).mockResolvedValueOnce({ success: true, ...preview });
    render(<FixImportDatesPanel />);

    await user.click(screen.getByRole('button', { name: /check import dates/i }));
    await user.click(await screen.findByRole('button', { name: /cancel/i }));

    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /check import dates/i })).toBeInTheDocument();
  });

  it('zero candidates needs no confirm', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson).mockResolvedValueOnce({
      success: true, ...preview, candidates: [],
    });
    render(<FixImportDatesPanel />);

    await user.click(screen.getByRole('button', { name: /check import dates/i }));

    expect(await screen.findByText(/no mis-dated imports found/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /fix import dates/i })).not.toBeInTheDocument();
  });

  it('shows an honest error and allows retry', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson).mockRejectedValueOnce(new Error('Network down'));
    render(<FixImportDatesPanel />);

    await user.click(screen.getByRole('button', { name: /check import dates/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/network down/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /check again/i })).toBeEnabled();
    });
  });

  it('surfaces failure counts by table and reason when some cannot update', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({ success: true, ...preview })
      .mockResolvedValueOnce({
        success: true,
        ...preview,
        dryRun: false,
        updated: 0,
        failures: [
          {
            id: 'a',
            table: 'journal_entries',
            reason: 'check_violation:journal_entries_time_precision_check',
            error: 'synthetic',
          },
        ],
        failureSummary: [
          {
            table: 'journal_entries',
            reason: 'check_violation:journal_entries_time_precision_check',
            count: 1,
          },
        ],
      });
    render(<FixImportDatesPanel />);
    await user.click(screen.getByRole('button', { name: /check import dates/i }));
    await user.click(await screen.findByRole('button', { name: /fix import dates/i }));
    expect(
      await screen.findByText(
        /1 could not be updated \(journal_entries: check_violation:journal_entries_time_precision_check ×1\)/i,
      ),
    ).toBeInTheDocument();
  });

  // Regression (live, Dec 26): one apply request for ~232 rows timed
  // out in the UI twice, partially applying each time. The panel must
  // auto-continue capped batches until the server reports remaining 0.
  it('auto-continues batches until remaining is 0 and totals them', async () => {
    const user = userEvent.setup();
    const three = {
      ...preview,
      candidates: [
        { id: 'a', occurredAt: '2020-01-01T00:00:00.000Z' },
        { id: 'b', occurredAt: '2021-01-01T00:00:00.000Z' },
        { id: 'c', occurredAt: '2022-01-01T00:00:00.000Z' },
      ],
    };
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({ success: true, ...three })
      .mockResolvedValueOnce({
        success: true, ...three, dryRun: false, updated: 2, enqueued: 2, remaining: 1,
      })
      .mockResolvedValueOnce({
        success: true, ...three, candidates: [three.candidates[2]],
        dryRun: false, updated: 1, enqueued: 1, remaining: 0,
      });
    render(<FixImportDatesPanel />);
    await user.click(screen.getByRole('button', { name: /check import dates/i }));
    await user.click(await screen.findByRole('button', { name: /fix import dates/i }));

    expect(await screen.findByText(/dates fixed: 3 entries re-dated/i)).toBeInTheDocument();
    // 1 check + 2 apply batches, each capped.
    expect(fetchJson).toHaveBeenCalledTimes(3);
    for (const call of vi.mocked(fetchJson).mock.calls.slice(1)) {
      expect(call[1]).toEqual(
        expect.objectContaining({ body: JSON.stringify({ apply: true, limit: 50 }) }),
      );
    }
  });

  it('stops looping when a batch updates nothing, reporting what is left', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchJson)
      .mockResolvedValueOnce({ success: true, ...preview })
      .mockResolvedValueOnce({
        success: true,
        ...preview,
        dryRun: false,
        updated: 0,
        remaining: 5,
        failures: [
          { id: 'a', table: 'journal_entries', reason: 'update_failed', error: 'synthetic' },
        ],
        failureSummary: [{ table: 'journal_entries', reason: 'update_failed', count: 1 }],
      });
    render(<FixImportDatesPanel />);
    await user.click(screen.getByRole('button', { name: /check import dates/i }));
    await user.click(await screen.findByRole('button', { name: /fix import dates/i }));

    expect(
      await screen.findByText(/1 could not be updated.*5 still to fix/i),
    ).toBeInTheDocument();
    // No retry loop against the same failing head-of-batch rows.
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });
});
