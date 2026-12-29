# Chronology grouping 👻

LoreBook groups lore by **when it happened** (occurred date), never by when
it was posted, imported, or recorded.

## Rules

- **Occurred wins.** Import/recording day is never a grouping, sorting, or
  range clock. Unresolved occurrence stays **Undated**, grouped last and
  labeled — never silently dated to import day.
- **Future/impossible occurred dates are rejected** (shown undated and
  flagged), including rollover dates like Feb 31.
- **About vs mentioned.** A story that merely anchors on an entity
  ("studio near X", "longest role before X", "driving home from X") is
  tiered `mentioned`; a story with no name in its text is `linked-only`.
  Entity date ranges come from the **about** tier only, so tangential lore
  cannot fake a multi-year span. Mentioned stories stay in the record,
  collapsed under "Mentioned in N stories" in the references panel.
- **Duplicates collapse.** Same normalized content + same occurred date =
  one reference with a duplicate count and union of provenance. Same
  content under **different** occurred dates is a contradiction flag for
  owner confirm — both rows survive, nothing is auto-picked.
- **Grouping granularities:** era (canonical era ranges; outside-era lore
  falls back to its year, never forced into an era), year, month, and
  weekend (Saturday+Sunday of the same weekend group together; weekdays
  group by month). Undated is always its own last group.
- **Same-name people** are distinguished by exact alias, recorded context
  terms (relation/place/org), and known time range. A close call is
  flagged `ambiguous-same-name` for owner confirm — the system never
  guesses who someone is.

## Where it lives

- `apps/server/src/services/chronology/chronologyGrouping.ts` — pure
  grouping/tiering/dedupe/disambiguation, fully unit-tested with synthetic
  fixtures.
- `buildEntityReferences` returns `tier`/`duplicateCount` per reference,
  `mentionCount` (unique) + `rawMentionCount` (filed rows), `aboutCount`,
  `mentionedCount`, occurred-date `groups`, and `chronologyFlags`.
- The references panel renders groups in chronology order, about-tier
  first, mentioned collapsed, flags shown for confirm.

## Known remaining gap (not in this change)

`entityExtractor` still falls back to `created_at` as an extraction
timestamp when an entry has no date. That timestamp must not become an
occurred date downstream; the occurrence-clock resolver is the guard, and
extraction should carry `occurrenceStatus: 'unresolved'` instead. Tracked
as follow-up so this change stays small and collision-free.
