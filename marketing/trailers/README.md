# LoreBook trailer iterations

Every trailer version lives here so we can compare them, replay them, and pick the parts we like.

- **Replay / compare:** open `index.html` from a local clone (serve the folder, e.g. `npx serve marketing/trailers`) to watch all versions side by side, with "play all in sync".
- **Index:** `versions.json` lists each version, its status, scene timings, and what to keep or drop.
- **Each version folder** has `lorebook-trailer.mp4`, `poster.jpg`, `contact-sheet.jpg` (one frame every 2s), and, for generated cuts, `source/` with the exact scene code used to build it.

Each iteration is made with a different AI model, so versions are named `vN-<model>`.

| Version | Made with | Status | What it is |
| --- | --- | --- | --- |
| [v1-muse](v1-muse/) | Muse | retired | Cinematic Wisp footage only |
| [v2-claude](v2-claude/) | Claude | candidate | Problem → Wisp → product → payoff story cut |
| [v2b-claude-social15](v2b-claude-social15/) | Claude | candidate (social) | 16-second cut of v2 for X / YouTube |
| [v3-antigravity](v3-antigravity/) | Antigravity | candidate | Music-synced hybrid cinema + interactive LoreBook UI + procedural SFX |
| [v4-fused-muse-codex](v4-fused-muse-codex/) | Codex + Muse | candidate in PR #700 | Codex v4 story film fused with Muse v1 card sweep, 1080p |
| [v5-landing-80s](v5-landing-80s/) | Abel (PR #702) | retired from landing | 80s app-usage film, original score |
| [v6-claude](v6-claude/) | Claude, film and sound from Suno | live on landing page | A journal entry about a hard day, and Wisp answers |

## Rebuild a generated version

```
bash marketing/trailers/v2-claude/source/build.sh <workDir> marketing/trailers/v1-muse/lorebook-trailer.mp4 <out.mp4>
```

Needs Node with Playwright (Chromium) and ffmpeg. Scenes are HTML/CSS in `source/trailer.html`; edit text or timing there.

For v6: `bash marketing/trailers/v6-claude/source/build.sh <workDir> <out.mp4>` (also needs Python with numpy and scipy). All timing is in `source/timeline.js`.

## Adding a new iteration

1. Make a new `vN-<model>/` folder (for a code-built cut, copy the latest `source/` and edit it).
2. Build or drop the video in as `vN-<model>/lorebook-trailer.mp4`, then make `poster.jpg` and `contact-sheet.jpg`.
3. Add an entry to `versions.json` (with its `model`) and a row above.

The landing page only changes when a version is copied into `apps/web/public/trailer/`.
