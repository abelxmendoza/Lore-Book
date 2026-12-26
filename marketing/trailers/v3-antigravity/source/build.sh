#!/usr/bin/env bash
# Builds LoreBook trailer v3 (Antigravity):
# Music-synced hybrid cinema + tactile live LoreBook UI + original procedural SFX
# composited over color-graded Wisp footage from v1-muse.
#
# Usage:
#   bash marketing/trailers/v3-antigravity/source/build.sh <workDir> <v1Trailer.mp4> <out.mp4>
set -euo pipefail

W="$1"
SRC="$2"
OUT="$3"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="$(dirname "$OUT")"

mkdir -p "$W/frames" "$OUT_DIR"

if [[ "${SKIP_RENDER:-0}" != "1" ]]; then
  echo "[1/5] Rendering 1920x1080 HTML/Canvas scenes via headless Chrome CDP..."
  node "$HERE/render.mjs" "$W/frames" 30
else
  echo "[1/5] Using pre-rendered frames in $W/frames (SKIP_RENDER=1)"
fi

echo "[2/5] Generating procedural cinema SFX stem..."
python3 "$HERE/sfx.py" "$W/sfx.wav"

V="scale=1920:1080:flags=lanczos:in_range=full:out_range=tv,fps=30,format=yuv420p,setsar=1"
# Subtle cinema grade on upscaled 720p Wisp clips (slight richness + shadow depth matching #07040d)
GRADE="scale=1920:1080:flags=lanczos,fps=30,unsharp=5:5:0.55:3:3:0.0,eq=contrast=1.05:saturation=1.08:brightness=-0.015,setsar=1"
ENC=(-c:v libx264 -preset medium -crf 17 -pix_fmt yuv420p -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -an)

scene() {
  local name="$1"
  ffmpeg -v error -y -framerate 30 -i "$W/frames/$name/%04d.jpg" \
    -vf "$V" "${ENC[@]}" "$W/seg-$name.mp4"
}

clip_overlay() {
  local name="$1" start="$2" dur="$3"
  ffmpeg -v error -y \
    -ss "$start" -t "$dur" -i "$SRC" \
    -framerate 30 -i "$W/frames/$name/%04d.png" \
    -filter_complex "[0:v]$GRADE,format=rgba[v];[1:v]format=rgba[o];[v][o]overlay=0:0:shortest=1,format=yuv420p" \
    "${ENC[@]}" "$W/seg-$name.mp4"
}

echo "[3/5] Encoding segments & compositing Wisp cinema + alpha HUD overlays..."
scene amnesia
clip_overlay wisp_wake 2.60 4.30
clip_overlay gather 12.00 2.80
scene workspace
clip_overlay mcp_arc 19.50 4.80
scene payoff
scene trust

# Clean text-free Wisp wink (29.95s -> 31.80s of v1, before v1's baked text at 32.0s)
ffmpeg -v error -y -ss 29.95 -t 1.85 -i "$SRC" \
  -vf "$GRADE,vignette=PI/5,format=yuv420p" \
  "${ENC[@]}" "$W/seg-end_wink.mp4"

scene end_card

echo "[4/5] Assembling 36.0s beat-synced xfade timeline & mixing master audio..."
# Exact offsets (total = 36.00s):
#   4.65 -> 4.35 (+4.30 -> 8.35) -> (+2.80 -> 10.85) -> (+6.30 -> 16.85)
#   -> (+4.80 -> 21.35) -> (+5.80 -> 26.85) -> (+3.50 -> 30.05) -> (+1.85 -> 31.45) -> (+4.55 = 36.00s)
ffmpeg -v error -y \
  -i "$W/seg-amnesia.mp4" \
  -i "$W/seg-wisp_wake.mp4" \
  -i "$W/seg-gather.mp4" \
  -i "$W/seg-workspace.mp4" \
  -i "$W/seg-mcp_arc.mp4" \
  -i "$W/seg-payoff.mp4" \
  -i "$W/seg-trust.mp4" \
  -i "$W/seg-end_wink.mp4" \
  -i "$W/seg-end_card.mp4" \
  -i "$SRC" \
  -i "$W/sfx.wav" \
  -filter_complex "\
[0:v][1:v]xfade=transition=fade:duration=0.30:offset=4.35[v01];\
[v01][2:v]xfade=transition=fade:duration=0.30:offset=8.35[v02];\
[v02][3:v]xfade=transition=fade:duration=0.30:offset=10.85[v03];\
[v03][4:v]xfade=transition=fade:duration=0.30:offset=16.85[v04];\
[v04][5:v]xfade=transition=fade:duration=0.30:offset=21.35[v05];\
[v05][6:v]xfade=transition=fade:duration=0.30:offset=26.85[v06];\
[v06][7:v]xfade=transition=fade:duration=0.30:offset=30.05[v07];\
[v07][8:v]xfade=transition=fade:duration=0.45:offset=31.45,format=yuv420p[vout];\
[9:a]aresample=48000,afade=t=in:st=0:d=0.45,afade=t=out:st=34.2:d=1.8,volume=0.92[mus];\
[10:a]aresample=48000,volume=0.85[sfx];\
[mus][sfx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.94[aout]" \
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset slow -crf 20 -maxrate 3600k -bufsize 7200k -pix_fmt yuv420p -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -c:a aac -b:a 160k -ar 48000 -ac 2 \
  -t 36.0 -movflags +faststart "$OUT"

echo "[5/5] Generating poster.jpg and contact-sheet.jpg..."
ffmpeg -v error -y -ss 33.8 -i "$OUT" -frames:v 1 -q:v 2 "$OUT_DIR/poster.jpg"
ffmpeg -v error -y -i "$OUT" -vf "fps=1/2,scale=320:-1,tile=6x3" -frames:v 1 -q:v 3 "$OUT_DIR/contact-sheet.jpg"

ls -lh "$OUT" "$OUT_DIR/poster.jpg" "$OUT_DIR/contact-sheet.jpg"
echo "Done: $OUT"
