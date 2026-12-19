/**
 * Import your lore — bring existing lore into LoreBook in bulk.
 *
 * Paste memories exported from another AI assistant, notes, or a life-story
 * document (one memory or life event per paragraph, or a JSON array), or
 * upload a .txt / .md / .json file. Entries run through the same ingestion
 * pipeline as everything else, with import provenance; duplicates merge.
 */

import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileUp, Import, Loader2 } from 'lucide-react';

import { fetchJson } from '../../lib/api';
import { Button } from '../ui/button';
import {
  chunkImportEntries,
  MAX_IMPORT_ENTRY_CHARS,
  parseImportLoreInput,
} from './importLoreParse';

type ImportCounts = { created: number; merged: number; failed: number; total: number };
type ImportResponse = { counts: ImportCounts };

export function ImportLorePanel() {
  const [raw, setRaw] = useState('');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportCounts | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => (raw.trim() ? parseImportLoreInput(raw) : null), [raw]);
  const entries = parsed?.ok ? parsed.entries : [];
  const tooLongCount = entries.filter((e) => e.text.length > MAX_IMPORT_ENTRY_CHARS).length;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      setRaw(await file.text());
    } catch {
      setError('Could not read that file. Try pasting its contents instead.');
    }
  };

  const runImport = async () => {
    if (!parsed?.ok || entries.length === 0) return;
    setImporting(true);
    setError(null);
    setResult(null);
    const totals: ImportCounts = { created: 0, merged: 0, failed: 0, total: 0 };
    try {
      for (const chunk of chunkImportEntries(entries)) {
        const data = await fetchJson<ImportResponse>('/api/import/lore', {
          method: 'POST',
          body: JSON.stringify({ entries: chunk }),
        }, { timeoutMs: 120_000 });
        totals.created += data.counts.created;
        totals.merged += data.counts.merged;
        totals.failed += data.counts.failed;
        totals.total += data.counts.total;
        setResult({ ...totals });
      }
      setRaw('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Import failed partway — entries already imported stay imported; re-running is safe (duplicates merge).',
      );
      if (totals.total > 0) setResult({ ...totals });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 text-white">
      <header className="space-y-2">
        <div className="flex items-center gap-2 text-amber-300/90">
          <Import className="h-5 w-5" />
          <span className="text-xs font-semibold uppercase tracking-[0.14em]">Import your lore</span>
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">Bring your lore with you</h2>
        <p className="text-sm leading-relaxed text-white/60">
          Bring your lore from another AI or your notes and paste it here — one memory or life
          event per paragraph works best. A JSON array works too, and so does uploading a .txt,
          .md, or .json file. LoreBook files each entry into your life graph with its source
          recorded; anything it already knows merges instead of duplicating.
        </p>
      </header>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {error}
        </div>
      )}

      {result && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Imported {result.created} {result.created === 1 ? 'entry' : 'entries'}
            {result.merged > 0 && <>, merged {result.merged} already known</>}
            {result.failed > 0 && <>, {result.failed} could not be imported</>}. New lore is
            being woven into your graph now — give it a few minutes to appear everywhere.
          </p>
        </div>
      )}

      <section className="space-y-3">
        <label htmlFor="import-lore-text" className="text-sm font-medium text-white/80">
          Your lore
        </label>
        <textarea
          id="import-lore-text"
          value={raw}
          onChange={(event) => {
            setRaw(event.target.value);
            setResult(null);
          }}
          rows={12}
          placeholder={
            'I started my new job this spring and met my teammate on the first day…\n\nWe adopted a cat last summer and named her Memo…'
          }
          className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-amber-400/50 focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => void runImport()}
            disabled={importing || entries.length === 0}
            className="gap-2"
          >
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Import className="h-4 w-4" />}
            {importing
              ? 'Importing…'
              : entries.length > 0
                ? `Import ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`
                : 'Import'}
          </Button>
          <Button
            variant="outline"
            className="gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
          >
            <FileUp className="h-4 w-4 text-amber-300" />
            Upload .txt / .md / .json
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.json,text/plain,text/markdown,application/json"
            className="hidden"
            aria-label="Upload a lore file"
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
        </div>

        {parsed && !parsed.ok && <p className="text-xs text-red-300/90">{parsed.error}</p>}
        {parsed?.ok && (
          <p className="text-xs text-white/45">
            {entries.length} {entries.length === 1 ? 'entry' : 'entries'} detected
            {parsed.format === 'json' ? ' from JSON' : ', one per paragraph'}.
            {tooLongCount > 0 &&
              ` ${tooLongCount} ${tooLongCount === 1 ? 'entry is' : 'entries are'} over the ${MAX_IMPORT_ENTRY_CHARS.toLocaleString()}-character limit and will be skipped — split ${tooLongCount === 1 ? 'it' : 'them'} into smaller memories.`}
          </p>
        )}
        <p className="text-xs text-white/45">
          Tip: ask your other AI to list everything it remembers about you, then paste the list
          here. Connected agents can also transfer lore for you in bulk when you ask them.
        </p>
      </section>
    </div>
  );
}

export default ImportLorePanel;
