#!/usr/bin/env bash
# One-time setup: a Python venv with the voice engines + Whisper, and Playwright's Chromium for Node.
# Usage: bash setup.sh [f5]     (add "f5" to also install the F5-Hindi engine)
# Network: model files come from huggingface.co and its CDN (us.aws.cdn.hf.co, cas-bridge.xethub.hf.co).
set -euo pipefail
V="${MANHWA_RECAP_VENV:-$HOME/.cache/manhwa-recap/venv}"
PY=$(command -v python3.12 || command -v python3.11 || command -v python3)
[ -x "$V/bin/python" ] || "$PY" -m venv "$V"
"$V/bin/pip" install -q --upgrade pip
"$V/bin/pip" install -q omnivoice kokoro faster-whisper scipy soundfile "setuptools<81"
if [ "${1:-}" = "f5" ]; then "$V/bin/pip" install -q f5-tts; fi
node -e "require('playwright')" 2>/dev/null || npm i -g playwright
command -v ffmpeg >/dev/null || echo "!! install ffmpeg (apt-get install -y ffmpeg)"
echo "venv: $V  ->  run voice.py with: $V/bin/python -I scripts/voice.py ..."
