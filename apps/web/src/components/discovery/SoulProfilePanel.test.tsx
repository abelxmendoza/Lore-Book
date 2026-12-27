import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../hooks/useShouldUseMockData', () => ({ useShouldUseMockData: () => true }));
vi.mock('../../lib/api', () => ({ fetchJson: vi.fn().mockRejectedValue(new Error('offline')) }));

import { ReduxProvider } from '../../store/ReduxProvider';
import { SoulProfilePanel } from './SoulProfilePanel';

describe('SoulProfilePanel', () => {
  it('shares its insights with chat without re-rendering forever', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ReduxProvider><SoulProfilePanel /></ReduxProvider>);
    await screen.findAllByText(/Soul Profile|Essence/i);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const messages = consoleError.mock.calls.map((call) => String(call[0]));
    expect(messages.filter((message) => message.includes('Maximum update depth'))).toEqual([]);
  });
});
