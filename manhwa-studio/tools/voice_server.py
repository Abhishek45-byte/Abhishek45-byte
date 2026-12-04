# Manhwa Studio: voice-clone server (Kaggle or your own computer)
# ===============================================================
# Connects YOUR voice clone to Manhwa Studio, so every panel's line is spoken in
# your cloned voice.
#
# QUICKEST WAY ON KAGGLE (2 lines in a new cell, after your model cells):
#
#   !wget -q -O voice_server.py https://abhishek45-byte.github.io/Abhishek45-byte/manhwa-studio/tools/voice_server.py
#   %run -i voice_server.py
#
#   Before that, define ONE of these in your notebook:
#     def my_tts(text, language):  ...  return wav_bytes   # any voice clone
#     tts = TTS(".../xtts_v2")  and  SPEAKER_WAV = "/kaggle/input/.../my_voice.wav"
#
# ON KAGGLE (copy-paste way)
#   1. Notebook settings: Internet = ON (needs a phone-verified Kaggle account),
#      Accelerator = GPU if your voice model needs one.
#   2. Run your normal cells that load your voice-clone model.
#   3. Paste this whole file into a NEW cell below them, edit synthesize() (or set
#      SPEAKER_WAV if you use Coqui XTTS), and run it.
#   4. It prints a link like  https://xxxx.trycloudflare.com/tts
#      Copy it into Manhwa Studio → Voice → "My voice clone (my server)" → Test.
#   Keep the notebook running while you make the voiceover. The link changes
#   every time you run this cell again.
#
# ON YOUR COMPUTER
#   python voice_server.py        → use  http://localhost:8020/tts  in the app
#
# Only the Python standard library is used (plus cloudflared, downloaded
# automatically on Kaggle for the public https link).

import base64
import io
import json
import math
import os
import re
import struct
import subprocess
import threading
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8020

# For Coqui TTS / XTTS v2 voice clones: a clean 6-30 s recording of your voice.
# (a SPEAKER_WAV you already set in your notebook is kept)
SPEAKER_WAV = globals().get("SPEAKER_WAV", "/kaggle/input/my-voice/sample.wav")

# Public https link (needed on Kaggle). On your own computer it is off unless you
# set MANHWA_VOICE_TUNNEL=1.
USE_TUNNEL = bool(os.environ.get("KAGGLE_KERNEL_RUN_TYPE")) or os.environ.get("MANHWA_VOICE_TUNNEL") == "1"


def synthesize(text: str, language: str) -> bytes:
    """Return the audio (WAV or MP3 bytes) of `text` spoken in your cloned voice.

    `language` is "hi" (Hindi / Hinglish) or "en" (English).
    Replace the body with your own voice-clone call if it is not Coqui TTS.
    """
    g = globals()

    # Your own function, defined in the notebook:  def my_tts(text, language): return wav_bytes
    my = g.get("my_tts")
    if callable(my):
        audio = my(text, language)
        if isinstance(audio, str) and os.path.exists(audio):  # a file path also works
            with open(audio, "rb") as f:
                return f.read()
        if not isinstance(audio, (bytes, bytearray)):  # numpy / list of samples at 24 kHz
            return numpy_to_wav(audio, sample_rate=int(g.get("MY_TTS_SAMPLE_RATE", 24000)))
        return bytes(audio)

    # Coqui TTS / XTTS v2: works automatically if your notebook created
    #   tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to("cuda")
    tts_obj = g.get("tts")
    if tts_obj is not None and hasattr(tts_obj, "tts_to_file"):
        out = "/tmp/manhwa_voice.wav"
        tts_obj.tts_to_file(text=text, speaker_wav=SPEAKER_WAV, language=language, file_path=out)
        with open(out, "rb") as f:
            return f.read()

    # Test mode: a beep instead of a voice, to check the connection.
    if os.environ.get("MANHWA_VOICE_DEMO") == "1":
        return _beep_wav(seconds=min(6.0, 0.8 + len(text) / 18))

    # ---- YOUR VOICE CLONE HERE ------------------------------------------
    # Example shapes (keep the one that matches your notebook):
    #
    #   wav = my_model.generate(text, language=language)      # numpy array
    #   return numpy_to_wav(wav, sample_rate=24000)
    #
    #   my_model.save(text, "/tmp/out.wav")                    # writes a file
    #   return open("/tmp/out.wav", "rb").read()
    # ----------------------------------------------------------------------
    raise NotImplementedError(
        "Define my_tts(text, language) in your notebook (returning WAV bytes, a file path "
        "or samples), or create `tts` with Coqui TTS and set SPEAKER_WAV, then run this again."
    )


def numpy_to_wav(samples, sample_rate: int) -> bytes:
    """Float samples in -1..1 (numpy array or list) → 16-bit mono WAV bytes."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(int(sample_rate))
        frames = bytearray()
        for v in list(samples):
            v = max(-1.0, min(1.0, float(v)))
            frames += struct.pack("<h", int(v * 32767))
        w.writeframes(bytes(frames))
    return buf.getvalue()


def _beep_wav(seconds: float, sample_rate: int = 22050) -> bytes:
    n = int(seconds * sample_rate)
    return numpy_to_wav([0.3 * math.sin(2 * math.pi * 330 * i / sample_rate) for i in range(n)], sample_rate)


# ------------------------------------------------------------------ server
_lock = threading.Lock()  # most voice models are not thread-safe


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        body = b"Manhwa Studio voice server is running. POST {\"text\": ...} to /tts"
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            data = json.loads(self.rfile.read(length) or b"{}")
            text = str(data.get("text", "")).strip()
            language = str(data.get("language", "hi"))[:5] or "hi"
            if not text:
                raise ValueError("no text")
            with _lock:
                audio = synthesize(text, language)
            ctype = "audio/wav" if audio[:4] == b"RIFF" else "audio/mpeg"
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
        except Exception as e:  # report the error to the app
            msg = json.dumps({"error": f"{type(e).__name__}: {e}"}).encode()
            self.send_response(500)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def log_message(self, fmt, *args):
        pass  # keep the notebook output clean


def _start_server():
    try:
        httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    except OSError:
        print(f"Port {PORT} is busy: the server is probably already running from an earlier run. Restart the notebook to start fresh.")
        return None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def _start_tunnel():
    exe = "/kaggle/working/cloudflared" if os.path.isdir("/kaggle/working") else os.path.abspath("cloudflared")
    if not os.path.exists(exe):
        print("Downloading cloudflared (free public link, no account needed)…")
        urllib.request.urlretrieve(
            "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64", exe
        )
        os.chmod(exe, 0o755)
    proc = subprocess.Popen(
        [exe, "tunnel", "--url", f"http://localhost:{PORT}", "--no-autoupdate"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    url = None
    for line in proc.stdout:
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
        if m:
            url = m.group(0)
            break
    # keep reading so the pipe never fills up
    threading.Thread(target=lambda: [None for _ in proc.stdout], daemon=True).start()
    return url


def _in_notebook() -> bool:
    try:
        get_ipython  # noqa: F821  (defined inside Jupyter / Kaggle notebooks)
        return True
    except NameError:
        return False


if _start_server():
    if USE_TUNNEL:
        link = _start_tunnel()
        print("\n✅ Voice server is running.")
        print("👉 Paste this into Manhwa Studio → Voice → My voice clone:\n")
        print(f"    {link}/tts\n")
    else:
        print(f"\n✅ Voice server is running.\n👉 Use this in Manhwa Studio:  http://localhost:{PORT}/tts\n")
    if not _in_notebook():
        threading.Event().wait()  # plain `python voice_server.py`: keep running
