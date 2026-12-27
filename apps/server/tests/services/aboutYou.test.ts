import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, failing: new Set<string>(), nextId: 1 }));

/** Small in-memory stand-in for the query builder, with Supabase's 1,000-row cap. */
vi.mock('../../src/services/supabaseClient', () => {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    const orders: Array<{ column: string; ascending: boolean }> = [];
    let action: 'select' | 'delete' | 'insert' | 'update' = 'select';
    let payload: any;
    let window: [number, number] = [0, 999];
    const run = () => {
      if (db.failing.has(table)) return { data: null, error: { message: `${table} unavailable` } };
      const rows = (db.tables[table] ??= []);
      if (action === 'insert') {
        const added = [payload].flat().map((row: Row) => ({ id: `row-${db.nextId++}`, ...row }));
        rows.push(...added);
        return { data: added, error: null };
      }
      const matched = rows.filter((row) => filters.every((keep) => keep(row)));
      if (action === 'delete') {
        db.tables[table] = rows.filter((row) => !matched.includes(row));
        return { data: matched, error: null };
      }
      if (action === 'update') matched.forEach((row) => Object.assign(row, payload));
      const sorted = [...matched].sort((a, b) => {
        for (const { column, ascending } of orders) {
          if (a[column] === b[column]) continue;
          return (a[column] > b[column] ? 1 : -1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      return { data: sorted.slice(window[0], Math.min(window[1], window[0] + 999) + 1), error: null };
    };
    const query: any = {
      select: () => query,
      insert: (rows: any) => { action = 'insert'; payload = rows; return query; },
      update: (patch: any) => { action = 'update'; payload = patch; return query; },
      delete: () => { action = 'delete'; return query; },
      eq: (column: string, value: any) => { filters.push((row) => row[column] === value); return query; },
      in: (column: string, values: any[]) => { filters.push((row) => values.includes(row[column])); return query; },
      gte: (column: string, value: any) => { filters.push((row) => row[column] >= value); return query; },
      order: (column: string, options?: { ascending?: boolean }) => {
        orders.push({ column, ascending: options?.ascending ?? true });
        return query;
      },
      limit: (n: number) => { window = [0, n - 1]; return query; },
      range: (start: number, end: number) => { window = [start, end]; return query; },
      then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  };
  return { supabaseAdmin: { from } };
});

import { getAboutYou, setLineHidden } from '../../src/services/aboutYou/aboutYouService';
import { revealedPreferenceService } from '../../src/services/revealedPreference/revealedPreferenceService';

const USER = 'user-1';
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const entry = (id: string, content: string, createdAt = minutesAgo(60)): Row =>
  ({ id, user_id: USER, content, date: createdAt, created_at: createdAt });
const topicKeys = async () => (await getAboutYou(USER)).topics.map((t) => t.key);

describe('About you', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    db.failing.clear();
    db.tables = { journal_entries: [entry('e1', 'I went to the gym with Jamie.')] };
  });

  it('builds on the first visit, with a quote for every topic', async () => {
    const { topics } = await getAboutYou(USER);
    expect(topics.map((t) => t.key)).toEqual(['fitness']);
    expect(topics[0].sampleEvidence[0].snippet).toContain('went to the gym');
  });

  it('refreshes when a new entry arrives, and not otherwise', async () => {
    await getAboutYou(USER);
    const rescan = vi.spyOn(revealedPreferenceService, 'rescan');
    await getAboutYou(USER);
    expect(rescan).not.toHaveBeenCalled();

    db.tables.journal_entries.push(entry('e2', 'I called my mom.', minutesAgo(-1)));
    expect(await topicKeys()).toContain('family');
    expect(rescan).toHaveBeenCalledTimes(1);
  });

  it('drops quotes from deleted entries within a day', async () => {
    await getAboutYou(USER);
    db.tables.journal_entries = [entry('e2', 'I called my mom.')];
    db.tables.preference_signals.forEach((row) => { row.updated_at = minutesAgo(25 * 60); });
    expect(await topicKeys()).toEqual(['family']);
  });

  it('uses the interests a person keeps mentioning, not only the built-in topics', async () => {
    db.tables.journal_entries.push(entry('e2', 'I played chess with Marcus.'));
    db.tables.interests = [
      { id: 'i1', user_id: USER, interest_name: 'Chess', mention_count: 3 },
      { id: 'i2', user_id: USER, interest_name: 'gym', mention_count: 5 }, // Fitness covers it
    ];
    expect((await topicKeys()).sort()).toEqual(['fitness', 'interest:chess']);
  });

  it('reads entries past the first 1,000', async () => {
    db.tables.journal_entries = Array.from({ length: 1_500 }, (_, i) =>
      entry(`e${String(i).padStart(5, '0')}`, i === 1_499 ? 'I called my mom.' : 'Quiet day.'));
    expect(await topicKeys()).toEqual(['family']);
  });

  it('keeps the last report when entries cannot be read', async () => {
    await getAboutYou(USER);
    db.failing.add('journal_entries');
    expect(await topicKeys()).toEqual(['fitness']);
  });

  it('fails instead of looking empty when the report cannot be read', async () => {
    db.failing.add('preference_signals');
    await expect(getAboutYou(USER)).rejects.toBeDefined();
  });

  it('rebuilds once when two visits arrive together', async () => {
    await Promise.all([revealedPreferenceService.rescan(USER), revealedPreferenceService.rescan(USER)]);
    expect(db.tables.preference_signals).toHaveLength(1);
  });

  it('keeps a topic marked as not true away after a rebuild, until it is undone', async () => {
    await getAboutYou(USER);
    await setLineHidden(USER, { kind: 'topic', id: 'fitness' }, true);
    await revealedPreferenceService.rescan(USER);
    expect(await topicKeys()).toEqual([]);
    await setLineHidden(USER, { kind: 'topic', id: 'fitness' }, false);
    expect(await topicKeys()).toEqual(['fitness']);
  });

  it('lists quoted statements about the person, and only hides their own', async () => {
    const base = { user_id: USER, status: 'ACTIVE', created_at: minutesAgo(5) };
    db.tables.autobiographical_meaning_artifacts = [
      { ...base, id: 's1', meaning_type: 'lesson', display_label: 'Rest helps', evidence_quotes: ['I learned rest helps.'] },
      { ...base, id: 's2', meaning_type: 'lesson', display_label: 'No quote', evidence_quotes: [] },
      { ...base, id: 's3', meaning_type: 'relationship_dimension', display_label: 'Marcus', evidence_quotes: ['x'] },
      { ...base, id: 's4', user_id: 'user-2', meaning_type: 'lesson', display_label: 'Other', evidence_quotes: ['x'] },
    ];
    expect((await getAboutYou(USER)).statements.map((s) => s.id)).toEqual(['s1']);
    expect(await setLineHidden(USER, { kind: 'statement', id: 's4' }, true)).toBe(false);
    expect(await setLineHidden(USER, { kind: 'statement', id: 's1' }, true)).toBe(true);
    expect((await getAboutYou(USER)).statements).toEqual([]);
  });

  it('shows open goals next to the topic they name', async () => {
    db.tables.goals = [
      { id: 'g1', user_id: USER, title: 'Go to the gym weekly', status: 'active', created_at: minutesAgo(1) },
      { id: 'g2', user_id: USER, title: 'Learn to sail', status: 'active', created_at: minutesAgo(2) },
      { id: 'g3', user_id: USER, title: 'Old goal', status: 'abandoned', created_at: minutesAgo(3) },
    ];
    const { goals } = await getAboutYou(USER);
    expect(goals.map((g) => [g.id, g.topic?.label ?? null])).toEqual([['g1', 'Fitness'], ['g2', null]]);
  });
});
