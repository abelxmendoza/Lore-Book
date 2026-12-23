# Legacy code map — preserved drafts

Status: **preserved draft — revisit.** Nothing here is deleted or moved.
These clusters are unreachable from the app entry (`apps/web/src/main.tsx`),
so they do not ship in the production bundle (verified 2026-12-21: vite
build output contains none of their distinctive strings). They are set
aside in tooling only — `tsconfig.json` exclude, ESLint ignores, and
`.prettierignore` in `apps/web/` — so typecheck/lint/format signal stays
on live code. To re-adopt a cluster, remove its lines from those three
places and wire it into a route.

Frozen snapshot: branch **`legacy/pre-declutter`** at `e59faee`
(2026-12-21), the state of main before the declutter audit. The code
below also remains in main; the branch is the untouched draft copy.

Counts from the 2026-12-21 read-and-classify inventory
(~307 unreachable production files, ~40k LOC total across all clusters,
including the held feature-surface orphans listed last).

## Set aside in tooling

### Autopilot — `apps/web/src/components/autopilot/` (6 files, 335 LOC)

Daily plan card, weekly strategy, monthly course correction, risk
alerts, momentum graph. A life-coaching/planning layer. Conflicts with
the current product stance (shared memory, not advice) but preserved as
a draft direction.

### Harmonization — `apps/web/src/harmonization/` + `apps/web/src/components/harmonized/` (10 files, 233 LOC)

Context/provider/reducer for "harmonizing" surfaces plus Smart* chips
and cards. No live consumer; the system never landed.

### Future surfaces sketchbook — `apps/web/src/components/_future-surfaces/` (30 files, 1,617 LOC)

Design sketches, stub-grade code, real concepts: Memory Fabric (3D lore
graph), motif heatmap, correlation graph, neon-notebook arc/character
linkers with auto-tag suggestions, evolution panel. Concepts align with
a future "Your Lore" analytics surface if rebuilt properly.

### Timeline v2 — `apps/web/src/components/timeline-v2/` (8 files, 1,341 LOC)

Abandoned timeline rewrite with linear/tree/graph modes. The live
timeline is elsewhere (`InsightTimelineView`, `MemoryTimeline`,
`TimelinePanel`).

### Timeline hierarchy — `apps/web/src/components/timeline-hierarchy/` (6 files, 2,127 LOC)

9-layer hierarchy panel (era → saga → arc → …) with node editor drawer,
create/detail modals, tree view. Concept worth revisiting: nested
life-structure editing.

## Not set aside (mixed live/dead — directory exclusion unsafe)

### Timeline components — `apps/web/src/components/timeline/` (81 files, ~22,435 LOC)

Contains ~30 live files alongside ~31 unreachable ones, so the whole
directory stays in typecheck/lint. Salvageable ideas in the unreachable
half, for the reconstruction backlog:

- **EmotionHeatmap** — mood-intensity heatmap over timeline lanes
  (mood→intensity map: excited 0.9, angry 0.85, anxious 0.8, happy 0.7,
  sad 0.6, calm 0.4, default 0.5). The live timeline lacks an emotion
  layer.
- **EraBands** — horizontal era/saga/arc bands above the timeline,
  click-to-select, synced to scroll offset and pixels-per-day.
  **Wired Dec 22, 2026** via the `SwimlaneEraBands` adapter (era + arc
  rows embedded in the swimlane canvas; saga row awaits a data source).
  The original draft file stays preserved untouched.
- **DateRuler** — date axis with adaptive monthly/quadrennial ticks,
  click-to-jump (tick builders survive live in `timelineRulerTicks.ts`).
- Other modes worth remembering as concepts, not code: color-coded,
  graph, list, card, vertical, chronology, story views; void-memory
  overlay; voice-memo markers; identity pulse; drift tags.

### Old chat, memoir, dead pages, support orphans

Superseded chat components (compatibility shims point at
`features/chat/`), memoir components (mostly re-export shims; the real
`MemoirGenerator` called **`POST /api/naming/memoir`** with
`{ focus?, period?: { from, to } }` and rendered `{ memoir }` — verify
the server route still exists before rebuilding UI), dead pages
(about/persona/unrouted onboarding/Perceptions shim), and hooks/api/lib
support orphans tied to the clusters above. All preserved in place;
none excluded from tooling yet because several directories mix live and
dead files.

## Held for product decisions

~90 feature-surface orphans (~9,500 LOC): quests, romantic, events,
characters extras, entity-resolution, narrative, composer, identity,
search/HQI, onboarding components, admin extras, integrations cards,
subscription, settings panels, continuity, contradiction-alert, canon,
verification, biography generator, story book, relationship/skill/group
networks, perception lens, ontology panel, voids, reactions, threads,
locations, family modal, github cards, billing button, landing
section, persona panel.

These are alternate/older implementations of surfaces that either exist
live in another form or await nav decisions (keep-and-wire vs leave as
draft). Entity-resolution, continuity, and contradiction-alert panels
embody the Memory Review Queue governance idea — read them before
designing the Connected-AIs governance home. Onboarding
ImportWizard/QuickStart matter because the `/onboarding` route has zero
inbound links; wiring it is a product call.

## Known wart

`apps/web/src/components/canon/CanonToggle.tsx` imports a nonexistent
`../ui/popover`. It only survives because it is unreachable. It is in
the held canon cluster, so it is not tooling-excluded; typecheck will
keep flagging it until the canon surface gets a product decision.

## Newly aside — duplicate-surface collapse (2026-12-21)

Redirects only; nothing deleted. Canonical doors: Account Center tabs
(privacy / integrations / subscription / data), `/upgrade`,
`/discovery/continuity`, `/memories`. Redirected: `/privacy`,
`/settings/integrations`, `/subscription`, `/pricing`, `/continuity`,
`/events`.

Newly unreachable, preserved in tree as drafts:

- `apps/web/src/components/security/PrivacySettings.tsx` — former
  `/privacy` page. Its toggles wrote to `/api/privacy/settings`, which
  did not exist server-side, so they never persisted; that endpoint is
  now a compat alias onto the same `user_privacy_settings` storage as
  canonical `/api/user/privacy-settings`. Also held the duplicate
  export/delete-account door (canonical: Account Center Data & Export).
- `apps/web/src/features/integrations/IntegrationSettingsPage.tsx` —
  former `/settings/integrations` page (same IntegrationsStack as the
  Account Center tab).
- App-shell `subscription` / `pricing` / `continuity` surfaces remain
  renderable in `pages/App.tsx` but no route or sidebar entry leads to
  them; `SubscriptionManagement`, `PricingPage`, and
  `ContinuityDashboard` (also live via Discovery) are preserved.

## Newly aside — home rebuild (2026-12-22)

Home now leads with connected AIs + biography/current role, one review
queue, recent conversations. Removed from home, preserved in tree:

- Ranking panels (Who matters most / Working toward / How you're growing)
  — were inline in `HomeScreen.tsx`; data hooks (`useQuests`,
  `skillsApi`, `fetchCharacterList`) remain live elsewhere.
- `WhatChangedHomeCard` (inline) + `api/whatChanged.ts` — "while you
  were away" card; revisit as a review-queue section if wanted.
- Full `XConnectionPanel` on home — still live in Account →
  Integrations; home links there instead.
- `components/career/CareerHomeCard.tsx` — replaced on home by
  `components/home/CurrentRoleLine.tsx` with honest basis labeling
  (marked-current vs most-recent-in-documents).

## Newly aside — account 6→3 tabs (2026-12-22)

Account Center is now three tabs: Profile (absorbs Subscription as
Plan & Billing), Connected AIs & Imports (absorbs Integrations + the
ChatGPT import entry), Memory & Data (absorbs Privacy/Activity/Data &
Export, plus the Living Memory panel moved from Discovery). Legacy
`?tab=` values resolve via `apps/web/src/lib/accountTabs.ts`;
`/discovery/living-memory` redirects to `/account?tab=memory`.
Nothing deleted.

Removed from the UI, preserved in tree / server:

- Fake privacy toggles (profile visibility, show email, allow data
  sharing, two-factor authentication) — formerly inline in
  `AccountCenter.tsx` (with its `ToggleRow`). They persisted to
  `user_privacy_settings` via `/api/user/privacy-settings` (and the
  `/api/privacy/settings` compat alias) but had zero consumers; the
  2FA toggle enforced nothing. The endpoints, the
  `fetchPrivacySettings`/`updatePrivacySettings` client functions in
  `apps/web/src/api/user.ts`, and the stored rows remain untouched —
  re-adopt only with a real consumer (e.g. actual MFA enrollment).
- `apps/web/src/components/security/PrivacySettings.tsx` and
  `PrivacySecurityPage.tsx` remain as before (see duplicate-surface
  entry above); their account links now point at `?tab=memory`.
- Discovery's Living Memory panel entry: `LivingMemoryPanel.tsx`
  itself is live again inside Account → Memory & Data; only its
  Discovery route/registry entry was replaced by a redirect.

## Newly aside — ChatGPT export reminder popup (2026-12-22)

Removed from rendering at Abel's direction: the floating
"Your ChatGPT export may be ready" reminder (Import export /
Remind in 3 days / Stop reminders) no longer mounts in
`apps/web/src/pages/App.tsx`. Nothing deleted:

- `apps/web/src/components/account/ChatGPTExportReminder.tsx`
  (+ its test) preserved, now unmounted.
- Reminder state/API/server service
  (`api/chatGPTExportReminder.ts`,
  `chatGPTExportReminderService.ts`) untouched; onboarding and
  ChatGPT lore migration still record `requested` state.
- ChatGPT export import itself stays reachable via Account →
  Connected AIs & Imports. Re-adopt by re-mounting the component
  in `App.tsx`.
