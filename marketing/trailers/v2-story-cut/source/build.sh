#!/usr/bin/env bash
# Builds the LoreBook trailer: motion-graphics scenes (render.js) intercut with
# Wisp footage from the original trailer, over the original soundtrack.
# Usage: marketing/trailers/<version>/source/build.sh <workDir> <sourceTrailer.mp4> <out.mp4>
set -euo pipefail
W="$1"; SRC="$2"; OUT="$3"
HERE="$(cd "$(dirname "$0")" && pwd)"
node "$HERE/render.js" "$W/frames" 30

V="scale=1920:1080:flags=lanczos,fps=30,format=yuv420p,setsar=1"
enc=(-c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -an)

scene() { ffmpeg -v error -y -framerate 30 -i "$W/frames/$1/%04d.jpg" -vf "$V" "${enc[@]}" "$W/seg-$1.mp4"; }
# clip <name> <start> <dur> <overlayPng>
clip() {
  local fo; fo=$(echo "$3 - 0.9" | bc)
  ffmpeg -v error -y -ss "$2" -t "$3" -i "$SRC" -loop 1 -t "$3" -i "$W/frames/$4.png" -filter_complex \
    "[0:v]$V,fade=t=in:st=0:d=0.25[v];[1:v]format=rgba,fade=t=in:st=0.5:d=0.4:alpha=1,fade=t=out:st=$fo:d=0.4:alpha=1[o];[v][o]overlay=0:0:shortest=1,format=yuv420p" \
    "${enc[@]}" "$W/seg-$1.mp4"
}

scene forget
clip wake 3.0 4 lt1
scene eras
clip gather 17.0 4 lt2
clip arc 22.5 3 lt3
scene ask
scene control
scene end

: > "$W/list.txt"
for s in forget wake eras gather arc ask control end; do echo "file '$W/seg-$s.mp4'" >> "$W/list.txt"; done
ffmpeg -v error -y -f concat -safe 0 -i "$W/list.txt" -c copy "$W/video.mp4"
ffmpeg -v error -y -i "$W/video.mp4" -i "$SRC" -map 0:v -map 1:a \
  -af "afade=t=in:st=0:d=0.5,afade=t=out:st=34.0:d=2.0" -c:v copy -c:a aac -b:a 160k -shortest -movflags +faststart "$OUT"
ffmpeg -v error -y -ss 34.5 -i "$OUT" -frames:v 1 -q:v 3 "${OUT%.mp4}-poster.jpg"
echo "built $OUT"
