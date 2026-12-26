# LoreBook trailer iterations

Every trailer version lives here so we can compare them, replay them, and pick the parts we like.

- **Replay / compare:** open `index.html` from a local clone (serve the folder, e.g. `npx serve marketing/trailers`) to watch all versions side by side, with "play all in sync".
- **Index:** `versions.json` lists each version, its status, scene timings, and what to keep or drop.
- **Each version folder** has `lorebook-trailer.mp4`, `poster.jpg`, `contact-sheet.jpg` (one frame every 2s), and, for generated cuts, `source/` with the exact scene code used to build it.

| Version | Status | What it is |
| --- | --- | --- |
| [v1-original](v1-original/) | live on landing page | Cinematic Wisp footage only |
| [v2-story-cut](v2-story-cut/) | candidate | Problem → Wisp → product → payoff story cut |

## Rebuild a generated version

```
bash marketing/trailers/v2-story-cut/source/build.sh <workDir> marketing/trailers/v1-original/lorebook-trailer.mp4 <out.mp4>
```

Needs Node with Playwright (Chromium) and ffmpeg. Scenes are HTML/CSS in `source/trailer.html`; edit text or timing there.

## Adding a new iteration

1. Copy the latest `source/` into a new `vN-name/` folder and edit it.
2. Build to `vN-name/lorebook-trailer.mp4`, then make `poster.jpg` and `contact-sheet.jpg`.
3. Add an entry to `versions.json` and a row above.

The landing page only changes when a version is copied into `apps/web/public/trailer/`.
