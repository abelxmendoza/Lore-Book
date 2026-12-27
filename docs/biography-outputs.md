# Biography Outputs

> Vision arc: collect lore → weave chapters → print biography → carry self
> into AI. This doc covers the "print biography" step as it exists today.

## What exists today

From any compiled lorebook in your library (**Biography versions** on a book
card), LoreBook assembles six versions of that book:

| Version | What it is | Source rule |
| --- | --- | --- |
| Full memoir outline | Every chapter as an outline entry: dates, themes, opening excerpt, short-chapter gaps | All compiled chapters, chronological |
| Short bio | One-paragraph bio from the opening line of each chapter | Opening lines verbatim, chronological, capped ~180 words |
| Professional bio | Work/education chapters only | Only chapters whose source atoms are tagged `professional` or `education` |
| Family legacy | Family chapters with a hand-down framing note | Only chapters tagged `family`, `relationships`, or `friendship` |
| Era chapter book | Full chapter text grouped by era | Named era if the lore has one; otherwise grouped by decade and labeled as date-grouped |
| Timeline | Dated entries, one opening line each | Chronological; undated chapters listed last and named as a gap |

Each version downloads as **Markdown** or as a **PDF** (via the existing
compiled-lorebook PDF export, `apps/web/src/lib/downloadLorebookPdf.ts`).
The PDF is generated from your edited, approved draft, so edits are what
prints.

## Honesty contract

- **No invented facts.** Generation is deterministic
  (`apps/web/src/lib/biographyOutputs.ts`): no model call, no new prose
  about the person. Body text is copied or excerpted verbatim from the
  compiled chapters. Headings, framing lines, and gap notes are templates
  and are worded so they cannot be mistaken for facts.
- **Provenance on every section.** Each section names its source chapter
  and source refs (timeline/journal/atom ids carried on the compiled
  biography's atoms), so any excerpt can be checked against the record.
  Note the compiled chapters themselves are upstream LoreBook narrative —
  provenance lets you verify, it does not certify the chapter text.
- **Gaps are named, never filled.** If no chapter is tagged professional,
  the professional bio says "Not in your lore yet" instead of borrowing
  untagged chapters or inventing a career summary. Short chapters, undated
  chapters, and thin coverage are listed under "Gaps in your lore."
- **Draft → edit → approve → download.** Downloads stay disabled until the
  user checks that they reviewed the draft against their record. Editing
  after approving resets approval.
- **"Print" = PDF to print or keep.** LoreBook does not print, bind, or
  ship a physical book, and no copy anywhere should imply it does.

## Known limits (honest partials)

- Domain filtering depends on atom domain tags on the compiled biography.
  Demo/memoir sections carry no domain tags, so professional and family
  versions of a demo book correctly report a gap rather than guessing.
- Era grouping uses decade buckets until named eras are threaded through
  the compiled biography chapters; the heading says so when it happens.
- The short bio is opening lines in order — a starting draft, not a
  polished author bio. The user edits it into their voice.
- Versions are generated on demand. **Save unfinished to
  Autobiographies** stores the current Markdown draft in the user's
  Documents library under **Autobiographies**, marked
  `autobiography_status: unfinished`, with section provenance and named
  gaps in file metadata. Saving is storage only: it does not extract lore,
  canonize claims, approve the draft, publish it, or grant
  training/replication consent. Downloads remain separate artifacts.

## Related

- Digital twin future roadmap and consent model:
  [digital-twin-roadmap.md](digital-twin-roadmap.md)
- Compiled lorebook PDF export: `apps/web/src/lib/downloadLorebookPdf.ts`
- Generator + tests: `apps/web/src/lib/biographyOutputs.ts`,
  `apps/web/src/lib/biographyOutputs.test.ts`
- UI: `apps/web/src/components/biography/BiographyOutputsPanel.tsx`,
  wired from `apps/web/src/components/lorebook/LorebookLibraryPage.tsx`

## Curation before prose

Dates, character identities, excluded playlist titles (for example a
followed playlist mistaken for the user's own chapter), and stale lore are
confirm-only curation items. LoreBook may queue or name them with provenance,
but it must not auto-merge people, rename stored chapters, delete stale
claims, or rewrite biography prose from an unconfirmed correction. The user
confirms identity/date/title decisions; only then does a new unfinished draft
get saved.
