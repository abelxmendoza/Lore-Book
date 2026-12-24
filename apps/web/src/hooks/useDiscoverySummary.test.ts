import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchJson = vi.fn();
vi.mock('../lib/api', () => ({
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
}));

const mockLoadDiscovery = vi.fn();
vi.mock('../api/books', () => ({
  booksApi: { loadDiscovery: () => mockLoadDiscovery() },
}));

import { useDiscoverySummary } from './useDiscoverySummary';

describe('useDiscoverySummary', () => {
  beforeEach(() => {
    mockFetchJson.mockReset();
    mockLoadDiscovery.mockReset();
  });

  it('publishes pending proposals before the slow summary endpoints settle', async () => {
    // MRQ resolves immediately; every other summary endpoint hangs.
    mockFetchJson.mockImplementation((url: string) =>
      url === '/api/mrq/pending/count'
        ? Promise.resolve({ count: 3 })
        : new Promise(() => undefined),
    );
    mockLoadDiscovery.mockReturnValue(new Promise(() => undefined));

    const { result } = renderHook(() => useDiscoverySummary());

    await waitFor(() => {
      expect(result.current.pendingProposalsLoading).toBe(false);
    });
    expect(result.current.summary?.pendingProposals).toBe(3);
    expect(result.current.summary?.pendingProposalsError).toBe(false);
    // The full summary is still loading — review counts no longer wait on it.
    expect(result.current.loading).toBe(true);
  });

  it('marks proposals unknown (not zero) when the MRQ read fails fast', async () => {
    mockFetchJson.mockImplementation((url: string) =>
      url === '/api/mrq/pending/count'
        ? Promise.reject(new Error('mrq down'))
        : new Promise(() => undefined),
    );
    mockLoadDiscovery.mockReturnValue(new Promise(() => undefined));

    const { result } = renderHook(() => useDiscoverySummary());

    await waitFor(() => {
      expect(result.current.pendingProposalsLoading).toBe(false);
    });
    expect(result.current.summary?.pendingProposalsError).toBe(true);
  });
});
