import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { fetchJson } from '../lib/api';

type MemorySourceEntry = {
  id: string;
  date?: string | null;
  content?: string | null;
  summary?: string | null;
  source?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Authenticated destination for a ChatGPT search/fetch citation. */
export default function MemorySource() {
  const { id = '' } = useParams();
  const [result, setResult] = useState<{
    id: string;
    entry: MemorySourceEntry | null;
  } | null>(null);

  useEffect(() => {
    if (!UUID.test(id)) return;
    let active = true;
    void fetchJson<{ entry: MemorySourceEntry }>(
      `/api/entries/${encodeURIComponent(id)}`,
      undefined,
      { cache: false }
    ).then(
      ({ entry }) => { if (active) setResult({ id, entry }); },
      () => { if (active) setResult({ id, entry: null }); }
    );
    return () => { active = false; };
  }, [id]);

  const invalid = !UUID.test(id);
  const current = result?.id === id ? result : null;
  return (
    <main className="min-h-screen bg-[#080510] px-4 py-10 text-white">
      <div className="mx-auto max-w-2xl">
        <Link to="/memories" className="text-sm text-white/65 underline">
          Back to memories
        </Link>
        {invalid || (current && !current.entry) ? (
          <p role="alert" className="mt-6 text-white/75">
            This memory is unavailable or you do not have access to it.
          </p>
        ) : !current ? (
          <p role="status" className="mt-6 text-white/65">Loading memory…</p>
        ) : current.entry ? (
          <article className="mt-6 rounded-xl border border-white/10 p-5">
            <p className="text-xs uppercase tracking-wide text-white/50">LoreBook memory source</p>
            <h1 className="mt-2 text-xl font-semibold">{current.entry.summary || 'Memory'}</h1>
            <p className="mt-2 text-sm text-white/60">
              {current.entry.date ? `Date: ${current.entry.date}` : 'Date unknown'}
              {current.entry.source ? ` · Source: ${current.entry.source}` : ''}
            </p>
            <p className="mt-5 whitespace-pre-wrap break-words text-white/85">
              {current.entry.content}
            </p>
          </article>
        ) : null}
      </div>
    </main>
  );
}
