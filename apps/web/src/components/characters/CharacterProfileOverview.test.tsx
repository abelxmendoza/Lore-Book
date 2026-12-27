import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '../../test/utils';
import { CharacterProfileOverview } from './CharacterProfileOverview';
import { fetchJson } from '../../lib/api';

vi.mock('../../lib/api', () => ({
  fetchJson: vi.fn(),
}));

vi.mock('../../lib/demoRuntime', () => ({
  isDemoRuntimeActive: () => false,
}));

const mockFetchJson = vi.mocked(fetchJson);

describe('CharacterProfileOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJson.mockImplementation(async (url: string) => {
      if (url.includes('life-eras/canonical')) {
        return {
          success: true,
          eras: [
            { title: 'Studio era', time_start: '2025-01-01', time_end: null, is_current: true },
          ],
        };
      }
      if (url.includes('/media?count=1')) {
        return { counts: { photo: 3, message: 1 } };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
  });

  it('shows handles, eras, events, and media counts with provenance', async () => {
    render(
      <CharacterProfileOverview
        character={{
          id: 'char-1',
          name: 'Jamie Example',
          social_media: { instagram: 'jamie.codes' },
          metadata: {
            social_media_provenance: {
              instagram: { source: 'user_confirmed', via: 'mcp:claude' },
            },
          },
          relationships: [
            { character_name: 'Robin Example', relationship_type: 'friend', status: 'active' },
          ],
          shared_memories: [
            { date: '2025-06-15', summary: 'Gallery night', canonicalEventId: 'evt-1' },
          ],
        }}
        onOpenTab={() => {}}
      />,
    );

    expect(screen.getByText('@jamie.codes')).toBeInTheDocument();
    expect(screen.getByText(/You confirmed this account/)).toBeInTheDocument();
    expect(screen.getByText(/Robin Example/)).toBeInTheDocument();
    expect(screen.getByText(/Gallery night/)).toBeInTheDocument();
    expect(screen.getByText(/Canonical event in your lore/)).toBeInTheDocument();

    await waitFor(() => expect(screen.getByText(/Studio era/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/3 photos/)).toBeInTheDocument());
    expect(screen.getByText(/1 message/)).toBeInTheDocument();
  });

  it('warns confirm-only when the card looks like a trip, never auto-moving it', async () => {
    render(
      <CharacterProfileOverview
        character={{ id: 'char-2', name: 'Kyoto Trip' }}
        onOpenTab={() => {}}
      />,
    );

    const warnings = await screen.findByTestId('character-identity-warnings');
    expect(warnings).toHaveTextContent('reads like an event or trip, not a person');
    expect(warnings).toHaveTextContent('Nothing merges or moves automatically');
  });

  it('admits when no handles or dated memories exist instead of inventing facts', async () => {
    mockFetchJson.mockImplementation(async (url: string) => {
      if (url.includes('life-eras/canonical')) return { success: true, eras: [] };
      return { counts: { photo: 0, message: 0 } };
    });

    render(
      <CharacterProfileOverview
        character={{ id: 'char-3', name: 'Jamie Example' }}
        onOpenTab={() => {}}
      />,
    );

    expect(screen.getByText(/No handles attached yet/)).toBeInTheDocument();
    expect(screen.getByText(/no era can be claimed/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/0 photos/)).toBeInTheDocument());
  });
});
