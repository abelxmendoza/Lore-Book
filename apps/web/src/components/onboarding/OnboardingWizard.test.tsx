import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const navigateMock = vi.fn();
const fetchJsonMock = vi.fn();
const createEntryMock = vi.fn();

vi.mock('react-router-dom', () => ({ useNavigate: () => navigateMock }));
vi.mock('../../lib/api', () => ({
  fetchJson: (...a: unknown[]) => fetchJsonMock(...a),
}));
vi.mock('../../hooks/useLoreKeeper', () => ({
  useLoreKeeper: () => ({ createEntry: createEntryMock }),
}));
vi.mock('../../api/chatGPTExportReminder', () => ({
  updateChatGPTExportReminder: vi.fn().mockResolvedValue(undefined),
}));

import { OnboardingWizard } from './OnboardingWizard';

describe('OnboardingWizard polish', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    fetchJsonMock.mockReset().mockResolvedValue({});
    createEntryMock.mockReset().mockResolvedValue(undefined);
    localStorage.clear();
  });

  it('welcomes with Wisp and lets the user skip setup entirely', async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard />);
    expect(screen.getByText(/your story, kept by wisp/i)).toBeTruthy();
    expect(screen.getByRole('progressbar')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /skip setup/i }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/chat'));
    expect(localStorage.getItem('onboarding_completed')).toBe('true');
  });

  it('never forces the why-here, export, or first-memory steps', async () => {
    const user = userEvent.setup();
    render(<OnboardingWizard />);
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    // why-here empty -> skippable, not a dead disabled Next
    await user.click(screen.getByRole('button', { name: /skip this step/i }));
    // chatgpt-export unchosen -> skippable
    await user.click(screen.getByRole('button', { name: /skip this step/i }));
    // features tour cards must not navigate away mid-onboarding
    await user.click(screen.getByText(/chat with your memories/i));
    expect(navigateMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    // first-memory empty -> skippable, creates nothing
    await user.click(screen.getByRole('button', { name: /skip this step/i }));
    expect(createEntryMock).not.toHaveBeenCalled();
    expect(screen.getByText(/your journey awaits/i)).toBeTruthy();
  });
});
