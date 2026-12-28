#!/usr/bin/env bash
# build.sh <workDir> <out.mp4>   Needs clips/ and audio/ next to this file.
set -euo pipefail
W="$1"; OUT="$2"; H="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$W/clips"
S="scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,unsharp=5:5:0.4"; M="minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:vsbmc=1"
clip(){ [ -f "$H/clips/$1.mp4" ] || return 0; [ -d "$W/clips/$1" ] && return 0; mkdir -p "$W/clips/$1"; ffmpeg -v error -y -i "$H/clips/$1.mp4" -vf "setpts=$2*PTS,$M,$S" -q:v 2 "$W/clips/$1/%04d.jpg"; }
clip bedroom 1 & clip wisp 1.85 & clip morning 1.08 & clip replica 1.05 & clip robot 1 & wait
if [ ! -d "$W/clips/wink" ]; then mkdir "$W/clips/wink"; ffmpeg -v error -y -ss 29.95 -t 1.85 -i "$H/../../v1-muse/lorebook-trailer.mp4" -vf "setpts=1.4*PTS,$M,$S" -q:v 2 "$W/clips/wink/%04d.jpg"; fi
rm -rf "$W/out"; node "$H/render.js" "$W"; python3 "$H/mix.py" "$W" "$H/audio" "$W/mix.wav"
ffmpeg -v error -y -framerate 30 -i "$W/out/%05d.jpg" -i "$W/mix.wav" -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 160k -shortest -movflags +faststart "$OUT"
