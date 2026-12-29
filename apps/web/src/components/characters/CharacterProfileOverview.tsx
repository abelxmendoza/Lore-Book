import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarRange, Camera, Link2, MessageSquare, Users } from 'lucide-react';

import { fetchJson } from '../../lib/api';
import { CharacterConfirmQueue } from './CharacterConfirmQueue';
import { EntityReferencesPanel } from './EntityReferencesPanel';
import { isDemoRuntimeActive } from '../../lib/demoRuntime';
import {
  buildCharacterProfileOverview,
  type OverviewCharacter,
  type OverviewEra,
} from '../../lib/characterProfileOverview';

export type ProfileOverviewTab = 'social' | 'relationships' | 'timeline' | 'photos' | 'messages' | 'evidence';

type Props = {
  character: OverviewCharacter & { id: string };
  /** Jump to the matching detail tab for the full surface. */
  onOpenTab?: (tab: ProfileOverviewTab) => void;
};

type MediaCounts = { photo: number; message: number };

function Section({
  title,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border/40 bg-black/20 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-white/60">{title}</h4>
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="text-xs text-white/50 underline-offset-2 hover:text-white hover:underline"
          >
            {actionLabel}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

function Provenance({ children }: { children: string }) {
  return <span className="block text-[11px] text-white/40">{children}</span>;
}

/**
 * Profile overview at the top of the Info tab: handles/social accounts,
 * integrations that recorded facts, relationships, life eras they appear
 * in, events together, and media — every row with its provenance, and
 * identity-review warnings that only ever ask the user to confirm.
 * Nothing here merges, moves, or deletes a card.
 */
export function CharacterProfileOverview({ character, onOpenTab }: Props) {
  const [eras, setEras] = useState<OverviewEra[] | undefined>(undefined);
  const [erasUnavailable, setErasUnavailable] = useState(false);
  const [mediaCounts, setMediaCounts] = useState<MediaCounts | null>(null);
  const [mediaUnavailable, setMediaUnavailable] = useState(false);
  const demo = isDemoRuntimeActive();

  useEffect(() => {
    if (demo) return;
    let cancelled = false;

    fetchJson<{ success: boolean; eras?: OverviewEra[] }>('/api/story/life-eras/canonical', undefined, {
      mockData: { success: true, eras: [] },
    })
      .then((res) => {
        if (!cancelled) setEras(res.eras ?? []);
      })
      .catch(() => {
        if (!cancelled) setErasUnavailable(true);
      });

    fetchJson<{ counts?: MediaCounts }>(
      `/api/characters/${encodeURIComponent(character.id)}/media?count=1`,
      undefined,
      { mockData: { counts: { photo: 0, message: 0 } } },
    )
      .then((res) => {
        if (!cancelled && res.counts) setMediaCounts(res.counts);
      })
      .catch(() => {
        if (!cancelled) setMediaUnavailable(true);
      });

    return () => {
      cancelled = true;
    };
  }, [character.id, demo]);

  const overview = useMemo(
    () => buildCharacterProfileOverview(character, { eras }),
    [character, eras],
  );

  const open = (tab: ProfileOverviewTab) => (onOpenTab ? () => onOpenTab(tab) : undefined);

  return (
    <div className="mb-4 space-y-3" data-testid="character-profile-overview">
      {overview.identityWarnings.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
          data-testid="character-identity-warnings"
        >
          <p className="flex items-center gap-2 text-sm font-medium text-amber-200">
            <AlertTriangle className="h-4 w-4" /> Identity check — confirm before anything changes
          </p>
          <ul className="mt-2 space-y-2">
            {overview.identityWarnings.map((warning) => (
              <li key={warning.kind} className="text-xs text-amber-100/90">
                {warning.message}
                <Provenance>{warning.action}</Provenance>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Section title="Handles & social accounts" actionLabel="Attach / edit" onAction={open('social')}>
          {overview.handles.length === 0 ? (
            <p className="text-xs text-white/50">
              No handles attached yet. Attach one in the Social tab so imports and your AIs
              recognize the same account.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {overview.handles.map((handle) => (
                <li key={handle.platform} className="text-xs text-white/85">
                  <span className="text-white/50">{handle.platformLabel} </span>
                  {handle.url ? (
                    <a
                      href={handle.url}
                      target="_blank"
                      rel="noreferrer"
                      className="underline-offset-2 hover:underline"
                    >
                      {handle.label}
                    </a>
                  ) : (
                    handle.label
                  )}
                  <Provenance>{handle.provenance}</Provenance>
                </li>
              ))}
            </ul>
          )}
          {overview.integrations.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-border/30 pt-2">
              {overview.integrations.map((integration) => (
                <li key={`${integration.source}-${integration.detail}`} className="text-xs text-white/70">
                  <Link2 className="mr-1 inline h-3 w-3 text-white/40" />
                  {integration.source}
                  <Provenance>{integration.detail}</Provenance>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Relationships" actionLabel="All connections" onAction={open('relationships')}>
          {overview.relationships.length === 0 ? (
            <p className="text-xs text-white/50">No recorded connections on this card yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {overview.relationships.slice(0, 6).map((rel, index) => (
                <li key={`${rel.value}-${index}`} className="text-xs text-white/85">
                  <Users className="mr-1 inline h-3 w-3 text-white/40" />
                  {rel.value} <span className="text-white/50">· {rel.label}</span>
                  <Provenance>{rel.provenance}</Provenance>
                </li>
              ))}
              {overview.relationships.length > 6 && (
                <li className="text-xs text-white/40">
                  +{overview.relationships.length - 6} more in Connections
                </li>
              )}
            </ul>
          )}
          {overview.facts.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-border/30 pt-2">
              {overview.facts.map((fact) => (
                <li key={fact.label} className="text-xs text-white/70">
                  <span className="text-white/50">{fact.label}: </span>
                  {fact.value}
                  <Provenance>{fact.provenance}</Provenance>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Life eras together" actionLabel="Timelines" onAction={open('timeline')}>
          {overview.eras.length > 0 ? (
            <ul className="space-y-1.5">
              {overview.eras.map((era) => (
                <li key={era.title} className="text-xs text-white/85">
                  <CalendarRange className="mr-1 inline h-3 w-3 text-white/40" />
                  {era.title} <span className="text-white/50">· {era.rangeLabel}</span>
                  <Provenance>
                    {`${era.sharedMemoryCount} dated shared ${era.sharedMemoryCount === 1 ? 'memory' : 'memories'} in this era · ${era.provenance}`}
                  </Provenance>
                </li>
              ))}
            </ul>
          ) : overview.yearsTogether.length > 0 ? (
            <>
              <p className="text-xs text-white/70">
                {overview.yearsTogether
                  .map((y) => `${y.year} (${y.sharedMemoryCount})`)
                  .join(' · ')}
              </p>
              <Provenance>
                {erasUnavailable || demo
                  ? 'Canonical eras unavailable here — years from dated shared memories only'
                  : 'No canonical era contains a dated shared memory yet — years from dated shared memories only'}
              </Provenance>
            </>
          ) : (
            <p className="text-xs text-white/50">
              No dated shared memories yet, so no era can be claimed for this person.
            </p>
          )}
        </Section>

        <Section title="Events & media together" actionLabel="Evidence" onAction={open('evidence')}>
          {overview.eventsTogether.length === 0 ? (
            <p className="text-xs text-white/50">No shared memories recorded yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {overview.eventsTogether.slice(0, 4).map((event, index) => (
                <li key={`${event.dateLabel}-${index}`} className="text-xs text-white/85">
                  <span className="text-white/50">{event.dateLabel} </span>
                  {event.summary}
                  <Provenance>{event.provenance}</Provenance>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap gap-3 border-t border-border/30 pt-2 text-xs text-white/70">
            <button type="button" onClick={open('photos')} className="hover:text-white">
              <Camera className="mr-1 inline h-3 w-3" />
              {demo
                ? 'Photos'
                : mediaCounts
                  ? `${mediaCounts.photo} ${mediaCounts.photo === 1 ? 'photo' : 'photos'}`
                  : mediaUnavailable
                    ? 'Photos (count unavailable)'
                    : 'Photos…'}
            </button>
            <button type="button" onClick={open('messages')} className="hover:text-white">
              <MessageSquare className="mr-1 inline h-3 w-3" />
              {demo
                ? 'Messages'
                : mediaCounts
                  ? `${mediaCounts.message} ${mediaCounts.message === 1 ? 'message' : 'messages'}`
                  : mediaUnavailable
                    ? 'Messages (count unavailable)'
                    : 'Messages…'}
            </button>
          </div>
          <Provenance>Media counts come from this card's photo/message gallery</Provenance>
        </Section>
        <EntityReferencesPanel entityId={character.id} />
        <CharacterConfirmQueue />
      </div>
    </div>
  );
}
