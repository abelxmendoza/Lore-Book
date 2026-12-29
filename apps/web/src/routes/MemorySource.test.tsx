import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MemorySource from './MemorySource';

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock('../lib/api', () => ({ fetchJson }));

const id = '123e4567-e89b-42d3-a456-426614174000';

function renderSource(memoryId: string) {
  return render(
    <MemoryRouter initialEntries={[`/memories/${memoryId}`]}>
      <Routes>
        <Route path="/memories/:id" element={<MemorySource />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  fetchJson.mockReset();
});

describe('MemorySource', () => {
  it('shows the cited entry and its source after an authenticated API read', async () => {
    fetchJson.mockResolvedValue({
      entry: { id, summary: 'A day at the park', content: 'A synthetic story.', date: '2026-05-02', source: 'manual' },
    });
    renderSource(id);
    expect(await screen.findByRole('heading', { name: 'A day at the park' })).toBeVisible();
    expect(screen.getByText(/Date: 2026-05-02.*Source: manual/)).toBeVisible();
    expect(fetchJson).toHaveBeenCalledWith(`/api/entries/${id}`, undefined, { cache: false });
  });

  it('does not request invalid IDs', () => {
    renderSource('invalid');
    expect(screen.getByRole('alert')).toHaveTextContent('unavailable');
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('does not reveal whether an inaccessible entry exists', async () => {
    fetchJson.mockRejectedValue(new Error('Forbidden'));
    renderSource(id);
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable or you do not have access');
  });
});
