#!/usr/bin/env bash
# Re-encode the export for YouTube: H.264 + AAC (plays everywhere), smaller file, fast start.
# Usage: bash finish.sh in.mp4 out.mp4 [crf=22]
set -euo pipefail
ffmpeg -v error -y -i "$1" -c:v libx264 -preset veryfast -crf "${3:-22}" -pix_fmt yuv420p \
  -c:a aac -b:a 192k -af loudnorm=I=-14:TP=-1.5:LRA=11 -movflags +faststart "$2"
ls -la "$2"
