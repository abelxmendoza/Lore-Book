import { useMemo, useState } from 'react';
import { Download, FileText, Loader2, Save } from 'lucide-react';
import {
  BIOGRAPHY_OUTPUTS,
  generateBiographyOutput,
  markdownToPdfSections,
  type BiographyOutputKind,
  type BiographySourceChapter,
} from '../../lib/biographyOutputs';
import { downloadLorebookPdf } from '../../lib/downloadLorebookPdf';
import { cn } from '../../lib/cn';
import { fetchJson } from '../../lib/api';

/**
 * Biography versions of one compiled lorebook: pick a version, review the
 * draft against its provenance, edit it, approve it, then download it as
 * Markdown or as a PDF to print or keep.
 *
 * Honest limits, stated in the UI: body text comes only from the compiled
 * chapters (nothing is invented to fill a gap), and "print" is a PDF —
 * LoreBook does not print or ship a physical book.
 */
export function BiographyOutputsPanel({
  bookTitle,
  chapters,
}: {
  bookTitle: string;
  chapters: BiographySourceChapter[];
}) {
  const [kind, setKind] = useState<BiographyOutputKind>('full-memoir-outline');
  const [editedMarkdown, setEditedMarkdown] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const output = useMemo(
    () => generateBiographyOutput(kind, bookTitle, chapters),
    [kind, bookTitle, chapters]
  );
  const markdown = editedMarkdown ?? output.markdown;
  const activeDescription =
    BIOGRAPHY_OUTPUTS.find((candidate) => candidate.kind === kind)?.description ?? '';

  const selectKind = (next: BiographyOutputKind) => {
    setKind(next);
    setEditedMarkdown(null);
    setApproved(false);
    setError(null);
    setSavedMessage(null);
  };


  const saveUnfinished = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSavedMessage(null);
    try {
      const result = await fetchJson<{ message: string }>('/api/documents/autobiographies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: output.title,
          markdown,
          kind,
          sourceBookTitle: bookTitle,
          provenance: output.sections.map((section) => section.provenance),
          gaps: output.gaps,
        }),
      });
      setSavedMessage(result.message);
    } catch {
      setError('Saving to Autobiographies failed. Your draft is still here — try again.');
    } finally {
      setSaving(false);
    }
  };

  const downloadMarkdown = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${output.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const downloadPdf = async () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    setError(null);
    try {
      const sections = markdownToPdfSections(markdown);
      await downloadLorebookPdf(output.title, sections);
    } catch {
      setError('PDF download failed. Your edited draft is still here — try again.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="space-y-4 text-left">
      <div>
        <h3 className="text-base font-semibold text-white">Biography versions</h3>
        <p className="mt-1 text-sm leading-relaxed text-white/60">
          Six versions of “{bookTitle}”, assembled only from its {output.sourceChapterCount}{' '}
          compiled chapter{output.sourceChapterCount === 1 ? '' : 's'} — nothing is invented to
          fill a gap, and every section names its source. Edit the draft, approve it, then
          download it as Markdown or as a PDF to print or keep, or save it unfinished under Documents → Autobiographies. LoreBook gives you the file; it
          does not print or ship a physical book.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Biography version">
        {BIOGRAPHY_OUTPUTS.map((candidate) => (
          <button
            key={candidate.kind}
            type="button"
            role="tab"
            aria-selected={kind === candidate.kind}
            onClick={() => selectKind(candidate.kind)}
            className={cn(
              'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
              kind === candidate.kind
                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/25 hover:text-white/85'
            )}
          >
            {candidate.label}
          </button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-white/45">{activeDescription}</p>

      {output.gaps.length > 0 && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-100/90">
          <p className="font-medium">Gaps in your lore for this version:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {output.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      <label className="block">
        <span className="mb-1.5 block text-xs font-mono uppercase tracking-wide text-white/40">
          Draft — yours to edit
        </span>
        <textarea
          value={markdown}
          onChange={(event) => {
            setEditedMarkdown(event.target.value);
            setApproved(false);
          }}
          rows={16}
          className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 font-mono text-xs leading-relaxed text-white/85 outline-none focus:border-emerald-400/40"
        />
      </label>

      <label className="flex cursor-pointer items-start gap-2.5 text-sm text-white/70">
        <input
          type="checkbox"
          checked={approved}
          onChange={(event) => setApproved(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500"
        />
        <span>
          I reviewed this draft against my record and approve this version for download. I
          understand it is a draft assembled from my compiled lore, not a verified biography.
        </span>
      </label>

      {error && (
        <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-100/90">
          {error}
        </div>
      )}

      {savedMessage && (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100/90">
          {savedMessage}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void saveUnfinished()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white/85 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save unfinished to Autobiographies
        </button>
        <button
          type="button"
          disabled={!approved}
          onClick={downloadMarkdown}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white/85 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <FileText className="h-4 w-4" />
          Download Markdown
        </button>
        <button
          type="button"
          disabled={!approved || downloadingPdf}
          onClick={() => void downloadPdf()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {downloadingPdf ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          Download PDF to print or keep
        </button>
      </div>
    </div>
  );
}
