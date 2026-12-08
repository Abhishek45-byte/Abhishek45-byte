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

## How the dub stays in sync

- Every line is voiced on its own and placed where the original line starts.
- If the new line is longer than the original, it first runs into the pause after it. If that is not enough, it is sped up without changing the pitch, up to the limit you set (default 1.3×). If it still does not fit, the video under that line is slowed a little.
- With **Cut pauses** on, long silences become short ones, so the video gets tighter. The pauses that are kept stay in the right place for the dub.

## Files

- `js/core.js`: edit plan, speed-up (WSOLA), pause finder, mix and SRT. Has no page code, so it can be tested in Node.
- `js/media.js`: reads frames fast with WebCodecs + mp4box for MP4/MOV, and by seeking for other formats. Also draws frames and exports the MP4.
- `js/whisper-worker.js`: Whisper through Transformers.js, in a worker.
- `js/app.js`: the page.
- Shared with Manhwa Studio: `../manhwa-studio/js/tts.js`, `localvoice.js`, `compat.js`, `vendor/mp4-muxer.js`.

Only dub videos you own or have permission to use.
