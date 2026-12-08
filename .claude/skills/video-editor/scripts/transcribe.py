#!/usr/bin/env python3
"""transcribe.py - speech to text with word timings (faster-whisper, runs locally, free).

  python3 transcribe.py IN.mp4 [--model small] [--lang en|hi|...] [--translate]

Writes next to the input:
  IN.srt          subtitles (sentence cues)
  IN.words.json   [{"word","start","end"}, ...]  -> vid.py captions --words / vid.py shorts --words
  IN.txt          timestamped transcript, one cue per line ([12.3-15.8] text) - read this to pick highlights

Models: tiny < base < small (default, good on CPU) < medium < large-v3 (best, slow on CPU).
First run downloads the model from huggingface.co.
"""
import argparse, json, os, sys


def ts(x):
    h, r = divmod(x, 3600); m, s = divmod(r, 60)
    return f"{int(h):02d}:{int(m):02d}:{int(s):02d},{int(round((s - int(s)) * 1000)) % 1000:03d}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("--model", default="small")
    ap.add_argument("--lang", default=None, help="spoken language code; omit to auto-detect")
    ap.add_argument("--translate", action="store_true", help="output English whatever the spoken language")
    a = ap.parse_args()
    if not os.path.exists(a.input):
        print(json.dumps({"ok": False, "message": f"no such file: {a.input}"})); sys.exit(1)
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print(json.dumps({"ok": False, "kind": "missing_tool",
                          "message": "pip install faster-whisper (or run scripts/setup.sh)"})); sys.exit(1)

    # decode with ffmpeg ourselves (16 kHz mono float) - avoids PyAV version breakage
    import subprocess
    import numpy as np
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", a.input, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                         capture_output=True)
    if pcm.returncode != 0 or not pcm.stdout:
        print(json.dumps({"ok": False, "message": "no audio could be decoded from the input"})); sys.exit(1)
    audio = np.frombuffer(pcm.stdout, dtype=np.float32)

    model = WhisperModel(a.model, device="auto", compute_type="auto")
    segs, info = model.transcribe(audio, language=a.lang, word_timestamps=True, vad_filter=True,
                                  task="translate" if a.translate else "transcribe")
    base = os.path.splitext(a.input)[0]
    words, srt, txt = [], [], []
    for i, s in enumerate(segs, 1):
        text = s.text.strip()
        srt.append(f"{i}\n{ts(s.start)} --> {ts(s.end)}\n{text}\n")
        txt.append(f"[{s.start:.1f}-{s.end:.1f}] {text}")
        for w in s.words or []:
            words.append({"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)})
    open(base + ".srt", "w", encoding="utf-8").write("\n".join(srt))
    open(base + ".txt", "w", encoding="utf-8").write("\n".join(txt) + "\n")
    json.dump(words, open(base + ".words.json", "w", encoding="utf-8"), ensure_ascii=False)
    print(json.dumps({"ok": True, "language": info.language, "probability": round(info.language_probability, 2),
                      "cues": len(srt), "words": len(words),
                      "wrote": [base + ".srt", base + ".words.json", base + ".txt"]}))


if __name__ == "__main__":
    main()
