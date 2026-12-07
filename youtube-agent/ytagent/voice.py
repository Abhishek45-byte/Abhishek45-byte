"""Step 2b: turn each script segment into speech.

edge-tts (Microsoft neural voices, free, no key) first, gTTS as a backup.
"silent" exists only for testing the video pipeline offline.
"""
import asyncio
import subprocess
from pathlib import Path


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "default=nw=1:nk=1", str(path)], capture_output=True, text=True)
    return float(out.stdout.strip())


def _edge(text, voice, rate, path):
    import edge_tts

    async def go():
        await edge_tts.Communicate(text, voice, rate=rate).save(str(path))
    asyncio.run(go())


def _gtts(text, lang, path):
    from gtts import gTTS
    gTTS(text=text, lang="hi" if lang in ("hindi",) else "en", tld="co.in" if lang == "hinglish" else "com").save(str(path))


def _silent(text, path):
    secs = max(2.0, len(text.split()) / 2.6)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono",
                    "-t", f"{secs:.2f}", str(path)], check=True)


def speak(text, path, cfg, engine=None, log=print):
    path = Path(path)
    engines = [engine] if engine else ["edge", "gtts"]
    errors = []
    for e in engines:
        try:
            if e == "edge":
                _edge(text, cfg["voice"], cfg["voice_rate"], path)
            elif e == "gtts":
                _gtts(text, cfg["language"], path)
            elif e == "silent":
                _silent(text, path)
            if path.exists() and path.stat().st_size > 1000:
                return duration(path)
        except Exception as ex:  # noqa: BLE001 - try the next engine
            errors.append(f"{e}: {ex}")
            log(f"  voice {e} failed: {ex}")
    raise RuntimeError("no voice engine worked: " + "; ".join(errors))
