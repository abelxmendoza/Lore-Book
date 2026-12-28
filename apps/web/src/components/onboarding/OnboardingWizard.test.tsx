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

describe('OnboardingWizard golden path', () => {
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

  it('runs export first, connect while waiting, import, then ready test prompt', async () => {
    const user = userEvent.setup();
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<OnboardingWizard />);
    expect(screen.getByText(/60 seconds to magic first/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    // 60s magic: first journal -> instant eras/chapters/biography, saved on Next
    expect(screen.getByText(/60 seconds to magic/i)).toBeTruthy();
    await user.type(screen.getByPlaceholderText(/in 2019/i), 'In 2019 I graduated in Portland.\nIn 2024 I moved to Austin.');
    await user.click(screen.getByRole('button', { name: /weave my first chapter/i }));
    expect(screen.getByText(/biography preview/i)).toBeTruthy();
    expect(screen.getByText(/2019 era/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    expect(createEntryMock).toHaveBeenCalledWith(expect.stringContaining('2019'), { tags: ['magic-minute', 'first-journal'] });
    createEntryMock.mockClear();
    // export first, with direct request links, unchosen -> skippable
    expect(screen.getByText(/1\. start your export first/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /request chatgpt export/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /start gmail takeout/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /request linkedin export/i })).toBeTruthy();
    expect(screen.getByText(/linkedin golden path/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /copy linkedin agent prompt/i })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /skip this step/i }));
    // connect while waiting
    expect(screen.getByText(/2\. connect an ai while you wait/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    // import states, imported != ready
    expect(screen.getByText(/3\. drop the file when it lands/i)).toBeTruthy();
    expect(screen.getByText(/wisp weaving/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    // ready test prompt is copyable
    expect(screen.getByText(/what chapters of my life do you know/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /copy test prompt/i }));
    expect(await screen.findByRole('button', { name: /copied/i })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^next$/i }));
    // optional why-here empty -> skippable, not a dead disabled Next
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
