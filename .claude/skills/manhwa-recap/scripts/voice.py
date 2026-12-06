"""Voice every line of a recap script, with an automatic listening check.

Usage (inside the skill's venv, run with python -I):
  python -I voice.py --script script.tsv --out voice/ --engine omnivoice \
      --ref my_voice.wav --ref-text "exact words spoken in my_voice.wav"
  python -I voice.py --script script.tsv --out voice/ --engine kokoro --kokoro-voice hm_omega

script.tsv: one line per kept panel:  <panel number> TAB <mood> TAB <narration in Devanagari>
Writes voice/NNN.wav (24 kHz mono, one per panel) and voice/report.tsv.
Each take is transcribed with Whisper and compared to the text; a take that
does not match well enough is generated again (best take is kept).
Already finished panels are skipped, so a stopped run can simply be started again.
Use --only 12,57 to redo single panels (their files are overwritten).
"""
import argparse, difflib, os, sys, time, unicodedata

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")  # plain downloads work through restrictive proxies
import numpy as np
import soundfile as sf
import scipy.signal as ss

SR = 24000
SPEED = {"action": 1.12, "funny": 1.08, "epic": 1.03, "tense": 1.03, "mystery": 0.97,
         "dark": 0.97, "calm": 1.0, "sad": 0.93}


def skel(s):
    return "".join(c for c in unicodedata.normalize("NFC", s) if unicodedata.category(c).startswith("L"))


def read_script(path):
    rows = []
    for line in open(path, encoding="utf-8"):
        if line.strip() and not line.startswith("#"):
            n, mood, text = line.rstrip("\n").split("\t", 2)
            rows.append((int(n), mood.strip(), text.strip()))
    return rows


class Omni:
    def __init__(self, a):
        import torch
        from omnivoice import OmniVoice
        torch.set_num_threads(os.cpu_count() or 4)
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        self.m = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map=dev,
                                           dtype=torch.float16 if dev == "cuda" else torch.float32)
        self.prompt = self.m.create_voice_clone_prompt(ref_audio=a.ref, ref_text=a.ref_text)
        self.steps = a.steps

    def say(self, text, mood):
        w = self.m.generate(text=text, language="hi", voice_clone_prompt=self.prompt,
                            speed=SPEED.get(mood, 1.0), num_step=self.steps)[0]
        return (w.numpy() if hasattr(w, "numpy") else np.asarray(w)).reshape(-1).astype("float32")


class Kokoro:
    def __init__(self, a):
        from kokoro import KPipeline
        self.p = KPipeline(lang_code="h", repo_id="hexgrad/Kokoro-82M")
        self.voice = a.kokoro_voice

    def say(self, text, mood):
        parts = [r.audio.numpy() for r in self.p(text, voice=self.voice, speed=SPEED.get(mood, 1.0) * 1.05)]
        return np.concatenate(parts).astype("float32")


class F5Hindi:
    """SPRINGLab/F5-Hindi-24KHz (CC-BY-4.0): Hindi-only F5 model that clones the reference voice."""
    NUKTA = {"क़": "क़", "ख़": "ख़", "ग़": "ग़", "ज़": "ज़", "ड़": "ड़", "ढ़": "ढ़", "फ़": "फ़"}

    def __init__(self, a):
        from huggingface_hub import hf_hub_download
        from f5_tts.api import F5TTS
        repo = "SPRINGLab/F5-Hindi-24KHz"
        self.tts = F5TTS(model="F5TTS_Small", ckpt_file=hf_hub_download(repo, "model_2500000.safetensors"),
                         vocab_file=hf_hub_download(repo, "vocab.txt"))
        self.ref, self.ref_text, self.steps = a.ref, a.ref_text, max(16, a.steps)

    def say(self, text, mood):
        for k, v in self.NUKTA.items():
            text = text.replace(k, v)
        w, sr, _ = self.tts.infer(self.ref, self.ref_text, text, show_info=lambda *x: None, progress=None,
                                  nfe_step=self.steps, speed=SPEED.get(mood, 1.0))
        return np.asarray(w, dtype="float32")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--script", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--engine", choices=["omnivoice", "kokoro", "f5"], default="omnivoice")
    ap.add_argument("--ref", help="reference voice clip, 5-12 s, clean (omnivoice / f5)")
    ap.add_argument("--ref-text", help="exact words spoken in the reference clip")
    ap.add_argument("--kokoro-voice", default="hm_omega", help="hm_omega / hm_psi (male), hf_alpha / hf_beta (female)")
    ap.add_argument("--steps", type=int, default=16, help="omnivoice/f5 quality steps: 16 fast on CPU, 32 best")
    ap.add_argument("--min-score", type=float, default=0.6, help="Whisper text match needed to accept a take")
    ap.add_argument("--takes", type=int, default=2)
    ap.add_argument("--whisper", default="small")
    ap.add_argument("--only", default="", help="comma list of panel numbers to (re)do")
    a = ap.parse_args()
    if a.engine in ("omnivoice", "f5") and not (a.ref and a.ref_text):
        sys.exit("--ref and --ref-text are needed to clone a voice")
    os.makedirs(a.out, exist_ok=True)
    only = {int(x) for x in a.only.split(",") if x.strip()}
    rows = read_script(a.script)
    eng = {"omnivoice": Omni, "kokoro": Kokoro, "f5": F5Hindi}[a.engine](a)
    from faster_whisper import WhisperModel
    asr = WhisperModel(a.whisper, device="cpu", compute_type="int8")
    report = open(os.path.join(a.out, "report.tsv"), "a", encoding="utf-8")
    for i, (n, mood, text) in enumerate(rows, 1):
        path = os.path.join(a.out, f"{n:03d}.wav")
        if only and n not in only:
            continue
        if not only and os.path.exists(path):
            continue
        t0, best = time.time(), None
        for _ in range(a.takes):
            w = eng.say(text.replace("...", ","), mood)
            segs, _ = asr.transcribe(ss.resample_poly(w, 2, 3).astype("float32"), language="hi", beam_size=1)
            heard = "".join(s.text for s in segs)
            score = difflib.SequenceMatcher(None, skel(text), skel(heard)).ratio()
            if best is None or score > best[0]:
                best = (score, w, heard)
            if score >= a.min_score:
                break
        score, w, heard = best
        w = w / max(1e-6, float(np.abs(w).max())) * 0.9
        sf.write(path, w, SR)
        report.write(f"{n}\t{score:.2f}\t{len(w) / SR:.1f}\t{heard.strip()}\n")
        report.flush()
        print(f"[{i}/{len(rows)}] panel {n} {mood} {len(w) / SR:.1f}s match {score:.2f} ({time.time() - t0:.0f}s)", flush=True)
    print("ALLDONE", flush=True)


if __name__ == "__main__":
    main()
