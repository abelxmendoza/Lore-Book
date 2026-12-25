import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  FileCheck2,
  Fingerprint,
  Quote,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useMemoryReviewQueue, type MemoryProposal } from '../../hooks/useMemoryReviewQueue';
import { copyTextToClipboard } from '../../lib/listClipboard';
import { buildMemoryReviewQueueClipboardText } from '../../lib/memoryReviewQueueClipboard';
import { cn } from '../../lib/cn';
import { MRQ_LANES, compareMrqProposals, isBulkSafeProposal, mrqLaneCounts, mrqLaneFor, type MrqLane } from '../../lib/mrqTriage';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';

type BeliefCognitionMeta = {
  rendered_proposition?: string;
  resolved_subject?: string;
  predicate?: string;
  domain?: string;
  durability?: string;
  temporal_scope?: { referenceExpression?: string; validUntil?: string; occurredAt?: string };
  attribution?: { status?: string; attributionText?: string };
  routing_target?: string;
  confirmation_requirement?: string;
  diagnostic_reasons?: string[];
};

type ProposalMeta = {
  proposal_kind?: string;
  normalized_summary?: string;
  proposed_mutation?: string;
  group_key?: string;
  group_label?: string;
  risk_reason?: string;
  sensitivity?: string;
  evidence_count?: number;
  source?: string;
  source_conversation_title?: string;
  source_message_created_at?: string | null;
  authority?: string;
  belief_cognition?: BeliefCognitionMeta;
};

function metadataFor(proposal: MemoryProposal): ProposalMeta {
  return (proposal.metadata ?? {}) as ProposalMeta;
}

function proposalLabel(kind?: string): string {
  if (!kind) return 'Proposed belief';
  return kind.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function RiskBadge({ proposal }: { proposal: MemoryProposal }) {
  const meta = metadataFor(proposal);
  const styles = {
    LOW: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200',
    MEDIUM: 'border-amber-400/25 bg-amber-400/10 text-amber-200',
    HIGH: 'border-rose-400/25 bg-rose-400/10 text-rose-200',
  } as const;
  return (
    <Badge className={styles[proposal.risk_level] ?? styles.MEDIUM} title={meta.risk_reason}>
      {proposal.risk_level.toLowerCase()} impact
    </Badge>
  );
}

interface ProposalCardProps {
  proposal: MemoryProposal;
  onApprove: (id: string) => Promise<void>;
  onReject: (id: string, reason?: string) => Promise<void>;
  onDefer: (id: string) => Promise<void>;
}

function ProposalCard({ proposal, onApprove, onReject, onDefer }: ProposalCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'reject' | 'defer' | null>(null);
  const [actionMessage, setActionMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const meta = metadataFor(proposal);
  const cognition = meta.belief_cognition;
  const belief = cognition?.rendered_proposition || meta.normalized_summary || proposal.claim_text;
  const confidence = Math.round(proposal.confidence * 100);
  const confirmationWhy = cognition?.confirmation_requirement
    ? `Confirmation: ${cognition.confirmation_requirement.replace(/_/g, ' ').toLowerCase()}`
    : meta.risk_reason;

  const act = async (action: 'approve' | 'reject' | 'defer') => {
    setBusy(action);
    setActionMessage(null);
    try {
      if (action === 'approve') await onApprove(proposal.id);
      if (action === 'reject') await onReject(proposal.id, 'User rejected the proposed belief');
      if (action === 'defer') await onDefer(proposal.id);
      setActionMessage({
        kind: 'success',
        text: action === 'approve' ? 'Belief approved.' : action === 'reject' ? 'Belief rejected.' : 'Belief deferred.',
      });
    } catch (error) {
      setActionMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'The review action failed. Please try again.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <article className="overflow-hidden rounded-xl border border-white/10 bg-black/35">
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="border-primary/25 bg-primary/10 text-primary">
                {proposalLabel(meta.proposal_kind)}
              </Badge>
              <RiskBadge proposal={proposal} />
              {meta.sensitivity && meta.sensitivity !== 'NORMAL' && (
                <Badge className="border-violet-400/25 bg-violet-400/10 text-violet-200">
                  {meta.sensitivity.toLowerCase()}
                </Badge>
              )}
              {meta.source === 'chatgpt_export' && (
                <Badge className="border-cyan-400/25 bg-cyan-400/10 text-cyan-200">
                  Your ChatGPT message
                </Badge>
              )}
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/35">
                Compiled proposition
              </p>
              <h4 className="mt-1 text-base font-medium leading-relaxed text-white">{belief}</h4>
              {(cognition?.resolved_subject || cognition?.domain || cognition?.durability) && (
                <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/50">
                  {cognition.resolved_subject && (
                    <div><dt className="inline text-white/35">Subject </dt><dd className="inline text-white/70">{cognition.resolved_subject}</dd></div>
                  )}
                  {cognition.predicate && (
                    <div><dt className="inline text-white/35">Predicate </dt><dd className="inline text-white/70">{cognition.predicate}</dd></div>
                  )}
                  {cognition.domain && (
                    <div><dt className="inline text-white/35">Domain </dt><dd className="inline text-white/70">{cognition.domain.replace(/_/g, ' ').toLowerCase()}</dd></div>
                  )}
                  {cognition.durability && (
                    <div><dt className="inline text-white/35">Durability </dt><dd className="inline text-white/70">{cognition.durability.replace(/_/g, ' ').toLowerCase()}</dd></div>
                  )}
                  {cognition.routing_target && (
                    <div><dt className="inline text-white/35">Route </dt><dd className="inline text-white/70">{cognition.routing_target.replace(/_/g, ' ').toLowerCase()}</dd></div>
                  )}
                </dl>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setExpanded(value => !value)}
            className="rounded-lg p-2 text-white/45 transition hover:bg-white/5 hover:text-white"
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide proposal evidence' : 'Show proposal evidence'}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-white/8 bg-white/[0.025] px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-white/35">Confidence</p>
            <p className="mt-0.5 text-sm font-medium text-white">{confidence}% certain</p>
          </div>
          <div className="rounded-lg border border-white/8 bg-white/[0.025] px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-white/35">Evidence</p>
            <p className="mt-0.5 text-sm font-medium text-white">
              {Math.max(1, Number(meta.evidence_count ?? 1))} {Number(meta.evidence_count ?? 1) === 1 ? 'passage' : 'passages'}
            </p>
          </div>
          <div className="rounded-lg border border-white/8 bg-white/[0.025] px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-white/35">Impact</p>
            <p className="mt-0.5 line-clamp-2 text-sm text-white/75">{confirmationWhy || 'Reversible memory update'}</p>
          </div>
        </div>

        {expanded && (
          <div className="mt-4 space-y-3 border-t border-white/8 pt-4">
            <div className="flex gap-3 rounded-lg border border-primary/15 bg-primary/[0.06] p-3">
              <FileCheck2 className="mt-0.5 h-4 w-4 flex-none text-primary" />
              <div>
                <p className="text-xs font-medium text-white">Proposed mutation</p>
                <p className="mt-0.5 text-sm leading-relaxed text-white/60">
                  {meta.proposed_mutation || `Add this memory proposal to LoreBook: ${belief}`}
                </p>
                {cognition?.attribution?.attributionText && (
                  <p className="mt-2 text-xs leading-relaxed text-amber-200/80">
                    Attribution: {cognition.attribution.attributionText}
                  </p>
                )}
                {(cognition?.temporal_scope?.referenceExpression || cognition?.temporal_scope?.validUntil) && (
                  <p className="mt-1 text-xs text-white/45">
                    Temporal
                    {cognition.temporal_scope.referenceExpression
                      ? `: ${cognition.temporal_scope.referenceExpression}`
                      : ''}
                    {cognition.temporal_scope.validUntil
                      ? ` · until ${new Date(cognition.temporal_scope.validUntil).toLocaleString()}`
                      : ''}
                  </p>
                )}
                {cognition?.confirmation_requirement && (
                  <p className="mt-1 text-xs text-white/45">
                    Why confirmation: {cognition.confirmation_requirement.replace(/_/g, ' ').toLowerCase()}
                  </p>
                )}
              </div>
            </div>
            {proposal.source_excerpt && (
              <div className="flex gap-3 p-1">
                <Quote className="mt-0.5 h-4 w-4 flex-none text-white/35" />
                <div>
                  <p className="text-xs font-medium text-white/65">Source evidence</p>
                  {meta.source_conversation_title && (
                    <p className="mt-0.5 text-[11px] text-white/35">
                      ChatGPT · {meta.source_conversation_title}
                      {meta.source_message_created_at
                        ? ` · ${new Date(meta.source_message_created_at).toLocaleDateString()}`
                        : ''}
                    </p>
                  )}
                  <blockquote className="mt-1 text-sm italic leading-relaxed text-white/50">
                    “{proposal.source_excerpt}”
                  </blockquote>
                </div>
              </div>
            )}
            {proposal.affected_claim_ids?.length > 0 && (
              <div className="flex items-center gap-2 text-xs text-amber-200/80">
                <ShieldAlert className="h-4 w-4" />
                Changes {proposal.affected_claim_ids.length} existing {proposal.affected_claim_ids.length === 1 ? 'belief' : 'beliefs'}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-white/8 bg-white/[0.02] px-4 py-3 sm:px-5">
        <Button type="button" size="sm" onClick={() => void act('approve')} disabled={busy !== null}>
          <Check className="mr-1.5 h-4 w-4" /> {busy === 'approve' ? 'Applying…' : 'Approve belief'}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => void act('reject')} disabled={busy !== null}>
          <X className="mr-1.5 h-4 w-4" /> {busy === 'reject' ? 'Rejecting…' : 'Not accurate'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void act('defer')} disabled={busy !== null} className="text-white/50">
          <Clock3 className="mr-1.5 h-4 w-4" /> {busy === 'defer' ? 'Saving…' : 'Review later'}
        </Button>
        {actionMessage && (
          <p
            className={`w-full text-xs ${actionMessage.kind === 'error' ? 'text-rose-300' : 'text-emerald-300'}`}
            role={actionMessage.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
          >
            {actionMessage.text}
          </p>
        )}
      </div>
    </article>
  );
}

type ProposalGroup = { key: string; label: string; proposals: MemoryProposal[]; evidenceCount: number };

export function MemoryReviewQueuePanel() {
  const { proposals, loading, error, refetch, approveProposal, approveProposalsBatch, rejectProposal, deferProposal } = useMemoryReviewQueue();
  const [copied, setCopied] = useState(false);
  const [batchBusyKey, setBatchBusyKey] = useState<string | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [laneFilter, setLaneFilter] = useState<MrqLane | 'all'>('all');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const visibleProposals = useMemo(
    () => proposals.filter(proposal => proposal.metadata?.proposal_integrity?.valid !== false),
    [proposals]
  );

  const groups = useMemo<ProposalGroup[]>(() => {
    const grouped = new Map<string, ProposalGroup>();
    const inLane = laneFilter === 'all' ? visibleProposals : visibleProposals.filter(p => mrqLaneFor(p) === laneFilter);
    for (const proposal of [...inLane].sort(compareMrqProposals)) {
      const meta = metadataFor(proposal);
      const key = meta.group_key || proposal.entity_id || 'related-memories';
      const current = grouped.get(key) ?? {
        key,
        label: meta.group_label || 'Related memories',
        proposals: [],
        evidenceCount: 0,
      };
      current.proposals.push(proposal);
      current.evidenceCount += Math.max(1, Number(meta.evidence_count ?? 1));
      grouped.set(key, current);
    }
    return [...grouped.values()].sort((a, b) => compareMrqProposals(a.proposals[0], b.proposals[0]) || b.proposals.length - a.proposals.length || a.label.localeCompare(b.label));
  }, [visibleProposals, laneFilter]);

  const handleCopyAll = async () => {
    const ok = await copyTextToClipboard(buildMemoryReviewQueueClipboardText(visibleProposals));
    if (!ok) return;
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return <div className="py-16 text-center text-sm text-white/45">Checking proposed beliefs…</div>;
  }

  if (error) {
    return (
      <Card className="border-rose-400/25 bg-rose-400/[0.06]">
        <CardContent className="flex flex-col items-center py-10 text-center">
          <AlertTriangle className="h-8 w-8 text-rose-300" />
          <p className="mt-3 font-medium text-white">The review queue could not be verified</p>
          <p className="mt-1 text-sm text-white/50">{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()} className="mt-4">Try again</Button>
        </CardContent>
      </Card>
    );
  }

  if (visibleProposals.length === 0) {
    return (
      <Card className="border-emerald-400/15 bg-emerald-400/[0.04]">
        <CardContent className="flex flex-col items-center py-12 text-center">
          <CheckCircle2 className="h-9 w-9 text-emerald-300" />
          <p className="mt-3 font-medium text-white">Nothing needs your review</p>
          <p className="mt-1 max-w-md text-sm text-white/45">
            LoreBook automatically filtered commands, duplicates, incomplete relationships, and low-quality extractions.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <section className="space-y-5" aria-labelledby="memory-review-heading">
      <div className="rounded-xl border border-primary/20 bg-gradient-to-br from-primary/10 via-primary/[0.04] to-transparent p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <Fingerprint className="mt-0.5 h-5 w-5 flex-none text-primary" />
            <div className="min-w-0">
              <h3 id="memory-review-heading" className="font-semibold text-white">Memory proposals</h3>
              <p className="mt-1 max-w-3xl text-sm leading-relaxed text-white/55">
                Compiled propositions awaiting confirmation. Related evidence is merged, confidence and impact are separate,
                and every card shows subject, domain, durability, and the exact mutation before you approve it.
                Approved timeline lore can refresh your Swimlanes automatically.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopyAll()}
            className={cn(
              'shrink-0 self-start',
              copied && 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10',
            )}
            title="Copy all memory proposals as plain text"
            aria-label="Copy all memory proposals"
          >
            {copied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
            {copied ? 'Copied' : 'Copy all'}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs text-white/45">
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5">{visibleProposals.length} proposals</span>
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5">{groups.length} story groups</span>
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5">
          {groups.reduce((sum, group) => sum + group.evidenceCount, 0)} evidence passages
        </span>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Triage lanes, career first">
        <button type="button" onClick={() => setLaneFilter('all')} aria-pressed={laneFilter === 'all'} className={cn('rounded-full border px-3 py-1.5 text-xs', laneFilter === 'all' ? 'border-primary bg-primary/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/55')}>All ({visibleProposals.length})</button>
        {MRQ_LANES.map(lane => (
          <button key={lane.key} type="button" onClick={() => setLaneFilter(lane.key)} aria-pressed={laneFilter === lane.key} className={cn('rounded-full border px-3 py-1.5 text-xs', laneFilter === lane.key ? 'border-primary bg-primary/15 text-white' : 'border-white/10 bg-white/[0.03] text-white/55')}>
            {lane.label} ({mrqLaneCounts(visibleProposals)[lane.key]})
          </button>
        ))}
      </div>

      {groups.map(group => {
        const headingId = `proposal-group-${group.key.replace(/[^a-z0-9_-]+/gi, '-')}`;
        return (
          <section key={group.key} className="space-y-3" aria-labelledby={headingId}>
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-white/8 pb-2">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-primary/65">Story group</p>
                <h4 id={headingId} className="mt-0.5 text-lg font-semibold text-white">{group.label}</h4>
                {group.label.startsWith('ChatGPT import') && (
                  <p className="mt-1 text-xs text-white/40">
                    Approving this group can build swimlane bars from dated chapters.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {group.proposals.filter(isBulkSafeProposal).length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={batchBusyKey === group.key}
                    onClick={() => {
                      setBatchBusyKey(group.key);
                      setBatchError(null);
                      approveProposalsBatch(group.proposals.filter(isBulkSafeProposal).map((proposal) => proposal.id))
                        .catch((error) => {
                          setBatchError(error instanceof Error ? error.message : 'The group approval failed. Please try again.');
                        })
                        .finally(() => setBatchBusyKey(null));
                    }}
                    className="border-emerald-400/30 bg-emerald-500/10 text-emerald-100 hover:bg-emerald-500/15"
                  >
                    {batchBusyKey === group.key ? 'Approving…' : `Approve safe in group (${group.proposals.filter(isBulkSafeProposal).length})`}
                  </Button>
                )}
                <p className="text-xs text-white/40">
                  {group.proposals.length} {group.proposals.length === 1 ? 'belief' : 'beliefs'} · {group.evidenceCount} evidence passages
                </p>
                {batchBusyKey === null && batchError && (
                  <p className="text-xs text-red-400/80">{batchError}</p>
                )}
              </div>
            </div>
            <div className="space-y-3">
              {group.proposals.map(proposal => (
                <ProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  onApprove={approveProposal}
                  onReject={rejectProposal}
                  onDefer={deferProposal}
                />
              ))}
            </div>
          </section>
        );
      })}
    </section>
  );
}
