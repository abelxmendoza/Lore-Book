import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAchievements, getStatistics, useShouldUseMockData } = vi.hoisted(() => ({
  getAchievements: vi.fn(),
  getStatistics: vi.fn(),
  useShouldUseMockData: vi.fn(),
}));

vi.mock('../../api/achievements', () => ({ achievementsApi: { getAchievements, getStatistics } }));
vi.mock('../../hooks/useShouldUseMockData', () => ({ useShouldUseMockData }));

import { AchievementsPanel } from './AchievementsPanel';

describe('AchievementsPanel', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useShouldUseMockData.mockReturnValue(false);
    getStatistics.mockResolvedValue(null);
  });

  it('shows an empty state, not sample trophies, when the account has none', async () => {
    getAchievements.mockResolvedValue([]);
    render(<AchievementsPanel />);
    expect(await screen.findByText('No App Achievements Yet')).toBeInTheDocument();
  });

  it('says so when achievements could not be loaded', async () => {
    getAchievements.mockRejectedValue(new Error('503'));
    render(<AchievementsPanel />);
    expect(await screen.findByText('Failed to Load Achievements')).toBeInTheDocument();
  });

  it('still shows samples in demo mode', async () => {
    useShouldUseMockData.mockReturnValue(true);
    getAchievements.mockResolvedValue([]);
    render(<AchievementsPanel />);
    await waitFor(() => expect(getAchievements).toHaveBeenCalled());
    expect(await screen.findByText('Achievement Statistics')).toBeInTheDocument();
    expect(screen.queryByText('No App Achievements Yet')).not.toBeInTheDocument();
  });
});
