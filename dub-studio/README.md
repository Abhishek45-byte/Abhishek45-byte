# Dub Studio: AI dubbing and automatic video editing

Runs in the browser: https://abhishek45-byte.github.io/Abhishek45-byte/dub-studio/

The video stays on your computer. Use Chrome or Edge on a computer, because exporting MP4 needs WebCodecs.

## ⚡ One click

1. Choose a video.
2. Set up steps 2–4 once: how to find the words, the translator and the voice. They are saved.
3. Press **⚡ Do everything**. It finds the words, translates them, voices every line, edits the video and exports an MP4.

You can also do each step on its own, fix lines, and export again.

## Steps

| Step | Options |
|---|---|
| **2 · Find the words** | **Whisper in the browser**: free, no key, the model downloads once (Tiny 40 MB / Base 80 MB / Small 250 MB). Fast on WebGPU. **Online speech API**: Groq (free key at console.groq.com, Whisper large v3), OpenAI or any OpenAI-compatible service. **Upload .srt / .vtt**. **Only find pauses**: no words, edit only. |
| **3 · Translate** | **Free (Google Translate)**. **AI**: Gemini, Groq, OpenRouter, FreeModel, FreeLLMAPI, OmniRoute or OpenAI. The AI keeps each line about as long as the original so it fits the timing, and can write Hinglish. **No translation**: keep the words and change only the voice, for example to your cloned voice. |
| **4 · New voice** | The voices from Voice Studio, with the same saved keys: **your cloned voice, free** (no key: upload 15–30 s of your voice; Hindi, English and 21 more languages; the sample is shared with Voice Studio), the free Hindi or English voice in the browser, your Kaggle voice clone, Mirli, ElevenLabs (all languages), Cartesia and OpenAI. |
| **Lines** | Edit any line and press ↻ to voice it again. ▶ plays the line. ✂ cuts that part out of the video. ⏩ shows how much a line was sped up to fit. |
| **5 · Edit & look** | Cut pauses (keep 0.2, 0.35 or 0.6 s). Cut “um”, “uh” and noise-only lines. Zoom: a punch-in on every other line (jump-cut style), or a slow push-in. Burned-in subtitles (white, yellow or a dark box). Format: same as the video, 16:9 1080p or 720p, 9:16 Shorts/Reels, or 1:1, with a blurred background, a crop or black bars. Original music and sound under the dub. How far long lines may be sped up. |
| **6 · Export** | Preview, then MP4 (H.264 + AAC). You can also download only the sound (WAV), the new subtitles (.srt) or the original words (.srt). |

## Long videos (hours)

A browser tab cannot hold hours of video and sound at once, so videos longer than 90 minutes (or bigger than 1.5 GB) are done **in parts**. A box appears under the player for any video over 40 minutes.

1. Set up steps 2–5 as usual.
2. Press **📁 Choose a folder and start** and pick an empty folder.
3. Dub Studio cuts the video at quiet moments, about every 15 minutes (you can choose 10–30). Each part is dubbed and edited, then saved in the folder as `part-001.mp4`, `part-002.mp4` and so on. It only reads the part it is working on from the file.
4. At the end the parts are joined into one MP4 without re-encoding, plus one `.srt`.

You can stop at any time. To continue, choose the same video, press the button again and pick the same folder: finished parts are kept. This needs Chrome or Edge on a computer and an MP4 or MOV file.

## Very long videos (10 hours and more) on Kaggle

`tools/long_dub.py` does the whole job on Kaggle's free GPU (30 hours a week). It keeps running with your browser closed, and has no daily limit for your cloned voice.

| Step | How |
|---|---|
| Words | Whisper large-v3 on the GPU, with word timing so every line sits exactly on its speech |
| Translation | Gemini (free key) in natural spoken Hindi or Hinglish, keeping each line about as long as the original. Or Google Translate (no key). |
| Voice | Your cloned voice (Chatterbox Multilingual and your 15–30 s sample), or a free Microsoft neural Hindi voice (`VOICE = "edge"`) |
| Sound | Old voice removed with Demucs, music and effects kept (`BACKGROUND = "music"`), or the old sound kept very low (`"quiet"`) |
| Output | One MP4 with the picture copied (no re-encoding), the dub `.srt` and the original `.srt` |

1. New Kaggle notebook. In the right panel set **Accelerator: GPU** and **Internet: On**.
2. **Add Input**: upload your video as a dataset. For your own voice, also upload 15–30 s of it.
3. For the natural translation, get a free key at aistudio.google.com. In **Add-ons → Secrets**, add it as `GEMINI_API_KEY`.
4. Run one cell:

```python
VIDEO = "/kaggle/input/my-video/video.mp4"     # empty = the biggest video in /kaggle/input
TARGET = "hindi"                               # or "hinglish", "ur", "bn", "ta", "en", …
VOICE = "clone"                                # or "edge" (free Hindi voice, no sample)
SPEAKER_WAV = "/kaggle/input/my-voice/sample.wav"
!wget -q -O long_dub.py https://abhishek45-byte.github.io/Abhishek45-byte/dub-studio/tools/long_dub.py
%run -i long_dub.py
```

For a 10-hour video, use **Save Version → Save & Run All (Commit)**: it runs in the background for up to 12 hours and keeps the result in the Output tab. Everything finished is saved in `dub_work`. If a run stops, add that run's output as Input, set `RESUME_FROM = "/kaggle/input/<notebook>/dub_work"` and run again: only the missing work is done. Other settings are at the top of the file: `ENERGY`, `EDGE_VOICE`, `WHISPER_MODEL`, `MAX_SPEED`, `KEEP_ORIGINAL_TRACK`, `AI_NOTE`. You can also plug in any voice with `def my_tts(text, lang): return samples, rate`.

## How the dub stays in sync

- Every line is voiced on its own and placed where the original line starts.
- If the new line is longer than the original, it first runs into the pause after it. If that is not enough, it is sped up without changing the pitch, up to the limit you set (default 1.3×). If it still does not fit, the video under that line is slowed a little.
- With **Cut pauses** on, long silences become short ones, so the video gets tighter. The pauses that are kept stay in the right place for the dub.

## Files

- `js/core.js`: edit plan, speed-up (WSOLA), pause finder, mix and SRT. Has no page code, so it can be tested in Node.
- `js/media.js`: reads frames fast with WebCodecs + mp4box for MP4/MOV, and by seeking for other formats. Also draws frames and exports the MP4.
- `js/whisper-worker.js`: Whisper through Transformers.js, in a worker.
- `js/longfile.js`: long videos. Reads only the MP4 index, then decodes one part's sound and frames straight from the file, and joins part MP4s without re-encoding.
- `tools/long_dub.py`: the Kaggle notebook for very long videos.
- `js/app.js`: the page.
- Shared with Manhwa Studio: `../manhwa-studio/js/tts.js`, `localvoice.js`, `compat.js`, `vendor/mp4-muxer.js`.

Only dub videos you own or have permission to use.
