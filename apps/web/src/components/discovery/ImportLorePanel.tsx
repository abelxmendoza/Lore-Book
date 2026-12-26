/**
 * Import your lore — bring existing lore into LoreBook in bulk.
 *
 * Paste memories exported from another AI assistant, notes, or a life-story
 * document (one memory or life event per paragraph, or a JSON array), or
 * upload a .txt / .md / .json file. Entries run through the same ingestion
 * pipeline as everything else, with import provenance; duplicates merge.
 */

import { useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Copy, FileUp, Import, Loader2, Mail, Sparkles } from 'lucide-react';

import { fetchJson } from '../../lib/api';
import { Button } from '../ui/button';
import { isEmailFile, parseEmailHistory } from './emailHistoryParse';
import { isSocialFile, parseSocialHistory } from './socialHistoryParse';
import {
  chunkImportEntries,
  MAX_IMPORT_ENTRY_CHARS,
  parseImportLoreInput,
} from './importLoreParse';

type ImportCounts = { created: number; merged: number; failed: number; total: number };
type ImportResponse = { counts: ImportCounts };

export function ImportLorePanel() {
  const [raw, setRaw] = useState('');
  const [emailEntries, setEmailEntries] = useState<ReturnType<typeof parseEmailHistory>['entries'] | null>(null);
  const [emailCount, setEmailCount] = useState(0);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportCounts | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [socialEntries, setSocialEntries] = useState<ReturnType<typeof parseSocialHistory>['entries'] | null>(null);
  const [socialCount, setSocialCount] = useState(0);
  const [socialPlatform, setSocialPlatform] = useState('');
  const [copiedSocial, setCopiedSocial] = useState(false);
  const socialAgentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then audit the social accounts I have already connected (Instagram, Facebook, Threads, X) read-only and turn my own posts and profile history into lore fast: preview dated stories with me first, ingest only the ones I approve via LoreBook MCP with import:social provenance, and let duplicates merge and the Memory Review Queue guard canon. Privacy: my own posts only — never DMs, never other people\'s private content, no precise locations, no codes, password resets, or secrets, and flag stale/public profile info instead of importing it as fact.';
  const copySocialPrompt = async () => { try { await navigator.clipboard.writeText(socialAgentPrompt); setCopiedSocial(true); } catch { setError('Copy failed — select the prompt text manually.'); } };
  const [dragging, setDragging] = useState(false);
  const agentPrompt = 'Connect to my LoreBook (https://lorebookai.com/agent-onboarding/SKILL.md), then help me import my email history: guide me to export Gmail (Google Takeout, Mail only) or Yahoo (.mbox via Thunderbird/Apple Mail), parse headers only, preview the dated stories with me, and ingest the ones I approve via LoreBook MCP. Never import codes, password resets, or secrets.';
  const copyAgentPrompt = async () => { try { await navigator.clipboard.writeText(agentPrompt); setCopied(true); } catch { setError('Copy failed — select the prompt text manually.'); } };

  const parsed = useMemo(() => (raw.trim() ? parseImportLoreInput(raw) : null), [raw]);
  const entries = socialEntries ?? emailEntries ?? (parsed?.ok ? parsed.entries : []);
  const tooLongCount = entries.filter((e) => e.text.length > MAX_IMPORT_ENTRY_CHARS).length;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      const text = await file.text();
      if (isSocialFile(file.name, text)) {
        const { platform, posts, entries: stories } = parseSocialHistory(file.name, text);
        setSocialPlatform(platform);
        setSocialCount(posts.length);
        setSocialEntries(stories);
        setEmailEntries(null);
        setRaw('');
        if (stories.length === 0) setError('No dated posts found in that social export — your own posts only are read, DMs and locations are dropped, and the file never leaves your browser.');
        return;
      }
      if (isEmailFile(file.name, text)) {
        const { headers, entries: stories } = parseEmailHistory(text, 'import:email');
        setEmailCount(headers.length);
        setEmailEntries(stories);
        setSocialEntries(null);
        setRaw('');
        if (stories.length === 0) setError('No dated life stories found in that mailbox file — headers only are read, bodies never leave your browser.');
        return;
      }
      setEmailEntries(null);
      setSocialEntries(null);
      setRaw(text);
    } catch {
      setError('Could not read that file. Try pasting its contents instead.');
    }
  };

  const runImport = async () => {
    if (entries.length === 0) return;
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
      setEmailEntries(null);
      setSocialEntries(null);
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


      <section aria-label="Import email history" className="space-y-4 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Mail className="h-5 w-5 text-amber-300" /><h3 className="text-lg font-semibold">Your inbox is your life history</h3></div>
        <p className="text-sm text-white/65">Fast, easy, private: headers only, bodies never leave your browser, no password. Preview every story before importing.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Export: <a className="text-amber-300 underline" href="https://takeout.google.com/settings/takeout/custom/mail" target="_blank" rel="noreferrer">Gmail — Google Takeout (Mail only)</a> or Yahoo via Thunderbird/Apple Mail (.mbox).</li>
          <li>Drop the .mbox/.eml file here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-amber-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>.</li>
          <li>Review the dated stories below, then Import. Duplicates merge; review queue guards canon.</li>
        </ol>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-amber-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Connect your AI once, paste this prompt, and your agent guides the export and imports approved stories via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copyAgentPrompt()}><Copy className="h-4 w-4" />{copied ? 'Copied ✓' : 'Copy agent prompt'}</Button>
        </div>
      </section>

      <section aria-label="Import social history" className="space-y-4 rounded-2xl border border-violet-400/30 bg-violet-400/[0.06] p-5"
        onDragOver={(e)=>{e.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={(e)=>{e.preventDefault();setDragging(false);void onFile(e.dataTransfer.files?.[0]);}}>
        <div className="flex items-center gap-2"><Camera className="h-5 w-5 text-violet-300" /><h3 className="text-lg font-semibold">Your socials are your life history too</h3></div>
        <p className="text-sm text-white/65">Fast, easy, private: your own posts only — no DMs, no other people's private content, no precise locations, no password. Preview every story before importing; duplicates merge and the review queue guards canon.</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-white/75">
          <li>Fastest: let your connected AI audit Instagram / Facebook / Threads / X read-only (prompt below) — no export wait.</li>
          <li>Or export: <a className="text-violet-300 underline" href="https://accountscenter.meta.com/info_and_permissions/dyi/" target="_blank" rel="noreferrer">Instagram/Facebook/Threads — Download your information</a> or your X archive, then drop the posts .json here{dragging ? ' — release to preview!' : ''} or <button type="button" className="text-violet-300 underline" onClick={()=>fileInputRef.current?.click()}>choose a file</button>.</li>
          <li>Review the dated stories below, then Import. Stale or public profile info gets flagged, not imported as fact.</li>
        </ol>
        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
          <p className="flex items-center gap-2 text-sm font-medium"><Sparkles className="h-4 w-4 text-violet-300" /> Easiest: let your AI do it</p>
          <p className="mt-1 text-xs text-white/55">Connect your AI and socials once, paste this prompt, and your agent audits read-only, previews stories with you, and imports approved ones via MCP.</p>
          <Button variant="outline" className="mt-2 gap-2 border-white/15 bg-white/[0.03] text-white hover:bg-white/10" onClick={()=>void copySocialPrompt()}><Copy className="h-4 w-4" />{copiedSocial ? 'Copied ✓' : 'Copy social agent prompt'}</Button>
        </div>
      </section>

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
            Upload .txt / .md / .json / .mbox
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.json,.mbox,.eml,text/plain,text/markdown,application/json"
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
        {emailEntries && emailEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your inbox is your life history: {emailCount} messages became {emailEntries.length} dated
              stories below. Headers only — bodies never left your browser, codes and password resets
              were dropped. Review, then import. Yahoo/Gmail: export a mailbox (.mbox) from Thunderbird,
              Apple Mail, or Google Takeout and drop it here — no password needed.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {emailEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
        )}

        {socialEntries && socialEntries.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/60">
              Your socials are your life history: {socialCount} {socialPlatform} posts became {socialEntries.length} dated
              stories below. Own posts only — DMs, locations, codes and secrets were dropped, and the
              export never left your browser. Review, then import; the review queue guards canon.
            </p>
            <ul className="max-h-40 space-y-1 overflow-auto text-xs text-white/50">
              {socialEntries.map((e) => (
                <li key={`${e.occurredAt}-${e.text}`}>{e.occurredAt} — {e.text}</li>
              ))}
            </ul>
          </div>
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
