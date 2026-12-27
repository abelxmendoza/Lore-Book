import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';

import {
  fetchAboutYou,
  setAboutYouLineHidden,
  type AboutYouLine,
  type AboutYouQuote,
  type AboutYouReport,
  type AboutYouTopic,
} from '../../api/aboutYou';
import { useShouldUseMockData } from '../../hooks/useShouldUseMockData';
import { MOCK_ABOUT_YOU } from '../../mocks/aboutYou';
import { LoadingSkeleton } from '../discovery/LoadingSkeleton';
import { Button } from '../ui/button';

const TREND_THRESHOLD = 0.01;
const FIRST_ITEMS = 8;

const STATEMENT_LABELS: Record<string, string> = {
  lesson: 'Lesson',
  behavior_change: 'Change',
  identity_growth: 'Growth',
  motivation: 'Why',
  intent: 'Intention',
  outcome: 'Outcome',
  progression: 'Progress',
};

const times = (n: number) => (n === 1 ? 'once' : `${n} times`);
const lineKey = (line: AboutYouLine) => `${line.kind}:${line.id}`;

function describeTopic({ statedCount, revealedCount, dislikedCount, alignmentLabel }: AboutYouTopic): string {
  if (statedCount === 0 && revealedCount === 0) return `You said you dislike this ${times(dislikedCount)}.`;
  if (revealedCount === 0) return `You said it matters ${times(statedCount)}, and have not written about doing it.`;
  if (statedCount === 0) return `You wrote about doing this ${times(revealedCount)}, and never called it important.`;
  const counts = `You said it matters ${times(statedCount)} and wrote about doing it ${times(revealedCount)}.`;
  return alignmentLabel === 'weakly_aligned' ? `${counts} You talk about it more than you do it.` : counts;
}

function Quote({ quote }: { quote: AboutYouQuote }) {
  const date = quote.occurredAt ? new Date(quote.occurredAt) : null;
  return (
    <blockquote className="border-l-2 border-white/15 pl-3 text-sm leading-relaxed text-white/70">
      “{quote.snippet}”
      <footer className="mt-0.5 text-xs text-white/50">
        {quote.source === 'chat' ? 'Chat' : 'Journal'}
        {date && !Number.isNaN(date.getTime()) &&
          `, ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`}
      </footer>
    </blockquote>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-white">{title}</h2>
        <p className="text-sm text-white/60">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function ShowMore<T>({ items, children }: { items: T[]; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FIRST_ITEMS);
  return (
    <>
      <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]">
        {shown.map(children)}
      </ul>
      {items.length > FIRST_ITEMS && (
        <Button variant="ghost" size="sm" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </Button>
      )}
    </>
  );
}

export function AboutYouPage() {
  const demo = useShouldUseMockData();
  const [report, setReport] = useState<AboutYouReport | null>(demo ? MOCK_ABOUT_YOU : null);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    if (demo) {
      setReport(MOCK_ABOUT_YOU);
      return;
    }
    setReport(null);
    try {
      setReport(await fetchAboutYou());
    } catch {
      setFailed(true);
    }
  }, [demo]);

  useEffect(() => {
    void load();
  }, [load]);

  const mark = (line: AboutYouLine, hide: boolean) =>
    setHidden((current) => {
      const next = new Set(current);
      if (hide) next.add(lineKey(line));
      else next.delete(lineKey(line));
      return next;
    });

  const setLineHidden = async (line: AboutYouLine, hide: boolean) => {
    setSaveError(null);
    mark(line, hide);
    if (demo) return;
    try {
      await setAboutYouLineHidden(line, hide);
    } catch {
      mark(line, !hide);
      setSaveError('That change was not saved. Try again.');
    }
  };

  /** The line itself, or what replaces it once it is marked as not true. */
  const line = (target: AboutYouLine, name: string, body: ReactNode) => (
    <li key={lineKey(target)} className="flex items-start gap-3 p-4">
      {hidden.has(lineKey(target)) ? (
        <>
          <p className="flex-1 self-center text-sm text-white/60">Removed “{name}”.</p>
          <Button variant="ghost" size="sm" onClick={() => void setLineHidden(target, false)}>Undo</Button>
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1 space-y-2">{body}</div>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 text-white/60"
            aria-label={`Not true: ${name}`}
            onClick={() => void setLineHidden(target, true)}
          >
            Not true
          </Button>
        </>
      )}
    </li>
  );

  const header = (
    <header>
      <h1 className="text-2xl font-bold text-white">About you</h1>
      <p className="mt-1 text-sm text-white/60">
        What your own writing says about you. Every line comes with the words it is based on.
      </p>
    </header>
  );

  if (failed) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        {header}
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          <p>This page could not load. Nothing you wrote is affected.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>Try again</Button>
        </div>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        {header}
        <div role="status" aria-label="Loading About you"><LoadingSkeleton /></div>
      </div>
    );
  }

  const { topics, statements, goals } = report;
  const visibleTopics = topics.filter((t) => !hidden.has(lineKey({ kind: 'topic', id: t.key })));
  const growing = visibleTopics.filter((t) => t.trend > TREND_THRESHOLD);
  const fading = visibleTopics.filter((t) => t.trend < -TREND_THRESHOLD);

  return (
    <div className="mx-auto max-w-3xl space-y-10" data-testid="about-you">
      {header}
      {saveError && <p role="alert" className="text-sm text-red-300">{saveError}</p>}

      {topics.length === 0 && statements.length === 0 && goals.length === 0 && (
        <p className="rounded-xl border border-white/10 bg-white/[0.03] p-6 text-sm text-white/70">
          Nothing here yet. Tell Chat about your days, and what you say and do will show up here.
        </p>
      )}

      {topics.length > 0 && (
        <Section title="What you say and what you do" hint="Topics that come up in your entries and chats.">
          <ShowMore items={topics}>
            {(topic) => {
              const [first, ...rest] = topic.sampleEvidence;
              return line({ kind: 'topic', id: topic.key }, topic.label, (
                <>
                  <h3 className="font-medium text-white">{topic.label}</h3>
                  <p className="text-sm text-white/70">{describeTopic(topic)}</p>
                  {first && <Quote quote={first} />}
                  {rest.length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-sm text-white/60 hover:text-white">More quotes</summary>
                      <div className="mt-2 space-y-2">
                        {rest.map((quote) => (
                          <Quote key={`${quote.sourceId}:${quote.signalType}`} quote={quote} />
                        ))}
                      </div>
                    </details>
                  )}
                </>
              ));
            }}
          </ShowMore>
        </Section>
      )}

      {statements.length > 0 && (
        <Section title="In your own words" hint="Lessons, intentions and changes you have written about.">
          <ShowMore items={statements}>
            {(statement) =>
              line({ kind: 'statement', id: statement.id }, statement.text, (
                <>
                  <p className="text-xs font-medium text-primary">{STATEMENT_LABELS[statement.kind] ?? 'Note'}</p>
                  <h3 className="font-medium text-white">{statement.text}</h3>
                  <blockquote className="border-l-2 border-white/15 pl-3 text-sm leading-relaxed text-white/70">
                    “{statement.quote}”
                  </blockquote>
                </>
              ))
            }
          </ShowMore>
        </Section>
      )}

      {(growing.length > 0 || fading.length > 0) && (
        <Section title="Growing and fading" hint="The last 30 days, next to the 60 days before.">
          <div className="grid gap-3 sm:grid-cols-2">
            <TrendList icon={<TrendingUp className="h-4 w-4 text-emerald-400" aria-hidden />} title="More of lately" topics={growing} />
            <TrendList icon={<TrendingDown className="h-4 w-4 text-amber-400" aria-hidden />} title="Less of lately" topics={fading} />
          </div>
        </Section>
      )}

      {goals.length > 0 && (
        <Section title="Your goals" hint="The goals you set, next to what your entries show.">
          <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]">
            {goals.map((goal) => (
              <li key={goal.id} className="p-4">
                <h3 className="font-medium text-white">{goal.title}</h3>
                <p className="mt-1 text-sm text-white/60">
                  {goal.status === 'paused' && 'Paused. '}
                  {goal.topic
                    ? `You wrote about doing ${goal.topic.label} ${times(goal.topic.revealedCount)}.`
                    : 'No matching topic in your entries yet.'}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function TrendList({ icon, title, topics }: { icon: ReactNode; title: string; topics: AboutYouTopic[] }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <h3 className="flex items-center gap-2 text-sm font-medium text-white">{icon}{title}</h3>
      <p className="mt-2 text-sm text-white/70">
        {topics.length > 0 ? topics.map((t) => t.label).join(', ') : 'Nothing right now.'}
      </p>
    </div>
  );
}
