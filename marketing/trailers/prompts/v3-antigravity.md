# LoreBook trailer v3, brief for Antigravity

You're making **v3** of the LoreBook landing-page trailer. Two versions already exist: one from Muse and one from Claude. Your job is to make a third that beats both, in your own style.

## Repo and branch
- Repo: https://github.com/abelxmendoza/Lore-Book
- Branch: `claude/trailer-iterations`. Work on this branch only. Don't touch `main`, and don't change `apps/web/public/trailer/`.
- Everything goes in `marketing/trailers/`. Read `README.md`, `versions.json` and `index.html` there before you start.

## Watch the existing versions first
- `v1-muse/`: cinematic AI footage. Wisp (a cute glowing ghost) wakes up from an old book, gathers memory cards into a glowing arc, and the trailer ends on a LoreBook card. The visuals and music are beautiful, but it never shows what LoreBook does until the last frame.
- `v2-claude/`: a story cut built in code (`source/trailer.html` is rendered to frames, then ffmpeg). It opens on "Every AI you talk to forgets you," uses Wisp footage with captions, shows sources turning into life chapters, and has an AI answer "What chapters of my life do you know?" with cited sources, then "Your lore. Your call." It's clear, but it leans on text and motion graphics.

Each folder has `contact-sheet.jpg` (one frame every 2 seconds) if you can't play video.

## What LoreBook is (the message)
LoreBook is a life-memory system. It gathers your life from X posts, Spotify, Gmail, photos, and ChatGPT and Claude chat exports into **chapters** (eras), people and places, and keeps the source of every fact. Then **every AI you connect** knows your story through one MCP link: Claude, ChatGPT, Muse, or any MCP AI. **You stay in control.** You approve each AI, new lore waits for your review, and you can revoke any app in one tap.
- Tagline options: "One life story. Every AI." or "Your lore. Your AIs. Your call."
- URL: lorebookai.com

## Brief for v3
- **Length:** 30 to 40 seconds, 16:9, at least 1080p, H.264 MP4 with AAC audio. Keep it under about 15 MB if you can.
- **Arc:** a hook in the first 3 seconds, then the problem, Wisp, what LoreBook does, the payoff, trust, and an end card. Show the product working before the last 5 seconds.
- **Mascot:** Wisp, the friendly glowing ghost from v1, guardian of the book. Reuse v1 footage if it helps.
- **Logo:** `apps/web/public/images/lorebook-icon-512.png` (a purple ghost flame over an open book). Use it on the end card.
- **Look:** dark night-purple (#07040d background, purple accent #9a4dff / #b98cff, a little cyan). Fonts are Space Grotesk and Rajdhani.
- **Try something neither version did.** For example, a voiceover, one person's life told through a few chapters, a real-feeling UI moment, or a stronger music-synced edit. Pick what you think works best.

## Hard rules
- Use **made-up people and data only**. For example, Iris, Jordan and Marcus, an Austin studio job, a "Finding Stillness" era. Never use real personal data, real people's faces, or anything from a real LoreBook account.
- Use only music, footage and fonts you're allowed to use. Note where each one came from.
- Don't use other brands' logos. Naming the AIs (Claude, ChatGPT, Muse) in text is fine.
- Don't edit `v1-muse/` or `v2-claude/`.

## What to deliver (same layout as the others)
Create `marketing/trailers/v3-antigravity/` with:
- `lorebook-trailer.mp4`
- `poster.jpg`, a strong 1920×1080 frame for before play
- `contact-sheet.jpg`, made with `ffmpeg -i lorebook-trailer.mp4 -vf "fps=1/2,scale=320:-1,tile=6x3" -frames:v 1 contact-sheet.jpg`
- `source/`: anything needed to rebuild or understand it (prompts, scripts, an edit list, asset credits)
- `NOTES.md`: your scene list with timestamps, what you did differently from v1 and v2, and what you'd improve next

Then:
1. Add a v3 entry to `versions.json`. Copy the shape of the existing entries and include `"model": "Antigravity"`, `"status": "candidate"`, `summary`, `keep`, `drop` and `scenes`.
2. Add a v3 row to the table in `README.md`.
3. Check that `index.html` shows all three versions side by side.
4. Commit to `claude/trailer-iterations` with a clear message and push.
