# Sidebar IA (2026-12-27)

Eleven entries, one per question a person brings to their lorebook. Pages
that answer the same question share an entry and switch with tabs. Source of
truth: `apps/web/src/utils/navSections.ts`. This replaces the 2026-12-24
grouping, which kept all 28 items in the menu.

| Entry | Tabs |
| --- | --- |
| Home | Home, About you, Recent moments |
| Chat | |
| People | Everyone, Family, Romance, Groups, Perceptions |
| Places | |
| Timeline | Life log, Timeline, Story, Anchors |
| Projects & Skills | Projects, Skills |
| LoreBooks | Library, Create, Editor (LorebookShell's own tabs) |
| Files | Documents, Photos |
| Review | To confirm, Gaps, Contradictions, Resolve, Corrections, Continuity |
| Connected AIs | Account Center tab; links to Hivemind when entitled |
| Account | links to User guide, Security, Knowledge records, Entity maintenance |

- **Kept for later, by link only:** `/quests` and `/discovery`. Do not delete.
- **Under the hood:** `/entities`, linked from Account, Memory & Data.
- **Moved out of Discovery Hub:** see `MOVED_DISCOVERY_PANELS`. The old
  `/discovery/<panel>` links redirect.
- Every other route is unchanged. The demo hides Connected AIs and Account,
  because it has no account to show.
- Admin (admin only): Ontology, Intelligence, Admin Console, Dev Console.
