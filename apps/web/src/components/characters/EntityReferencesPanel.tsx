import { useEffect, useState } from 'react';
import { AlertTriangle, BookMarked } from 'lucide-react';

import { fetchJson } from '../../lib/api';
import { isDemoRuntimeActive } from '../../lib/demoRuntime';
import {
  referenceGroups,
  referencesSummary,
  splitByTier,
  type EntityReferenceItem,
  type EntityReferencesData,
} from '../../lib/entityReferences';

/**
 * References panel for any entity card: every story/memory mentioning or
 * attached to it, chronology order, occurred dates (never import day),
 * provenance citation per reference, mention count + range, related
 * entities with recorded labels only, aliases/handles, and identity
 * warnings that only ever ask the owner to confirm — nothing auto-merges.
 * Archived cards still show here for the owner (restore in-app); connected
 * AIs never see archived references.
 */
export function EntityReferencesPanel({ entityId }: { entityId: string }) {
  const [data, setData] = useState<EntityReferencesData | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const demo = isDemoRuntimeActive();

  useEffect(() => {
    if (demo || !entityId) return;
    let cancelled = false;
    fetchJson<EntityReferencesData & { success: boolean }>(
      `/api/entities/${entityId}/references`,
    )
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setUnavailable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [entityId, demo]);

  return (
    <section
      data-testid="entity-references-panel"
      className="rounded-lg border border-border/40 bg-black/20 p-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-white/60">
          <BookMarked className="mr-1 inline h-3 w-3" />
          References 👻
        </h4>
        {data && <span className="text-xs text-white/50">{referencesSummary(data)}</span>}
      </div>

      {demo ? (
        <p className="text-xs text-white/50">
          References load from your real lore — Wisp 👻 keeps every mention here with its date
          and source.
        </p>
      ) : unavailable ? (
        <p className="text-xs text-white/50">References unavailable right now.</p>
      ) : !data ? (
        <p className="text-xs text-white/50">Wisp 👻 is gathering references…</p>
      ) : (
        <>
          {data.entity.archived && (
            <p className="mb-2 text-xs text-amber-200/80">
              Archived card — only you see these references in-app; connected AIs don&apos;t.
              Restore the card to bring it back.
            </p>
          )}
          {(data.entity.aliases?.length || data.entity.handles) && (
            <p className="mb-2 text-xs text-white/60">
              {data.entity.aliases?.length
                ? `Also known as: ${data.entity.aliases.join(', ')}`
                : ''}
              {data.entity.handles
                ? ` ${Object.entries(data.entity.handles)
                    .map(([platform, handle]) => `${platform}: ${handle}`)
                    .join(' · ')}`
                : ''}
            </p>
          )}
          {data.entity.identityWarnings?.map((warning) => (
            <p key={warning} className="mb-2 text-xs text-amber-200/80">
              <AlertTriangle className="mr-1 inline h-3 w-3" />
              {warning}
            </p>
          ))}

          {data.chronologyFlags?.map((flag) => (
            <p key={`${flag.kind}-${flag.citationId ?? flag.detail}`} className="mb-2 text-xs text-amber-200/80">
              <AlertTriangle className="mr-1 inline h-3 w-3" />
              {flag.detail}
            </p>
          ))}

          {data.mentionCount === 0 ? (
            <p className="text-xs text-white/50">{data.emptyState ?? 'No references yet.'}</p>
          ) : (
            <>
              {referenceGroups(data).map((group) => {
                const { about, mentioned } = splitByTier(group.references);
                const renderRef = (ref: EntityReferenceItem) => (
                  <li key={ref.citationId} className="text-xs text-white/85">
                    <span className="text-white/50">{ref.dateLabel} </span>
                    {ref.title}
                    {(ref.duplicateCount ?? 0) > 0 && (
                      <span className="text-white/40"> · filed {ref.duplicateCount! + 1}×, shown once</span>
                    )}
                    <span className="block text-[11px] text-white/40">
                      {ref.provenanceLabel} · {ref.provenance} · cite {ref.citationId}
                    </span>
                  </li>
                );
                return (
                  <div key={group.key} className="mb-3">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-white/50">
                      {group.label}
                    </p>
                    {about.length > 0 && <ul className="space-y-2">{about.map(renderRef)}</ul>}
                    {mentioned.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-[11px] text-white/40">
                          Mentioned in {mentioned.length}{' '}
                          {mentioned.length === 1 ? 'story' : 'stories'} (not about{' '}
                          {data.entity.name})
                        </summary>
                        <ul className="mt-1 space-y-2">{mentioned.map(renderRef)}</ul>
                      </details>
                    )}
                  </div>
                );
              })}
              {(data.rawMentionCount ?? data.mentionCount) > data.mentionCount && (
                <p className="mt-2 text-[11px] text-white/40">
                  {data.rawMentionCount} filed rows collapsed to {data.mentionCount} unique
                  references, grouped by when they happened.
                </p>
              )}
            </>
          )}

          {data.relatedEntities.length > 0 && (
            <div className="mt-3 border-t border-border/30 pt-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-white/50">
                Related
              </p>
              <ul className="space-y-1">
                {data.relatedEntities.slice(0, 8).map((rel) => (
                  <li key={rel.id} className="text-xs text-white/80">
                    {rel.name} <span className="text-white/50">· {rel.relation}</span>
                    {rel.sharedReferenceCount > 0 && (
                      <span className="text-white/40">
                        {' '}
                        · {rel.sharedReferenceCount} shared{' '}
                        {rel.sharedReferenceCount === 1 ? 'reference' : 'references'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
