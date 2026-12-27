import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchAboutYou, setAboutYouLineHidden, demo } = vi.hoisted(() => ({
  fetchAboutYou: vi.fn(),
  setAboutYouLineHidden: vi.fn(),
  demo: { current: false },
}));
vi.mock('../../api/aboutYou', () => ({ fetchAboutYou, setAboutYouLineHidden }));
vi.mock('../../hooks/useShouldUseMockData', () => ({ useShouldUseMockData: () => demo.current }));

import { MOCK_ABOUT_YOU } from '../../mocks/aboutYou';
import { AboutYouPage } from './AboutYouPage';

describe('AboutYouPage', () => {
  beforeEach(() => {
    demo.current = false;
    fetchAboutYou.mockReset().mockResolvedValue(MOCK_ABOUT_YOU);
    setAboutYouLineHidden.mockReset().mockResolvedValue({ ok: true });
  });

  it('shows a quote for every topic and statement', async () => {
    render(<AboutYouPage />);
    await screen.findByTestId('about-you');
    for (const topic of MOCK_ABOUT_YOU.topics) {
      expect(screen.getByText(new RegExp(topic.sampleEvidence[0].snippet.slice(0, 20)))).toBeInTheDocument();
    }
    for (const statement of MOCK_ABOUT_YOU.statements) {
      expect(screen.getByText(new RegExp(statement.quote.slice(0, 20)))).toBeInTheDocument();
    }
  });

  it('says loading failed instead of showing an empty page', async () => {
    fetchAboutYou.mockRejectedValueOnce(new Error('down'));
    render(<AboutYouPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not load');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('about-you')).toBeInTheDocument();
  });

  it('explains an empty page', async () => {
    fetchAboutYou.mockResolvedValue({ generatedAt: null, topics: [], statements: [], goals: [] });
    render(<AboutYouPage />);
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument();
  });

  it('removes a line that is not true, and can undo it', async () => {
    render(<AboutYouPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not true: Fitness' }));
    expect(setAboutYouLineHidden).toHaveBeenLastCalledWith({ kind: 'topic', id: 'fitness' }, true);

    const row = screen.getByText('Removed “Fitness”.').closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Undo' }));
    expect(setAboutYouLineHidden).toHaveBeenLastCalledWith({ kind: 'topic', id: 'fitness' }, false);
    expect(screen.getByRole('button', { name: 'Not true: Fitness' })).toBeInTheDocument();
  });

  it('puts the line back when the change was not saved', async () => {
    setAboutYouLineHidden.mockRejectedValue(new Error('down'));
    render(<AboutYouPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not true: Fitness' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('not saved'));
    expect(screen.getByRole('button', { name: 'Not true: Fitness' })).toBeInTheDocument();
  });

  it('makes no request in the demo', async () => {
    demo.current = true;
    render(<AboutYouPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not true: Fitness' }));
    expect(fetchAboutYou).not.toHaveBeenCalled();
    expect(setAboutYouLineHidden).not.toHaveBeenCalled();
  });
});
