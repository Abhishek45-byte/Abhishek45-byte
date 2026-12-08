#!/usr/bin/env bash
# One-time setup for the video-editor skill: yt-dlp (download) + faster-whisper (transcribe). FFmpeg from apt.
# Network: pypi for the packages; huggingface.co (+ its CDN) the first time a Whisper model is used.
set -euo pipefail
command -v ffmpeg >/dev/null || { echo "installing ffmpeg"; (apt-get install -y ffmpeg || sudo apt-get install -y ffmpeg); }
python3 -m pip install -q --upgrade yt-dlp faster-whisper
echo "ffmpeg:  $(ffmpeg -version | head -1)"
echo "yt-dlp:  $(yt-dlp --version)"
python3 -c "import faster_whisper; print('whisper: faster-whisper', faster_whisper.__version__)"
