import { useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { Wisp, WispEmoji } from '../Wisp';
import { MAGIC_JOURNAL_PROMPTS, previewMagicMinute } from '../../lib/magicMinute';

// First-minute magic: paste anything you already have, or write your
// first journal entry / story. Instant local preview — eras, chapters,
// biography opening — before any export arrives. Nothing saves until Next.
export const MagicMinuteStep = ({ value, setValue }: { value: string; setValue: (v: string) => void }) => {
  const [woven, setWoven] = useState(false);
  const preview = useMemo(() => (woven && value.trim() ? previewMagicMinute(value) : null), [woven, value]);
  return (
    <div className="space-y-5">
      <div className="flex justify-center"><Wisp mood={preview ? 'ready' : 'weaving'} className="h-20 w-20" /></div>
      <p className="text-center text-lg text-white/75">
        60 seconds to magic <WispEmoji /> Paste anything — a bio, notes, a post — or write your
        first journal entry. Wisp instantly shows your eras, chapters, and biography opening.
        No export needed, preview is local, secrets are dropped, nothing saves until you press Next.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {MAGIC_JOURNAL_PROMPTS.map(p => (
          <button key={p} type="button" onClick={() => setValue(value ? `${value}\n${p} ` : `${p} `)}
            className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/70 hover:bg-white/10">{p}</button>
        ))}
      </div>
      <Textarea value={value} onChange={e => { setValue(e.target.value); setWoven(false); }}
        placeholder={'In 2019 I…\nIn 2024 everything changed when…\nToday I…'}
        className="min-h-[140px] bg-black/40 border-border/60 text-white placeholder:text-white/40" />
      <div className="flex justify-center">
        <Button type="button" disabled={!value.trim()} onClick={() => setWoven(true)} className="flex items-center gap-2">
          <Sparkles className="h-4 w-4" /> Weave my first chapter
        </Button>
      </div>
      {preview && (
        <div className="space-y-4 rounded-xl border border-primary/40 bg-primary/10 p-5 text-left" aria-live="polite">
          <p className="font-medium text-white">👻 Wisp found {preview.chapters.length} chapter{preview.chapters.length === 1 ? '' : 's'} in {preview.eras.length} era{preview.eras.length === 1 ? '' : 's'}{preview.droppedSecrets ? ` · ${preview.droppedSecrets} secret dropped` : ''}</p>
          {preview.eras.map(era => (
            <div key={era.name}>
              <p className="text-sm font-semibold text-primary">{era.name}</p>
              <ul className="mt-1 list-disc pl-5 text-sm text-white/75">
                {era.chapters.map((c, i) => <li key={i}>{c.title} <span className="text-white/40">({c.year} · {c.provenance})</span></li>)}
              </ul>
            </div>
          ))}
          <div>
            <p className="text-sm font-semibold text-primary">Biography preview</p>
            <p className="mt-1 text-white/85">{preview.biographyPreview}</p>
          </div>
          <p className="text-xs text-white/45">Press Next to save this as your first journal entry / story. Then start your export — Wisp keeps weaving from there.</p>
        </div>
      )}
    </div>
  );
};
