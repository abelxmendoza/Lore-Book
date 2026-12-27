/**
 * About you — one page about the person, from what they wrote.
 *
 * Reads stored data only: no AI call happens when the page opens. Every topic
 * and statement carries a quote, and one without a quote is left out.
 */
import { supabaseAdmin } from '../supabaseClient';
import { CATEGORIES } from '../revealedPreference/preferenceTaxonomy';
import {
  revealedPreferenceService,
  type RevealedCategory,
  type RevealedSelfReport,
} from '../revealedPreference/revealedPreferenceService';

/** Meaning types that say something about the person, not about someone else. */
const STATEMENT_TYPES = [
  'lesson', 'behavior_change', 'identity_growth', 'motivation', 'intent', 'outcome', 'progression',
] as const;
const MAX_STATEMENTS = 60;
const DISMISSED_TOPIC = 'about_you_topic';

export interface AboutYouStatement { id: string; kind: string; text: string; quote: string }
export interface AboutYouGoal {
  id: string; title: string; status: string;
  /** Related topic from the report, when the goal's title names one. */
  topic: { label: string; revealedCount: number } | null;
}
export interface AboutYouReport {
  generatedAt: string | null;
  topics: RevealedCategory[];
  statements: AboutYouStatement[];
  goals: AboutYouGoal[];
}

async function loadDismissedTopics(userId: string): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from('user_corrections')
    .select('original_value')
    .eq('user_id', userId)
    .eq('correction_type', DISMISSED_TOPIC);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.original_value as string));
}

async function loadStatements(userId: string): Promise<AboutYouStatement[]> {
  const { data, error } = await supabaseAdmin
    .from('autobiographical_meaning_artifacts')
    .select('id, meaning_type, display_label, evidence_quotes')
    .eq('user_id', userId)
    .eq('status', 'ACTIVE')
    .in('meaning_type', [...STATEMENT_TYPES])
    .order('created_at', { ascending: false })
    .limit(MAX_STATEMENTS);
  if (error) throw error;

  const seen = new Set<string>();
  const statements: AboutYouStatement[] = [];
  for (const row of data ?? []) {
    const quote = ((row.evidence_quotes as string[] | null) ?? []).find((q) => q.trim());
    const text = String(row.display_label ?? '').trim();
    const key = text.toLowerCase();
    if (!quote || !text || seen.has(key)) continue;
    seen.add(key);
    statements.push({ id: row.id as string, kind: row.meaning_type as string, text, quote });
  }
  return statements;
}

async function loadGoals(userId: string, topics: RevealedCategory[]): Promise<AboutYouGoal[]> {
  const { data, error } = await supabaseAdmin
    .from('goals')
    .select('id, title, status')
    .eq('user_id', userId)
    .in('status', ['active', 'paused'])
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return (data ?? []).map((row) => {
    const title = String(row.title);
    const topic = topics.find((t) => {
      const builtIn = CATEGORIES.find((c) => c.key === t.key);
      return builtIn ? builtIn.topic.test(title) : title.toLowerCase().includes(t.label.toLowerCase());
    });
    return {
      id: row.id as string,
      title,
      status: row.status as string,
      topic: topic ? { label: topic.label, revealedCount: topic.revealedCount } : null,
    };
  });
}

export async function getAboutYou(userId: string): Promise<AboutYouReport> {
  const [report, dismissed, statements]: [RevealedSelfReport, Set<string>, AboutYouStatement[]] =
    await Promise.all([
      revealedPreferenceService.getFreshRevealedSelf(userId),
      loadDismissedTopics(userId),
      loadStatements(userId),
    ]);
  const topics = report.categories
    .filter((c) => !dismissed.has(c.key) && c.sampleEvidence.length > 0)
    .sort((a, b) => b.revealedCount - a.revealedCount || b.statedCount - a.statedCount);
  return {
    generatedAt: report.hasData ? report.generatedAt : null,
    topics,
    statements,
    goals: await loadGoals(userId, topics),
  };
}

export type AboutYouLine = { kind: 'topic'; id: string } | { kind: 'statement'; id: string };

/**
 * Hide or bring back one line. Topics are rebuilt on every refresh, so the
 * choice is stored by topic key rather than on the row.
 */
export async function setLineHidden(userId: string, line: AboutYouLine, hidden: boolean): Promise<boolean> {
  if (line.kind === 'statement') {
    const { data, error } = await supabaseAdmin
      .from('autobiographical_meaning_artifacts')
      .update({ status: hidden ? 'REMOVED' : 'ACTIVE', updated_at: new Date().toISOString() })
      .eq('id', line.id)
      .eq('user_id', userId)
      .eq('status', hidden ? 'ACTIVE' : 'REMOVED')
      .select('id');
    if (error) throw error;
    return (data ?? []).length > 0;
  }

  const { error: clearError } = await supabaseAdmin
    .from('user_corrections')
    .delete()
    .eq('user_id', userId)
    .eq('correction_type', DISMISSED_TOPIC)
    .eq('original_value', line.id);
  if (clearError) throw clearError;
  if (!hidden) return true;

  const { error } = await supabaseAdmin.from('user_corrections').insert({
    user_id: userId,
    correction_type: DISMISSED_TOPIC,
    original_value: line.id,
    corrected_value: 'not_true',
  });
  if (error) throw error;
  return true;
}
