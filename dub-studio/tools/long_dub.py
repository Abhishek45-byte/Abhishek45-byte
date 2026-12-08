# Dub Studio: long-video dubbing on Kaggle (10 hours and more)
# ============================================================
# Dubs a whole video into natural spoken Hindi (or Hinglish, or another
# language) on Kaggle's free GPU, then saves one MP4 + subtitles.
#
#   video → words with times (Whisper large-v3, on the GPU)
#         → natural translation (Gemini, free key; or Google Translate)
#         → a new voice for every line (YOUR cloned voice with Chatterbox,
#           or a free Microsoft neural Hindi voice)
#         → every line placed at its time, sped up a little if needed
#         → mixed with the original music / background (voice removed)
#         → one MP4 (the video is copied, not re-encoded) + .srt
#
# HOW TO USE (new Kaggle notebook)
#   1. Settings (right panel): Accelerator = GPU T4 x2 or P100, Internet = On.
#   2. Add Input → upload your video as a dataset. For your cloned voice, also
#      upload 15–30 s of your voice (WAV / MP3) in a dataset.
#   3. Free Gemini key (aistudio.google.com → Get API key): Add-ons → Secrets →
#      add GEMINI_API_KEY. (Or set TRANSLATOR = "google": no key, less natural.)
#   4. One cell, edit the settings, run:
#
#        VIDEO = "/kaggle/input/my-video/video.mp4"     # empty = the biggest video in /kaggle/input
#        TARGET = "hindi"            # "hindi", "hinglish", or a language code: "ur", "bn", "ta", "en", …
#        VOICE = "clone"             # "clone" (your voice, Chatterbox) or "edge" (free Hindi neural voice)
#        SPEAKER_WAV = "/kaggle/input/my-voice/sample.wav"
#        !wget -q -O long_dub.py https://abhishek45-byte.github.io/Abhishek45-byte/dub-studio/tools/long_dub.py
#        %run -i long_dub.py
#
#   5. For a 10-hour video use "Save Version → Save & Run All (Commit)": it runs
#      in the background for up to 12 hours, even with the browser closed, and
#      keeps the output. The result is in the notebook's Output tab.
#
# CONTINUE LATER: everything finished is saved in /kaggle/working/dub_work. If a
# run stops (12-hour limit, error), open the notebook, Add Input → "Notebook
# Output Files" of that run, set RESUME_FROM = "/kaggle/input/<that notebook>/dub_work"
# and run again: only the missing work is done.
#
# Only dub videos you own or have permission to use.

import asyncio
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request

G = globals()
def setting(name, default):
    return G.get(name, os.environ.get(name, default))

# ---------------------------------------------------------------- settings
VIDEO = setting("VIDEO", "")                    # path in /kaggle/input, or a direct https link
SOURCE_LANG = setting("SOURCE_LANG", None)      # None = detect, or "en", "ja", "ko", …
TARGET = setting("TARGET", "hindi")             # "hindi", "hinglish", or a language code
TRANSLATOR = setting("TRANSLATOR", "gemini")    # "gemini" (natural), "google" (no key), "none" (re-voice only)
AI_BASE = setting("AI_BASE", "https://generativelanguage.googleapis.com/v1beta/openai")
AI_MODEL = setting("AI_MODEL", "gemini-2.5-flash")
AI_KEY_SECRET = setting("AI_KEY_SECRET", "GEMINI_API_KEY")
AI_NOTE = setting("AI_NOTE", "")                # e.g. "Gaming channel, keep it fun and casual"
VOICE = setting("VOICE", "clone")               # "clone", "edge", or define my_tts(text, lang) -> (samples, rate)
SPEAKER_WAV = setting("SPEAKER_WAV", "")        # your voice sample, for VOICE = "clone"
ENERGY = setting("ENERGY", "normal")            # "calm", "normal", "energetic", "dramatic"
EDGE_VOICE = setting("EDGE_VOICE", "hi-IN-MadhurNeural")  # or "hi-IN-SwaraNeural" (female)
WHISPER_MODEL = setting("WHISPER_MODEL", "large-v3")      # "large-v3-turbo" is faster
BACKGROUND = setting("BACKGROUND", "music")     # "music" (remove the old voice, keep music + sounds), "quiet" (old sound very low), "none"
QUIET_VOLUME = float(setting("QUIET_VOLUME", 0.12))
MAX_SPEED = float(setting("MAX_SPEED", 1.3))    # long lines may be sped up to this
KEEP_ORIGINAL_TRACK = bool(setting("KEEP_ORIGINAL_TRACK", False))  # also keep the original sound as a 2nd track
RESUME_FROM = setting("RESUME_FROM", "")
WORK = setting("WORK", "/kaggle/working/dub_work" if os.path.isdir("/kaggle") else os.path.abspath("dub_work"))
TMP = setting("TMP", "/tmp/dub_tmp")
BLOCK = 600          # the sound is made in 10-minute blocks
SR = 48000           # output sound rate

LANG_NAMES = {"hi": "Hindi", "hinglish": "Hinglish", "en": "English", "ur": "Urdu", "bn": "Bengali", "ta": "Tamil",
              "te": "Telugu", "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi", "es": "Spanish", "fr": "French",
              "de": "German", "pt": "Portuguese", "ar": "Arabic", "ru": "Russian", "ja": "Japanese", "ko": "Korean",
              "zh": "Chinese", "id": "Indonesian", "it": "Italian", "tr": "Turkish"}
TGT = {"hindi": "hi"}.get(str(TARGET).lower(), str(TARGET).lower())
ENERGIES = {"calm": (0.45, 0.5), "normal": (0.55, 0.45), "energetic": (0.75, 0.35), "dramatic": (0.95, 0.3)}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def hms(s):
    s = int(round(s))
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}"


def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode:
        raise RuntimeError(f"{cmd[0]} failed: {r.stderr[-800:]}")
    return r.stdout


def pip(*pkgs):
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", *pkgs], check=False)


def load_json(name, default):
    p = os.path.join(WORK, name)
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return default


def save_json(name, data):
    p = os.path.join(WORK, name)
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(p + ".tmp", p)


# ---------------------------------------------------------------- 0. video
def find_video():
    v = VIDEO
    if v and re.match(r"https?://", v):
        dst = os.path.join(TMP, "input" + (os.path.splitext(v.split("?")[0])[1] or ".mp4"))
        if not os.path.exists(dst):
            log("Downloading the video…")
            urllib.request.urlretrieve(v, dst)
        return dst
    if v:
        if not os.path.exists(v):
            raise FileNotFoundError(f"VIDEO not found: {v}")
        return v
    best = None
    for root, _, files in os.walk("/kaggle/input"):
        for f in files:
            if f.lower().endswith((".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi")):
                p = os.path.join(root, f)
                if not best or os.path.getsize(p) > os.path.getsize(best):
                    best = p
    if not best:
        raise FileNotFoundError("No video found. Add your video as Input, or set VIDEO = '/kaggle/input/…/video.mp4'.")
    return best


def duration(path):
    return float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).strip())


def read_audio(path, start=0.0, length=None, rate=SR, channels=1):
    """Decoded sound of a stretch of any file, as float32 numpy [n, channels]."""
    import numpy as np
    cmd = ["ffmpeg", "-v", "error", "-nostdin"]
    if start:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", path]
    if length is not None:
        cmd += ["-t", f"{length:.3f}"]
    cmd += ["-vn", "-ac", str(channels), "-ar", str(rate), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, channels).copy()


# ---------------------------------------------------------------- 1. words
def sentences(seg):
    """A Whisper line as tight (start, end, text) pieces: times from the first
    and last spoken word (Whisper's own line times include silence), split at
    sentence ends and at long pauses, so every dub line sits on its speech."""
    words = [w for w in (seg.words or []) if w.word.strip()]
    if not words:
        return [(seg.start, seg.end, seg.text.strip())]
    out, cur = [], []
    for k, w in enumerate(words):
        cur.append(w)
        end_here = k == len(words) - 1
        if not end_here:
            gap = words[k + 1].start - w.end
            said = w.end - cur[0].start
            if gap > 0.8 or (re.search(r"[.!?।]$", w.word.strip()) and said > 1.2) or said > 14:
                end_here = True
        if end_here:
            out.append((cur[0].start, cur[-1].end, "".join(x.word for x in cur).strip()))
            cur = []
    return out


def find_words(video, total):
    segs = load_json("words.json", {"segs": [], "until": 0.0, "done": False})
    if segs["done"]:
        log(f"Words: {len(segs['segs'])} lines (saved).")
        return segs["segs"]
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        pip("faster-whisper")
        from faster_whisper import WhisperModel
    try:
        import torch
        cuda = torch.cuda.is_available()
    except ImportError:
        torch, cuda = None, False
    log(f"Loading Whisper {WHISPER_MODEL} on {'GPU' if cuda else 'CPU (slow)'}…")
    model = WhisperModel(WHISPER_MODEL, device="cuda" if cuda else "cpu", compute_type="float16" if cuda else "int8")
    lang = segs.get("language") or SOURCE_LANG
    CH = 1200  # 20-minute pieces; each piece starts where the last full line ended
    t0, start = time.time(), segs["until"]
    log(f"Finding the words from {hms(start)}…")
    while segs["until"] < total - 0.5:
        a = segs["until"]
        last_piece = a + CH >= total - 1
        audio = read_audio(video, a, CH, rate=16000)[:, 0]
        if len(audio) < 1600:
            break
        it, info = model.transcribe(audio, language=lang, beam_size=5, vad_filter=True,
                                    vad_parameters=dict(min_silence_duration_ms=400), condition_on_previous_text=False,
                                    word_timestamps=True)
        lang = lang or info.language
        segs["language"] = lang
        got = [(a + x0, a + x1, text) for seg in it for x0, x1, text in sentences(seg)]
        # keep lines that end well before the cut; the rest is heard again in the next piece
        keep = got if last_piece else [g for g in got if g[1] < a + len(audio) / 16000 - 4]
        if not keep and got:
            keep = got[:1]
        for s0, s1, text in keep:
            if text:
                segs["segs"].append({"start": round(s0, 2), "end": round(s1, 2), "text": text})
        segs["until"] = total if last_piece else (keep[-1][1] + 0.05 if keep else a + len(audio) / 16000)
        save_json("words.json", segs)
        speed = (segs["until"] - start) / max(1, time.time() - t0)
        log(f"  {hms(segs['until'])} of {hms(total)} · {len(segs['segs'])} lines · language {lang} · about {hms((total - segs['until']) / max(speed, 1e-3))} left")
    segs["done"] = True
    save_json("words.json", segs)
    del model
    if cuda:
        torch.cuda.empty_cache()
    log(f"Words: {len(segs['segs'])} lines.")
    return segs["segs"]


# ---------------------------------------------------------------- 2. translate
def ai_key():
    k = setting("AI_KEY", "")
    if k:
        return k
    try:
        from kaggle_secrets import UserSecretsClient
        return UserSecretsClient().get_secret(AI_KEY_SECRET)
    except Exception:
        return ""


def ask_ai(prompt, key):
    body = json.dumps({"model": AI_MODEL, "messages": [{"role": "user", "content": prompt}], "temperature": 0.4}).encode()
    for t in range(8):
        req = urllib.request.Request(AI_BASE.rstrip("/") + "/chat/completions", data=body,
                                     headers={"Content-Type": "application/json", "Authorization": "Bearer " + key})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read())["choices"][0]["message"]["content"]
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="ignore")[:300]
            if e.code in (401, 403):
                raise RuntimeError(f"The AI key was refused ({e.code}). Check the {AI_KEY_SECRET} secret. {msg}")
            wait = 20 * (t + 1) if e.code == 429 else 5 * (t + 1)
            log(f"  AI busy ({e.code}), waiting {wait} s…")
            time.sleep(wait)
        except Exception as e:  # network hiccup
            log(f"  AI error ({e}), retrying…")
            time.sleep(5 * (t + 1))
    raise RuntimeError("The AI translator did not answer after many tries. Run again later; finished lines are kept.")


def parse_list(text, n):
    m = re.search(r"\[[\s\S]*\]", re.sub(r"```(?:json)?", "", text or ""))
    if not m:
        return None
    try:
        a = json.loads(m.group(0))
    except Exception:
        return None
    a = [x if isinstance(x, str) else (x or {}).get("text", "") for x in a]
    return a if len(a) == n else None


def translate(segs, src_lang):
    out = load_json("translation.json", {})
    todo = [i for i in range(len(segs)) if str(i) not in out]
    if not todo:
        log(f"Translation: {len(segs)} lines (saved).")
        return [out[str(i)] for i in range(len(segs))]
    if TRANSLATOR == "none":
        for i in todo:
            out[str(i)] = segs[i]["text"]
    elif TRANSLATOR == "google":
        if TGT == "hinglish":
            raise ValueError('Hinglish needs TRANSLATOR = "gemini".')
        tl = {"zh": "zh-CN"}.get(TGT, TGT)
        sl = {"zh": "zh-CN"}.get(src_lang or "auto", src_lang or "auto")

        def google(text):
            url = ("https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" + sl + "&tl=" + tl
                   + "&q=" + urllib.parse.quote(text))
            for t in range(6):
                try:
                    with urllib.request.urlopen(url, timeout=60) as r:
                        return "".join(x[0] for x in json.loads(r.read())[0] if x and x[0])
                except Exception as e:
                    log(f"  Google busy ({e}), waiting…")
                    time.sleep(10 * (t + 1))
            raise RuntimeError("Google Translate keeps refusing. Wait and run again; finished lines are kept.")
        k = 0
        while k < len(todo):
            batch, size = [], 0  # a few lines per request, one per row
            while k < len(todo) and len(batch) < 25 and size + len(segs[todo[k]]["text"]) < 1800:
                batch.append(todo[k])
                size += len(segs[todo[k]]["text"]) + 1
                k += 1
            if not batch:
                batch, k = [todo[k]], k + 1
            res = google("\n".join(segs[i]["text"].replace("\n", " ") for i in batch)).split("\n")
            if len(res) != len(batch):
                res = [google(segs[i]["text"]) for i in batch]
            for i, r in zip(batch, res):
                out[str(i)] = r.strip() or segs[i]["text"]
            save_json("translation.json", out)
            log(f"  translated {len(out)} of {len(segs)}")
            time.sleep(0.3)
    else:
        key = ai_key()
        if not key:
            raise RuntimeError(f'No AI key. Add a free Gemini key as Kaggle secret "{AI_KEY_SECRET}" (Add-ons → Secrets), or set TRANSLATOR = "google".')
        tname = LANG_NAMES.get(TGT, TGT)
        sname = LANG_NAMES.get(src_lang or "", "the original language")
        style = ("Write Hinglish: Hindi in English (Roman) letters, mixed with everyday English words, the way a desi YouTuber talks."
                 if TGT == "hinglish" else
                 f"Write natural spoken {tname}, the way people really talk (not bookish, not formal). Use the {tname} script. "
                 "Common English words that Indians use every day (phone, video, game, level…) can stay in English.")
        B = 30
        t0 = time.time()
        for k in range(0, len(todo), B):
            batch = todo[k:k + B]
            before = [out.get(str(i), "") for i in range(max(0, batch[0] - 4), batch[0])]
            lines = [{"n": j + 1, "sec": round(segs[i]["end"] - segs[i]["start"], 1), "text": segs[i]["text"]} for j, i in enumerate(batch)]
            prompt = "\n\n".join(x for x in [
                f"You are a professional dubbing translator. Translate these lines of a video from {sname} into {tname}.",
                style,
                "Rules: keep names, numbers and meaning; each line must take about as long to SAY as the original (seconds are given), "
                "so it fits the timing; never merge, split or skip lines; no notes.",
                f"Creator's note: {AI_NOTE}" if AI_NOTE else "",
                "Lines just before, for context: " + json.dumps([b for b in before if b], ensure_ascii=False) if any(before) else "",
                "Lines: " + json.dumps(lines, ensure_ascii=False),
                f"Reply with ONLY a JSON array of exactly {len(batch)} strings, in the same order.",
            ] if x)
            res = None
            for _ in range(3):
                res = parse_list(ask_ai(prompt, key), len(batch))
                if res:
                    break
            if not res:  # one by one
                res = [(parse_list(ask_ai(prompt.replace(json.dumps(lines, ensure_ascii=False), json.dumps([dict(l, n=1)], ensure_ascii=False))
                                          .replace(f"exactly {len(batch)} strings", "exactly 1 string"), key), 1) or [segs[i]["text"]])[0]
                       for i, l in zip(batch, lines)]
            for i, r in zip(batch, res):
                out[str(i)] = r.strip() or segs[i]["text"]
            save_json("translation.json", out)
            done = len(out)
            rate = (k + len(batch)) / max(1, time.time() - t0)
            log(f"  translated {done} of {len(segs)} · about {hms((len(todo) - k - len(batch)) / max(rate, 1e-3))} left")
    save_json("translation.json", out)
    log(f"Translation: {len(segs)} lines.")
    return [out[str(i)] for i in range(len(segs))]


# ---------------------------------------------------------------- 3. voice
def split_text(text, limit=250):
    parts = re.findall(r"[^.!?।\n]+[.!?।]*", text) or [text]
    out, cur = [], ""
    for p in (x.strip() for x in parts):
        if not p:
            continue
        if cur and len(cur) + len(p) + 1 > limit:
            out.append(cur)
            cur = p
        else:
            cur = (cur + " " + p).strip()
    if cur:
        out.append(cur)
    return out or [text]


def find_sample():
    if SPEAKER_WAV and os.path.exists(SPEAKER_WAV):
        return SPEAKER_WAV
    for root, _, files in os.walk("/kaggle/input"):
        for f in sorted(files):
            if f.lower().endswith((".wav", ".mp3", ".m4a", ".flac", ".ogg")):
                return os.path.join(root, f)
    raise FileNotFoundError('No voice sample. Add 15–30 s of your voice as Input and set SPEAKER_WAV, or use VOICE = "edge".')


class CloneVoice:
    def __init__(self):
        import torch
        try:
            from chatterbox.mtl_tts import ChatterboxMultilingualTTS
        except ImportError:
            log("Installing Chatterbox (once, a few minutes)…")
            pip("chatterbox-tts")
            from chatterbox.mtl_tts import ChatterboxMultilingualTTS
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        log(f"Loading your voice clone (Chatterbox Multilingual) on {dev}…")
        self.model = ChatterboxMultilingualTTS.from_pretrained(device=dev)
        self.sample = find_sample()
        self.exa, self.cfg = ENERGIES.get(ENERGY, ENERGIES["normal"])
        self.lang = "hi" if TGT in ("hi", "hinglish", "ur") else TGT
        try:  # voice prepared once, not for every line
            self.model.prepare_conditionals(self.sample, exaggeration=self.exa)
            self.prepared = True
        except Exception:
            self.prepared = False
        log(f"Voice sample: {self.sample}")

    def __call__(self, text):
        import numpy as np
        import torch
        out = []
        for chunk in split_text(text):
            kw = dict(language_id=self.lang, exaggeration=self.exa, cfg_weight=self.cfg, temperature=0.8)
            if not self.prepared:
                kw["audio_prompt_path"] = self.sample
            with torch.inference_mode():
                w = self.model.generate(chunk, **kw)
            out.append(w.squeeze().detach().cpu().numpy().astype(np.float32))
            out.append(np.zeros(int(self.model.sr * 0.12), np.float32))
        return np.concatenate(out[:-1]) if out else np.zeros(1, np.float32), self.model.sr


async def _edge_all(items, voice, folder):
    import edge_tts
    sem = asyncio.Semaphore(6)

    async def one(i, text):
        dst = os.path.join(folder, f"{i:06d}.mp3")
        if os.path.exists(dst):
            return
        async with sem:
            for t in range(5):
                try:
                    await edge_tts.Communicate(text, voice).save(dst + ".part")
                    os.replace(dst + ".part", dst)
                    return
                except Exception as e:
                    if t == 4:
                        raise RuntimeError(f"Free Microsoft voice failed on line {i + 1}: {e}")
                    await asyncio.sleep(3 * (t + 1))
    await asyncio.gather(*(one(i, t) for i, t in items))


def make_voices(segs, lines):
    import numpy as np
    import soundfile as sf
    folder = os.path.join(WORK, "voice")
    os.makedirs(folder, exist_ok=True)
    have = lambda i: os.path.exists(os.path.join(folder, f"{i:06d}.flac"))
    todo = [i for i, t in enumerate(lines) if t.strip() and not have(i)]
    log(f"Voice: {len(lines) - len(todo)} lines saved, {len(todo)} to make.")
    if not todo:
        return folder
    custom = G.get("my_tts")
    if VOICE == "edge" and not custom:
        try:
            import edge_tts  # noqa
        except ImportError:
            pip("edge-tts")
        raw = os.path.join(TMP, "edge")
        os.makedirs(raw, exist_ok=True)
        for k in range(0, len(todo), 300):
            batch = todo[k:k + 300]
            run_async(_edge_all([(i, lines[i]) for i in batch], EDGE_VOICE, raw))
            for i in batch:
                a = read_audio(os.path.join(raw, f"{i:06d}.mp3"), rate=24000)[:, 0]
                sf.write(os.path.join(folder, f"{i:06d}.flac"), a, 24000)
            log(f"  voiced {k + len(batch)} of {len(todo)}")
        return folder
    tts = custom or CloneVoice()
    t0 = time.time()
    for n, i in enumerate(todo):
        try:
            wav, rate = tts(lines[i]) if not custom else custom(lines[i], TGT)
        except Exception as e:
            log(f"  line {i + 1} failed ({e}); trying once more")
            wav, rate = tts(lines[i]) if not custom else custom(lines[i], TGT)
        sf.write(os.path.join(folder, f"{i:06d}.flac"), np.asarray(wav, np.float32), int(rate))
        if n % 25 == 24 or n == len(todo) - 1:
            el = time.time() - t0
            log(f"  voiced {n + 1} of {len(todo)} · about {hms(el / (n + 1) * (len(todo) - n - 1))} left")
    return folder


def run_async(coro):
    """asyncio.run, also inside Jupyter (which already runs an event loop)."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    import threading
    box = {}

    def target():
        try:
            box["value"] = asyncio.run(coro)
        except Exception as e:
            box["error"] = e
    th = threading.Thread(target=target)
    th.start()
    th.join()
    if "error" in box:
        raise box["error"]
    return box.get("value")


# ---------------------------------------------------------------- 4. timing
def stretch(x, rate, speed):
    """Faster without changing the pitch (ffmpeg atempo)."""
    import numpy as np
    if speed <= 1.01:
        return x
    p = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-",
                        "-filter:a", f"atempo={speed:.4f}", "-f", "f32le", "-"], input=x.astype(np.float32).tobytes(), capture_output=True)
    return np.frombuffer(p.stdout, dtype=np.float32)


def load_clip(folder, i):
    import numpy as np
    import soundfile as sf
    p = os.path.join(folder, f"{i:06d}.flac")
    if not os.path.exists(p):
        return None
    x, rate = sf.read(p, dtype="float32")
    if x.ndim > 1:
        x = x.mean(axis=1)
    # trim silence at the ends, even loudness
    loud = np.where(np.abs(x) > 0.01)[0]
    if len(loud):
        x = x[max(0, loud[0] - int(0.03 * rate)): loud[-1] + int(0.08 * rate)]
    rms = float(np.sqrt(np.mean(x ** 2))) if len(x) else 0
    if rms > 1e-4:
        x = x * min(8.0, 0.1 / rms)
    if rate != SR:  # resample to 48 kHz
        n = int(len(x) * SR / rate)
        x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    return x


def place(segs, folder):
    """Where each line goes and how fast: each starts at its original time,
    may run into the pause after it, is sped up to MAX_SPEED if needed, and
    otherwise pushes the next line a little later (caught up in the pauses)."""
    plan = load_json("plan.json", None)
    if plan and len(plan) == len(segs):
        return plan
    plan = []
    prev_end = 0.0
    for i, s in enumerate(segs):
        x = load_clip(folder, i)
        if x is None or not len(x):
            plan.append(None)
            continue
        length = len(x) / SR
        start = max(s["start"], prev_end + 0.08)
        nxt = segs[i + 1]["start"] if i + 1 < len(segs) else start + length
        room = max(0.3, nxt - start - 0.05)
        speed = 1.0
        if length > room:
            speed = min(MAX_SPEED, length / room)
        end = start + length / speed
        plan.append({"start": round(start, 3), "end": round(end, 3), "speed": round(speed, 3)})
        prev_end = end
    save_json("plan.json", plan)
    late = [p["start"] - s["start"] for p, s in zip(plan, segs) if p]
    if late:
        log(f"Timing: lines start on time on average ({sum(late) / len(late):.2f} s late, at most {max(late):.1f} s).")
    return plan


# ---------------------------------------------------------------- 5. sound
_demucs = None


def background(video, t0, length):
    """The original sound without the voice (music, effects), stereo at 48 kHz."""
    import numpy as np
    x = read_audio(video, t0, length, rate=44100 if BACKGROUND == "music" else SR, channels=2)
    if BACKGROUND == "none":
        return np.zeros((int(round(length * SR)), 2), np.float32)
    if BACKGROUND == "quiet":
        return x * QUIET_VOLUME
    global _demucs
    import torch
    if _demucs is None:
        try:
            from demucs.pretrained import get_model
        except ImportError:
            log("Installing Demucs (removes the old voice, keeps the music)…")
            pip("demucs")
            from demucs.pretrained import get_model
        _demucs = get_model("htdemucs")
        _demucs.to("cuda" if torch.cuda.is_available() else "cpu").eval()
    from demucs.apply import apply_model
    dev = next(_demucs.parameters()).device
    wav = torch.from_numpy(x.T.copy()).to(dev)
    ref = wav.mean(0)
    wav = (wav - ref.mean()) / (ref.std() + 1e-8)
    with torch.inference_mode():
        src = apply_model(_demucs, wav[None], split=True, overlap=0.1, progress=False)[0]
    src = src * (ref.std() + 1e-8) + ref.mean()
    vocals = _demucs.sources.index("vocals")
    music = sum(src[k] for k in range(len(_demucs.sources)) if k != vocals).cpu().numpy().T
    n = int(round(length * SR))
    out = np.stack([np.interp(np.linspace(0, len(music) - 1, n), np.arange(len(music)), music[:, c]) for c in (0, 1)], 1)
    return out.astype(np.float32)


def make_sound(video, total, segs, folder, plan):
    import numpy as np
    blocks = os.path.join(WORK, "sound")
    os.makedirs(blocks, exist_ok=True)
    nb = math.ceil(total / BLOCK)
    t0 = time.time()
    for b in range(nb):
        dst = os.path.join(blocks, f"{b:04d}.m4a")
        if os.path.exists(dst):
            continue
        a, length = b * BLOCK, min(BLOCK, total - b * BLOCK)
        n = int(round(length * SR))
        mix = background(video, a, length)[:n]
        if len(mix) < n:
            mix = np.pad(mix, ((0, n - len(mix)), (0, 0)))
        voice = np.zeros(n, np.float32)
        for i, p in enumerate(plan):
            if not p or p["end"] <= a or p["start"] >= a + length:
                continue
            x = stretch(load_clip(folder, i), SR, p["speed"])
            at = int(round((p["start"] - a) * SR))
            lo, hi = max(0, at), min(n, at + len(x))
            if hi > lo:
                voice[lo:hi] += x[lo - at:hi - at]
        mix += voice[:, None] * 0.9
        peak = np.abs(mix).max() if len(mix) else 0
        if peak > 0.98:  # soft limiter
            mix = np.tanh(mix / 0.98) * 0.98
        pcm = (np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes()
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "2", "-i", "-",
                        "-c:a", "aac", "-b:a", "192k", dst + ".part.m4a"], input=pcm, check=True)
        os.replace(dst + ".part.m4a", dst)
        el = time.time() - t0
        log(f"  sound block {b + 1} of {nb} ({hms(a)}–{hms(a + length)}) · about {hms(el / (b + 1) * (nb - b - 1))} left")
    return [os.path.join(blocks, f"{b:04d}.m4a") for b in range(nb)]


# ---------------------------------------------------------------- 6. output
def srt(items):
    def ts(s):
        ms = int(round(s * 1000))
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"
    return "\n".join(f"{k + 1}\n{ts(a)} --> {ts(b)}\n{t}\n" for k, (a, b, t) in enumerate(items))


def finish(video, blocks, segs, lines, plan):
    name = os.path.splitext(os.path.basename(video))[0] + f"-dub-{TARGET}"
    out_dir = os.path.dirname(WORK.rstrip("/"))
    out = os.path.join(out_dir, name + ".mp4")
    lst = os.path.join(TMP, "blocks.txt")
    with open(lst, "w") as f:
        f.writelines(f"file '{b}'\n" for b in blocks)
    sound = os.path.join(TMP, "dub.m4a")
    log("Joining the sound…")
    run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c:a", "aac", "-b:a", "192k", sound])
    log("Putting the new sound on the video (the picture is copied, not re-encoded)…")
    cmd = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", video, "-i", sound, "-map", "0:v:0", "-map", "1:a:0"]
    if KEEP_ORIGINAL_TRACK:
        cmd += ["-map", "0:a:0?", "-c:a:1", "aac", "-b:a:1", "128k", "-metadata:s:a:1", "title=Original"]
    cmd += ["-c:v", "copy", "-c:a:0", "copy", "-metadata:s:a:0", f"title={LANG_NAMES.get(TGT, TGT)} dub", out]
    try:
        run(cmd)
    except RuntimeError:  # a picture format MP4 cannot hold: make an MKV instead
        out = out[:-4] + ".mkv"
        cmd[-1] = out
        run(cmd)
    with open(os.path.join(out_dir, name + ".srt"), "w", encoding="utf-8") as f:
        f.write(srt([(p["start"], p["end"], t) for p, t in zip(plan, lines) if p]))
    with open(os.path.join(out_dir, os.path.splitext(os.path.basename(video))[0] + "-original.srt"), "w", encoding="utf-8") as f:
        f.write(srt([(s["start"], s["end"], s["text"]) for s in segs]))
    return out


# ---------------------------------------------------------------- run
def main():
    os.makedirs(WORK, exist_ok=True)
    os.makedirs(TMP, exist_ok=True)
    if RESUME_FROM and os.path.isdir(RESUME_FROM):
        log(f"Continuing from {RESUME_FROM}…")
        shutil.copytree(RESUME_FROM, WORK, dirs_exist_ok=True)
    started = time.time()
    video = find_video()
    total = duration(video)
    log(f"Video: {video} ({hms(total)}). Target: {LANG_NAMES.get(TGT, TGT)} · voice: {'my_tts' if G.get('my_tts') else VOICE} · translator: {TRANSLATOR}")
    settings = {"video": os.path.basename(video), "duration": round(total, 2), "target": TARGET, "translator": TRANSLATOR}
    old = load_json("settings.json", None)
    if old and (old.get("video"), old.get("duration")) != (settings["video"], settings["duration"]):
        raise RuntimeError(f"{WORK} belongs to another video ({old.get('video')}). Set WORK to a new folder.")
    if old and (old.get("target"), old.get("translator")) != (TARGET, TRANSLATOR):
        log("Target or translator changed: translating and voicing again.")
        for p in ("translation.json", "plan.json"):
            if os.path.exists(os.path.join(WORK, p)):
                os.remove(os.path.join(WORK, p))
        shutil.rmtree(os.path.join(WORK, "voice"), ignore_errors=True)
        shutil.rmtree(os.path.join(WORK, "sound"), ignore_errors=True)
    save_json("settings.json", settings)

    log("Step 1 of 5 · finding the words")
    segs = find_words(video, total)
    if not segs:
        raise RuntimeError("No speech found in this video.")
    log("Step 2 of 5 · translating")
    lines = translate(segs, load_json("words.json", {}).get("language") or SOURCE_LANG)
    log("Step 3 of 5 · making the new voice")
    folder = make_voices(segs, lines)
    log("Step 4 of 5 · timing and sound")
    plan = place(segs, folder)
    blocks = make_sound(video, total, segs, folder, plan)
    log("Step 5 of 5 · saving the video")
    out = finish(video, blocks, segs, lines, plan)
    log(f"✓ Done in {hms(time.time() - started)}: {out}")
    log("  Download it from the Output tab (or the folder icon → /kaggle/working). Subtitles (.srt) are next to it.")
    return out


if __name__ == "__main__" or G.get("__name__") == "__main__":
    RESULT = main()
