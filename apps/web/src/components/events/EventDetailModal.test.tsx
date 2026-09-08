// =====================================================
// EVENT DETAIL MODAL TESTS
// =====================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../test/utils';
import { EventDetailModal } from './EventDetailModal';

// Mock dependencies
vi.mock('../../hooks/useChatStream', () => ({
  useChatStream: () => ({
    messages: [],
    isLoading: false,
    error: null,
    sendMessage: vi.fn(),
    clearMessages: vi.fn(),
  }),
}));

vi.mock('../../lib/api', () => ({
  fetchJson: vi.fn().mockResolvedValue({}),
}));

const mockEvent = {
  id: 'event-1',
  title: 'Test Event',
  summary: 'A test event',
  type: 'social',
  start_time: '2024-01-01T10:00:00Z',
  end_time: null,
  confidence: 0.8,
  people: [],
  locations: [],
  activities: [],
};

describe('EventDetailModal', () => {
  const mockOnClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    // Mock scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('should render event information', () => {
    render(
      <EventDetailModal
        event={mockEvent}
        onClose={mockOnClose}
      />
    );

    expect(screen.getByText('Test Event')).toBeInTheDocument();
    expect(screen.getByTestId('event-detail-header')).toHaveClass('p-3', 'sm:p-6');
  });

  it('should display event title', () => {
    render(
      <EventDetailModal
        event={mockEvent}
        onClose={mockOnClose}
      />
    );

    expect(screen.getByText('Test Event')).toBeInTheDocument();
  });

  it('should call onClose when close button is clicked', async () => {
    const user = userEvent.setup();
    render(
      <EventDetailModal
        event={mockEvent}
        onClose={mockOnClose}
      />
    );

    // Find close button by aria-label
    const closeButton = screen.getByLabelText(/close/i);
    await user.click(closeButton);

    expect(mockOnClose).toHaveBeenCalled();
  });

  it('should display event tabs', () => {
    render(
      <EventDetailModal
        event={mockEvent}
        onClose={mockOnClose}
      />
    );

    // Focused chat is consistently the second modal tab.
    const tabs = screen.getAllByRole('tab');
    expect(tabs.slice(0, 2).map(tab => tab.textContent?.trim())).toEqual(['Overview', 'Chat']);
    expect(screen.getByText(/overview/i)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /chat/i })).toBeInTheDocument();
    expect(screen.getByText(/meaning/i)).toBeInTheDocument();
    expect(screen.getByText(/sources/i)).toBeInTheDocument();
  });

  it('should handle event with no summary gracefully', () => {
    const eventWithoutSummary = {
      ...mockEvent,
      summary: null,
    };

    render(
      <EventDetailModal
        event={eventWithoutSummary}
        onClose={mockOnClose}
      />
    );

    // Should still render without crashing
    expect(screen.getByText('Test Event')).toBeInTheDocument();
  });

  it('keeps long mobile-facing event text complete and wrapping', () => {
    const longTitle = 'A Very Important Family Reunion With Everyone Together Again';
    const longImpact = 'This moment mattered because everyone finally had enough time to explain what had changed without rushing or leaving anything important unsaid.';
    const longPeople = ['Alexandra Montgomery', 'Marcus Johnson', 'Priya Ramanathan', 'Samantha Williams'];
    const longLocation = 'The Historic Community Center Auditorium';

    render(
      <EventDetailModal
        event={{
          ...mockEvent,
          id: 'long-event-1',
          title: longTitle,
          people: longPeople,
          locations: [longLocation],
          impact: {
            type: 'direct_participant',
            emotionalImpact: 'mixed',
            impactIntensity: 0.8,
            impactDescription: longImpact,
          },
        }}
        onClose={mockOnClose}
      />,
    );

    expect(screen.getByRole('heading', { name: longTitle })).not.toHaveClass('truncate');
    expect(screen.getByText(longImpact)).toBeInTheDocument();
    expect(screen.getByText(longPeople.join(', '))).not.toHaveClass('truncate');
    expect(screen.getAllByText(longLocation)).toHaveLength(2);
    screen.getAllByText(longLocation).forEach((location) => {
      expect(location).not.toHaveClass('truncate');
    });
  });

  it('opens main chat with this event as the active focus', async () => {
    const user = userEvent.setup();
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    render(<EventDetailModal event={mockEvent} onClose={mockOnClose} />);

    await user.click(screen.getByRole('tab', { name: /chat/i }));
    expect(screen.getByText(/start a focused chat/i)).toBeInTheDocument();
    await user.click(screen.getByTestId('event-open-main-chat'));

    const handoff = dispatch.mock.calls
      .map(([event]) => event)
      .find((event) => event.type === 'lorebook:open-chat-focus') as CustomEvent;
    expect(handoff.detail).toMatchObject({
      entityId: 'event-1',
      entityName: 'Test Event',
      entityType: 'event',
      sourceSurface: 'events',
      sourceLabel: 'Life Log',
    });
    // Opening a focus chat must never pre-fill or auto-send a starter prompt.
    expect(handoff.detail.initialPrompt).toBeUndefined();
    expect(handoff.detail.autoSubmit).toBeUndefined();
    expect(mockOnClose).toHaveBeenCalled();
  });

  describe('date correction — "Exact date & time" must not fabricate a time', () => {
    it('disables Save until a time is entered when precision is Exact date & time', async () => {
      const user = userEvent.setup();
      render(<EventDetailModal event={mockEvent} onClose={mockOnClose} />);

      await user.click(screen.getByTestId('event-edit-temporal'));
      await user.selectOptions(screen.getByTestId('event-temporal-precision'), 'exact');

      expect(screen.getByTestId('event-temporal-time')).toBeInTheDocument();
      expect(screen.getByTestId('event-temporal-save')).toBeDisabled();
    });

    it('sends the user-entered time, never a fabricated noon-UTC default, for Exact date & time', async () => {
      const user = userEvent.setup();
      const { fetchJson } = await import('../../lib/api');
      vi.mocked(fetchJson).mockResolvedValue({ success: true, event: mockEvent });

      render(<EventDetailModal event={mockEvent} onClose={mockOnClose} />);

      await user.click(screen.getByTestId('event-edit-temporal'));
      await user.selectOptions(screen.getByTestId('event-temporal-precision'), 'exact');
      await user.type(screen.getByTestId('event-temporal-time'), '14:37');
      await user.click(screen.getByTestId('event-temporal-save'));

      expect(fetchJson).toHaveBeenCalledWith(
        '/api/conversation/events/event-1/temporal',
        expect.objectContaining({
          body: expect.stringContaining('"start_time":"2024-01-01T14:37:00.000Z"'),
        }),
      );
    });

    it('still saves date-only precision with the noon-UTC placeholder (no time claimed)', async () => {
      const user = userEvent.setup();
      const { fetchJson } = await import('../../lib/api');
      vi.mocked(fetchJson).mockResolvedValue({ success: true, event: mockEvent });

      render(<EventDetailModal event={mockEvent} onClose={mockOnClose} />);

      await user.click(screen.getByTestId('event-edit-temporal'));
      // Default precision is 'date' — no time field, Save enabled once a date exists.
      expect(screen.queryByTestId('event-temporal-time')).not.toBeInTheDocument();
      await user.click(screen.getByTestId('event-temporal-save'));

      expect(fetchJson).toHaveBeenCalledWith(
        '/api/conversation/events/event-1/temporal',
        expect.objectContaining({
          body: expect.stringContaining('"start_time":"2024-01-01T12:00:00.000Z"'),
        }),
      );
    });
  });
});
