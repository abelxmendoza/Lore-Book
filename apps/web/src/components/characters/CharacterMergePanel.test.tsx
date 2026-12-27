import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CharacterMergePanel } from './CharacterMergePanel';
import type { Character } from './CharacterProfileCard';
import { useMergeCharactersMutation } from '../../store/api/entitiesApi';
import { fetchJson } from '../../lib/api';

vi.mock('../../store/api/entitiesApi', () => {
  const mutationHook = () =>
    vi.fn(() => [vi.fn(() => ({ unwrap: vi.fn().mockResolvedValue({}) })), {}]);
  return {
    useGetCharactersBookQuery: vi.fn(() => ({ dataUpdatedAt: 0, refetch: vi.fn() })),
    useUpdateCharacterMutation: mutationHook(),
    useDeleteCharacterMutation: mutationHook(),
    useMergeCharactersMutation: mutationHook(),
  };
});

vi.mock('../../lib/api', () => ({
  fetchJson: vi.fn().mockResolvedValue({ duplicate_groups: [] }),
}));

vi.mock('../../store/invalidateEntityCache', () => ({
  invalidateEntityTags: vi.fn(),
}));

const baseCharacter = (overrides: Partial<Character>): Character => ({
  id: 'char-1',
  name: 'Alex Rivera',
  status: 'active',
  importance_level: 'supporting',
  ...overrides,
});

describe('CharacterMergePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useMergeCharactersMutation).mockReturnValue([
      vi.fn(() => ({ unwrap: vi.fn().mockResolvedValue({}) })),
      {} as never,
    ]);
  });

  it('shows consolidate controls and protocol copy', () => {
    render(
      <CharacterMergePanel
        characters={[
          baseCharacter({ id: 'char-1', name: 'Alex Rivera' }),
          baseCharacter({ id: 'char-2', name: 'Alex Rivera' }),
        ]}
        demoMode
        onConsolidated={vi.fn()}
        selectionMode={false}
        onSelectionModeChange={vi.fn()}
        selectedForMerge={new Set()}
        onToggleSelected={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    expect(screen.getByText(/Consolidate your cast/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Consolidate characters/i })).toBeInTheDocument();
    expect(screen.getByText(/possible duplicate group/i)).toBeInTheDocument();
  });

  it('shows manual consolidation actions when selection mode is active', () => {
    render(
      <CharacterMergePanel
        characters={[
          baseCharacter({ id: 'char-1', name: 'Alex Rivera' }),
          baseCharacter({ id: 'char-2', name: 'Alex R.' }),
        ]}
        demoMode
        onConsolidated={vi.fn()}
        selectionMode
        onSelectionModeChange={vi.fn()}
        selectedForMerge={new Set(['char-1', 'char-2'])}
        onToggleSelected={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    expect(screen.getByText(/Manual consolidation/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Keep Alex Rivera/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Archive selected/i })).toBeInTheDocument();
  });

  it('copies all duplicate groups from the consolidate hub', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <CharacterMergePanel
        characters={[
          baseCharacter({ id: 'char-1', name: 'Alex Rivera', alias: ['Alex'] }),
          baseCharacter({ id: 'char-2', name: 'Alex Rivera', alias: ['A. Rivera'] }),
        ]}
        demoMode
        onConsolidated={vi.fn()}
        selectionMode={false}
        onSelectionModeChange={vi.fn()}
        selectedForMerge={new Set()}
        onToggleSelected={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Consolidate characters/i }));
    const copyBtn = await screen.findByRole('button', { name: /copy all duplicate characters/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    const payload = String(writeText.mock.calls[0]?.[0] ?? '');
    expect(payload).toContain('Consolidate Characters — Duplicate Groups');
    expect(payload).toContain('Alex Rivera');
    expect(payload).toContain('Match type: exact');
  });

  it('shows the merge failure on the keep bar', async () => {
    const unwrap = vi.fn().mockRejectedValue({
      status: 400,
      message: 'Could not update the surviving card: duplicate key',
    });
    vi.mocked(useMergeCharactersMutation).mockReturnValue([
      vi.fn(() => ({ unwrap })),
      {} as never,
    ]);

    render(
      <CharacterMergePanel
        characters={[
          baseCharacter({ id: '11111111-1111-1111-1111-111111111111', name: 'Jamie' }),
          baseCharacter({ id: '22222222-2222-2222-2222-222222222222', name: 'J' }),
        ]}
        onConsolidated={vi.fn()}
        selectionMode
        onSelectionModeChange={vi.fn()}
        selectedForMerge={new Set([
          '11111111-1111-1111-1111-111111111111',
          '22222222-2222-2222-2222-222222222222',
        ])}
        onToggleSelected={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Keep Jamie/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Could not update the surviving card/i
    );
  });

  it('queues a self duplicate and merges only after explicit confirmation', async () => {
    const mergeFn = vi.fn(() => ({
      unwrap: vi.fn().mockResolvedValue({ character: { name: 'Jamie' } }),
    }));
    vi.mocked(useMergeCharactersMutation).mockReturnValue([mergeFn, {} as never]);
    const you = baseCharacter({ id: 'you-card', name: 'You', alias: ['Jamie'] });
    const jamie = baseCharacter({
      id: 'jamie-self',
      name: 'Jamie',
      metadata: { is_self: true },
    });
    vi.mocked(fetchJson).mockResolvedValue({
      duplicate_groups: [
        {
          queue_kind: 'self_duplicate',
          suggested_target_id: 'jamie-self',
          alias_warnings: [
            { character_id: 'you-card', character_name: 'You', aliases: ['Also Nights'] },
          ],
          match_type: 'alias',
          confidence: 0.92,
          recommendation: 'merge',
          reason: 'One card is you and the other is named like you.',
          canonical_name: 'you',
          pair_key: 'jamie-self:you-card',
          characters: [you, jamie],
        },
      ],
    });

    render(
      <CharacterMergePanel
        characters={[you, jamie]}
        onConsolidated={vi.fn()}
        selectionMode={false}
        onSelectionModeChange={vi.fn()}
        selectedForMerge={new Set()}
        onToggleSelected={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Review duplicates/i }));
    expect(await screen.findByText(/Possible duplicate of you/i)).toBeInTheDocument();
    expect(screen.getByText(/Alias pollution/i)).toBeInTheDocument();

    // First click only arms the confirmation — nothing merges yet.
    fireEvent.click(screen.getByRole('button', { name: /Merge into Jamie \(suggested\)/i }));
    expect(mergeFn).not.toHaveBeenCalled();
    expect(screen.getByText(/Nothing has merged yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm merge into Jamie/i }));
    await waitFor(() => expect(mergeFn).toHaveBeenCalledTimes(1));
    expect(mergeFn).toHaveBeenCalledWith(
      expect.objectContaining({
        source_id: 'you-card',
        target_id: 'jamie-self',
        confirm_self_merge: true,
      }),
    );
  });
});
