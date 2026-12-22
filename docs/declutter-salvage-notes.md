# Declutter salvage notes (2026-12-21)

Ideas preserved from unreachable code deleted in the clear-cut declutter.
Full source remains on the `legacy/pre-declutter` branch (at e59faee).
Nothing below is wired into the live app; these are concepts for the
reconstruction backlog, not features.

## Timeline visualizations (from deleted timeline rewrites)

- **EmotionHeatmap** — mood-intensity heatmap over timeline lanes:
  entries + lanes + date range + pixels-per-day, with a mood→intensity
  map (excited 0.9, angry 0.85, anxious 0.8, happy 0.7, sad 0.6,
  calm 0.4, default 0.5). The live timeline lacks an emotion layer.
- **EraBands** — horizontal era/saga/arc bands above the timeline,
  click-to-select band, synced to scroll offset and pixels-per-day.
- **DateRuler** — date axis with adaptive monthly/quadrennial ticks
  (tick builders survive live in `timelineRulerTicks.ts`), click-to-jump.
- **Hierarchy node editor** — drawer for editing layered timeline nodes
  (9-layer hierarchy: era → saga → arc → …), with create/detail modals
  and a tree view. Concept: nested life-structure editing.
- Other deleted views worth remembering as modes, not code: color-coded,
  graph, list, card, vertical, chronology, and story timeline views;
  void-memory overlay; voice-memo markers; identity pulse; drift tags.

## Memoir generation

- Deleted `MemoirGenerator` called **`POST /api/naming/memoir`** with
  `{ focus?, period?: { from, to } }` and rendered the returned
  `{ memoir }` text. If the Books/library reconstruction wants memoir
  generation, the endpoint contract is the salvageable part; verify the
  server route still exists before rebuilding UI.

## Governance panels (held, not deleted)

Entity-resolution, continuity, and contradiction-alert panels were held
pending nav decisions. They embody the Memory Review Queue governance
idea and should be read before designing the Connected-AIs governance
home. Onboarding ImportWizard/QuickStart similarly held: the
`/onboarding` route had zero inbound links, so wiring vs deleting is a
product call.

## Future-surfaces sketchbook (deleted, concepts only)

Memory Fabric (3D lore graph), motif heatmap, correlation graph,
neon-notebook arc/character linkers with auto-tag suggestions, evolution
panel. Code was stub/placeholder grade; concepts align with a future
"Your Lore" analytics surface if rebuilt properly.
