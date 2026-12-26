# LoreBook Trailer v3 — Antigravity

- **Length:** 36.0s (matches v1 and v2 so `index.html` "Play all in sync" stays aligned)
- **Format:** 1920×1080, 30 fps, H.264 (`yuv420p`, `+faststart`), stereo 48 kHz AAC
- **Built with:** Self-contained HTML5/CSS/Canvas motion engine (`source/trailer.html`), zero-dependency Node 24 Chrome CDP renderer (`source/render.mjs`), procedural Python DSP sound design (`source/sfx.py`), and `ffmpeg` compositing (`source/build.sh`).

## Scene List & Timestamps

| Time | Beat | Visual & Audio |
| :--- | :--- | :--- |
| `0:00.0` | **The Amnesia Wall** | Three layered glass AI windows (`Claude`, `ChatGPT`, `Muse`) all hit blank-memory walls on *"Write a note to Iris about our Austin studio year…"* before blurring into *"Every AI you talk to forgets you."* Soft keystroke SFX + triple empty thuds + sub-riser slamming into the `4.5s` musical drop. |
| `0:04.5` | **Meet Wisp** | Color-graded 1080p `v1-muse` book-opening and Wisp-awakening clip (`2.60s–6.90s`), framed with night-purple vignette, floating canvas embers, crystalline shimmer SFX, and clean editorial typography (*"Meet Wisp · Keeper of your lore."*). |
| `0:08.5` | **Gathering Your Life** | `v1-muse` clip (`12.00s–14.80s`) of Wisp catching vinyl, mail, messages, and pins, flanked by six luminous source cards (`X posts`, `Spotify`, `Gmail`, `ChatGPT`, `Claude`, `Photos`) tethered toward Wisp by animated canvas light-threads and rising pluck chimes. |
| `0:11.0` | **Living LoreBook Workspace** | Hits on the `11.0s` musical drop. Subtle 3D-tilted LoreBook desktop workspace settling flat: sidebar (`Chapters · People · Places · Sources · Connected AIs`), swimlane timeline (`2023 The Studio Year`, `2024 A Fork in the Road`, `2025 Finding Stillness`), People (`Iris`, `Jordan`, `Marcus`) and Places (`Austin Studio`, `Lake Travis`). An animated cursor clicks *The Studio Year* (`13.0s`), sliding open the Source Provenance inspector (*"✓ Every fact keeps its source"*). |
| `0:17.0` | **One MCP Link** | `v1-muse` iconic glowing card-arc over the open book (`19.50s–24.30s`), topped with a sky-anchored MCP Bridge HUD (`mcp.lorebookai.com`) beaming sequential purple-cyan pulses to `Claude`, `ChatGPT`, `Muse`, and `Any MCP AI` into the `21.5s` climax drop. |
| `0:21.5` | **Live Multi-AI Payoff** | Lands on the track's biggest drop (`21.5s`). Asking *"Help me write a note to Iris about how far we've come since Austin"* triggers `Reading your LoreBook · 3 chapters · 4 cited sources` and streams a deeply personal answer with inline citation chips (`Gmail · Mar 2023`, `X · Apr 2023`, `Claude · Jun 2024`, `Photos · 2025`). The top switcher then glides across `Claude → ChatGPT → Muse → Any MCP AI` with a live sync scanline. |
| `0:27.0` | **Tactile Trust & Control** | Real Review Queue + Connected AIs control panels instead of a bullet slide: an animated cursor clicks **Approve memory** (`27.9s`, turning green-cyan *"✓ Approved · Added to LoreBook"*) and taps **Revoke** on an app (`28.8s`, *"Access revoked · 0 permissions"*), landing *"Your lore. Your AIs. Your call."* right on the `29.5s` musical hush. |
| `0:30.2` | **Wisp Wink → End Card** | Text-free Wisp smile-and-blink (`v1-muse` `29.95s–31.80s`, cut cleanly before v1's baked-in text) hits the `30.0s` finale resolve, then cross-dissolves (`0.45s`) into the hero End Card: real `lorebook-icon-512.png` flame over volumetric purple-cyan embers, `LOREBOOK`, *"One life story. Every AI."*, and `lorebookai.com`. |

## What v3 Does Differently from v1 and v2

1. **Music-synced cuts + original cinema SFX:** Every transition is locked to the actual RMS energy peaks and breath drop of `v1-muse`'s score (`4.5s`, `11.0s`, `21.5s`, `29.5s → 30.0s`), layered with bespoke procedural DSP sound design (keystrokes, sub-risers, glass chimes, tactile Approve/Revoke clicks, finale bell bloom).
2. **Real-feeling interactive UI instead of slides:** Replaces v2's flat text slides and 3-bullet trust checklist with a full LoreBook desktop workspace, an interactive Source Provenance drawer, a live multi-AI tab switcher, and animated cursor clicks on **Approve** and **Revoke**.
3. **One cohesive fictional story from start to finish:** Follows a single fictional narrative (`Iris`, `Jordan`, `Marcus`, `Austin Studio`, `Lake Travis`, *The Studio Year → A Fork in the Road → Finding Stillness*) from the opening amnesia wall to the final cited note and pending EP memory.
4. **Cinema-integrated Wisp overlays & clean wink exit:** Replaces clunky dark subtitle pills with gradient-scrim editorial typography and orbiting canvas tether beams, drops v1's stock phone clip completely, and reclaims v1's clean `29.95s–31.80s` Wisp wink right before the hero logo end card.
5. **Offline-reproducible, zero-npm-dependency build:** Bundles OFL `Space Grotesk` and `Rajdhani` `.woff2` fonts locally and renders via native Node 24 Chrome DevTools Protocol (`render.mjs`) without requiring Playwright or network fetches at render time.

## What We'd Improve Next

- **Human voiceover pass:** Record a warm, understated 35-second human (or studio neural) voiceover read — intentionally skipped robotic local OS TTS here so the audio stayed cinematic.
- **Native 1080p/4K Wisp plates:** Re-render or upscale Wisp's shots from native 1080p+ source plates (v1's master is 720p) to eliminate slight softness next to the crisp 1080p vector UI.
- **Interactive mobile companion beat:** Add a 2-second beat showing one-tap approval on mobile to pair with the desktop workspace without reintroducing v1's stock phone footage.
