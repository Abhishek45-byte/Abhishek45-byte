# Manhwa Studio: Ears server (Qwen2-Audio on Kaggle)
# ===================================================
# Qwen2-Audio-7B-Instruct listens to each voice line of your video and says
# whether it really says the script: cut off, mumbled, wrong words, noise.
# Manhwa Studio then remakes only the bad lines.
#
# ON KAGGLE (2 lines in a new cell):
#
#   !wget -q -O ears_server.py https://abhishek45-byte.github.io/Abhishek45-byte/manhwa-studio/tools/ears_server.py
#   %run -i ears_server.py
#
#   Notebook settings first: Accelerator = GPU T4 x2 (the model needs about
#   16 GB of GPU memory in float16; T4 x2 has 2 x 16 GB), Internet = ON.
#   The first run downloads the model (about 15 GB), which takes a few minutes.
#
#   It prints a link like  https://xxxx.trycloudflare.com/listen
#   Paste it into Manhwa Studio -> Voice -> Ears -> "Qwen2-Audio on Kaggle".
#   Keep the notebook running while Ears checks your lines. The link changes
#   every time you run the cell.
#
# ON YOUR OWN COMPUTER (NVIDIA GPU with 16+ GB, or 8+ GB with EARS_4BIT=1)
#   pip install "transformers>=4.45" accelerate librosa soundfile torch
#   python ears_server.py        -> use  http://localhost:8021/listen
#
# Without a GPU, set EARS_DEMO=1 to test the connection: every line is then
# answered "ok" without listening.
#
# Request:  POST /listen  {"audio": "<base64 WAV>", "text": "the script line", "language": "hi"|"en"}
# Answer:   {"ok": true|false, "heard": "what it heard", "problem": "why it is bad" | null}

import base64
import io
import json
import os
import re
import subprocess
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("EARS_PORT", "8021"))
MODEL_ID = os.environ.get("EARS_MODEL", "Qwen/Qwen2-Audio-7B-Instruct")
DEMO = os.environ.get("EARS_DEMO") == "1"
USE_TUNNEL = bool(os.environ.get("KAGGLE_KERNEL_RUN_TYPE")) or os.environ.get("EARS_TUNNEL") == "1"

_model = None
_processor = None
_lock = threading.Lock()  # one line at a time on the GPU


def _ensure_packages():
    try:
        import librosa  # noqa: F401
        import transformers  # noqa: F401
        from transformers import Qwen2AudioForConditionalGeneration  # noqa: F401
    except ImportError:
        print("Installing transformers, accelerate and librosa…")
        subprocess.run(["pip", "install", "-q", "-U", "transformers>=4.45", "accelerate", "librosa", "soundfile"], check=False)


def load_model():
    global _model, _processor
    if DEMO or _model is not None:
        return
    _ensure_packages()
    import torch
    from transformers import AutoProcessor, Qwen2AudioForConditionalGeneration

    print(f"Loading {MODEL_ID} (the first time it downloads about 15 GB)…")
    kwargs = {"device_map": "auto"}
    if os.environ.get("EARS_4BIT") == "1":
        from transformers import BitsAndBytesConfig

        kwargs["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_compute_dtype=torch.float16)
    else:
        kwargs["torch_dtype"] = torch.float16
    _processor = AutoProcessor.from_pretrained(MODEL_ID)
    _model = Qwen2AudioForConditionalGeneration.from_pretrained(MODEL_ID, **kwargs)
    _model.eval()
    print("Model loaded.")


PROMPT = (
    "Listen to this voice-over line. The narrator was supposed to say exactly this "
    "({lang}): \"{text}\"\n"
    "First write what you hear, after 'HEARD:'. "
    "Then on a new line write 'VERDICT: OK' if the line says the same words clearly "
    "(small pronunciation differences, Hindi words written in English letters, or Hindi "
    "letters instead of English letters are fine). Otherwise write 'VERDICT: BAD - ' "
    "and the problem in a few words: cut off, missing words, wrong words, gibberish, "
    "noise, long silence, or a different language."
)


def listen(wav_bytes: bytes, text: str, language: str) -> dict:
    if DEMO:
        return {"ok": True, "heard": text, "problem": None}
    import librosa
    import torch

    sr = _processor.feature_extractor.sampling_rate
    audio, _ = librosa.load(io.BytesIO(wav_bytes), sr=sr)
    lang = "Hindi or Hinglish" if language.startswith("hi") else "English"
    conversation = [
        {"role": "system", "content": "You are a careful audio checker for a video narration."},
        {"role": "user", "content": [
            {"type": "audio", "audio_url": "line.wav"},
            {"type": "text", "text": PROMPT.format(lang=lang, text=text)},
        ]},
    ]
    prompt = _processor.apply_chat_template(conversation, add_generation_prompt=True, tokenize=False)
    # newer transformers call the argument `audio`, older ones `audios`
    import inspect

    key = "audio" if "audio" in inspect.signature(_processor.__call__).parameters else "audios"
    inputs = _processor(text=prompt, sampling_rate=sr, return_tensors="pt", padding=True, **{key: [audio]})
    inputs = inputs.to(_model.device)
    with torch.no_grad():
        out = _model.generate(**inputs, max_new_tokens=200, do_sample=False)
    out = out[:, inputs["input_ids"].size(1):]
    reply = _processor.batch_decode(out, skip_special_tokens=True, clean_up_tokenization_spaces=False)[0]
    return parse_reply(reply)


def parse_reply(reply: str) -> dict:
    heard = ""
    m = re.search(r"HEARD:\s*(.*?)(?:\n|VERDICT:|$)", reply, re.S | re.I)
    if m:
        heard = m.group(1).strip().strip('"')
    v = re.search(r"VERDICT:\s*(OK|BAD)\s*[-:–]?\s*(.*)", reply, re.I)
    if not v:
        # no verdict: let the app compare the words itself
        return {"ok": None, "heard": heard or reply.strip(), "problem": None, "raw": reply}
    ok = v.group(1).upper() == "OK"
    problem = None if ok else (v.group(2).strip().split("\n")[0][:120] or "does not match the script")
    return {"ok": ok, "heard": heard, "problem": problem}


# ------------------------------------------------------------------ server
class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        self._send(200, {"ok": True, "server": "manhwa-studio ears", "model": "demo" if DEMO else MODEL_ID})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            data = json.loads(self.rfile.read(length) or b"{}")
            wav = base64.b64decode(str(data.get("audio", "")).split(",")[-1])
            text = str(data.get("text", "")).strip()[:600]
            if not wav or not text:
                raise ValueError("send audio (base64 WAV) and text")
            with _lock:
                result = listen(wav, text, str(data.get("language", "hi")))
            self._send(200, result)
        except Exception as e:  # report the error to the app
            self._send(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, fmt, *args):
        pass


def _start_server():
    try:
        httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    except OSError:
        print(f"Port {PORT} is busy: the Ears server is probably already running. Restart the notebook to start fresh.")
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
    threading.Thread(target=lambda: [None for _ in proc.stdout], daemon=True).start()
    return url


def _in_notebook() -> bool:
    try:
        get_ipython  # noqa: F821
        return True
    except NameError:
        return False


if __name__ == "__main__" or _in_notebook():
    load_model()
    if _start_server():
        if USE_TUNNEL:
            link = _start_tunnel()
            print("\n✅ Ears server is running.")
            print("👉 Paste this into Manhwa Studio → Voice → Ears → Qwen2-Audio on Kaggle:\n")
            print(f"    {link}/listen\n")
        else:
            print(f"\n✅ Ears server is running.\n👉 Use this in Manhwa Studio:  http://localhost:{PORT}/listen\n")
        if not _in_notebook():
            threading.Event().wait()
