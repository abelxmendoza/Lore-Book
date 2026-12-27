# Chronology Curation

Every integration (chat, email, social, music, maps, events, movies,
calendar, photos, notes, GitHub, health, messages, travel, journal) feeds the
same chronology rules in
`apps/server/src/services/chronologyAuthority/integrationChronologyCuration.ts`:

- **Occurred time beats post time beats import time.** Import time is never
  event time.
- **Weekend/relative posts** ("this weekend", "last night") become bounded
  ranges relative to the post date, marked `needs_confirmation` — never an
  exact invented day.
- **Journal/calendar/event/movie records** may use their stated date at day
  precision.
- **Impossible or future dates are rejected**, never rolled over or guessed.
- **Contradictions** (same subject + predicate, different values) are queued
  confirm-only with provenance from every source. History is kept; stale
  claims are superseded by user confirmation, not silently deleted.
- **Time queries** answer with date or range plus provenance, and say
  "undated" when the lore has no event date.
- Character merges, excluded-title renames, and stale-lore supersession stay
  confirm-only curation, feeding unfinished autobiography drafts only after
  the user confirms.
