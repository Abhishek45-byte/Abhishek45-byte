# Manhwa Studio — auto explainer video maker

Turn a **whole manhwa / webtoon chapter** into a long explainer video, right in the browser.
Nothing is uploaded to a server: images, voiceover and the finished video stay on your computer.

## Free AI for the one-click video (no Claude key)

In the Script step, choose **"AI, free one-click"**, then pick a **Free AI service**, add its key and press **▶ Test the AI**. Every service below uses the official free tier of real providers with your own accounts:

| Service | Endpoint | Model | Setup |
|---|---|---|---|
| **FreeLLMAPI** ([github](https://github.com/tashfeenahmed/freellmapi)) | `http://127.0.0.1:31415/v1` (desktop app) or `http://localhost:3001/v1` (npm / Docker); the app finds either | `auto` | Run it on your computer and add your free provider keys (a Google / Gemini key is needed for reading panels). Allow this website: on Windows run `setx DASHBOARD_ORIGINS https://abhishek45-byte.github.io` in Command Prompt, then **quit FreeLLMAPI completely** (tray icon → Quit) and open it again. If it still can't be reached, the Test button says whether FreeLLMAPI is not running or is running but not allowing the site. |
| **OmniRoute** ([github](https://github.com/cheaper-inference/OmniRoute)) | `http://localhost:20128/v1` | `auto/vision` | `npm install -g omniroute`, then `omniroute`. Connect providers and create an API key in its dashboard. Set `CORS_ALLOWED_ORIGINS=https://abhishek45-byte.github.io` (or add the site in its CORS setting). |
| **FreeModel** ([freemodel.in](https://freemodel.in)) | `https://freemodel.in/v1` | `claude-haiku-5.5` | Paste your `fm_…` key. Works straight from the browser. Other models that read images: `gpt-6.2-astra`, `grok-4.7`, `deepseek-v4.1-flash-1017`. |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash` | Free key from aistudio.google.com. |
| **OpenRouter** | `https://openrouter.ai/api/v1` | a `:free` vision model | Free key from openrouter.ai. |

Free tiers have rate limits. If a run stops on a limit, press the button again: panels that already have a line are skipped.

## ⚡ One-click video

Step 1 has a **One-click video** card. Set it up once, then every chapter goes from upload to finished video in one go:

1. **Script step:** choose "AI, with my own API keys" and add a Claude API key.
2. **Voice step:** choose your voice. Either **🧬 Clone my voice** with Cartesia or ElevenLabs, or **My voice clone** with your Kaggle server link.
3. Optionally, set a **Video length** (e.g. `23:40`). In the One-click card you can also tick **Export automatically** and **Start automatically when I upload a chapter**.

Then upload a chapter and press **⚡ Make my video**:

- The AI reads every panel and keeps **only the best parts**. It drops empty, scenery, repeated and sound-effect-only panels (usually 15–40%). If it tries to drop more than 60%, all panels are kept.
- It writes a recap script with **comedy punchlines**: desi one-liners and playful roasts, but not over serious moments.
- The script is spoken in your voice and the panel timing is set automatically. Subtitles and background music are off by default; turn them on in the Style step if you want them.
- If you ticked it, the video is exported.

The card shows a ✓/✗ checklist of what is set up. Both options ("only the best parts" and "comedy") can be switched off.

## How it works: six steps

The left side shows one step at a time; the steps are also at the top, and **Next ▶** moves on:

1. **Chapter:** upload the images. Panels are found and cropped, and you can check them in the panel list (Merge, Split, Delete).
2. **Script:** an AI writes it (free copy-paste with a chat app, or automatically with your own API keys), or you paste your own.
3. **Voice:** an AI voice, your own voice recorded panel by panel, or an uploaded voiceover. Also the minimum time per panel.
4. **Style:** subtitles, camera motion, background, watermark, music, and copying the style of another video.
5. **Export:** 16:9 or 9:16, from 720p up to 4K.
6. **YouTube:** title, description, tags, thumbnail and upload.

**Video length:** in the Voice step under Timing, type a target such as `23:40`. Each panel then holds a little longer after its line, with more time on busy or tall panels, so the video ends at exactly that length. The voice is not slowed down. Without a voice, the panel times are scaled to fit. An uploaded voiceover keeps its own length.

**Subtitles** (off by default, Style step): the narration is shown at the bottom in short chunks, timed to the voice. There are three styles (yellow, white, or white on a dark box) and three sizes.

**Your work is saved in this browser:** the panel layout, script, effects and YouTube text are saved per chapter. Load the same chapter images again (even after closing the tab) and they come back. **Start fresh** clears them. Voice clips are not saved, because they are too big.

## This setup: Gemini free script + Bunty voice

- **Script (automatic, default): free AI with a key.** In *Free AI service* pick **Google Gemini**, **Zhipu GLM (bigmodel.cn)** or **Z.ai GLM (international)**, paste that service's key in *API key*, press *Test the AI*. For GLM, model *auto* uses the free vision model `glm-4.6v-flash` (then `glm-4.1v-thinking-flash`, `glm-4v-flash`); if bigmodel.cn rejects the key, the app tries Z.ai with it and remembers whichever works.
- **Gemini key:** get a free key (no credit card) at [aistudio.google.com → Get API key](https://aistudio.google.com/app/apikey), paste it in Script step → *API key*, press *Test the AI*. The key stays in your browser only. Model *auto* picks the newest free Gemini Flash model for your key. After that, *Make my video* / *Auto-make video* writes the script, Bunty voices it, and the thumbnail + SEO text are made, all in one click.
- **Script (manual): ChatGPT free (copy-paste)**, the second option in *Who writes the script?*. Script step → *Download panel sheets* → *Copy the prompt* → *Open ChatGPT*, attach the sheets, paste the prompt, send → paste ChatGPT's reply → *Import reply*.
- **Voice:** only **Bunty**, your cloned voice in [Mirli](https://github.com/HamSanders/soundbox) on your own computer (free, no API key). Keep Mirli open, press *⟳ Load my Mirli voices* once, and the voice named "Bunty" is picked. If Mirli is not running, the app does not switch to any other voice; the video keeps its subtitles and tells you to open Mirli.
- **Thumbnail + SEO:** with Gemini they are written in the one-click run; with ChatGPT, right after the script is imported the app makes the thumbnail and an SEO title, description and tags (main keyword first, keyword-rich summary, chapters, hashtags). For an even better description, YouTube step → *Copy ChatGPT prompt (SEO)*, paste it in ChatGPT, and paste the reply back in the Script step.

The other script and voice options are only hidden from the menus; their code is still in the app.

## Dub a video (English → Hindi / Hinglish, 3 hours and more)

Open **🎙 Dub a video** (top bar, or `dub.html`). Choose an English video, press **Dub my video**:

1. **English text**: a subtitles file (.srt / .vtt, best), free Whisper speech-to-text in the browser (no key; a model of about 80 MB is downloaded once), or Gemini listening (Gemini key).
2. **Translation** to Hindi (Devanagari, best for the voice) or Hinglish with the free AI key (Gemini or GLM). Each line is kept short enough for its time. Download the translation as .srt, fix lines in Notepad, upload it again.
3. **Bunty speaks every line** in Mirli. A line that is still too long is spoken up to 1.35× faster with the pitch kept.
4. **Save**: the original picture is copied as it is (no re-encoding, so it is fast and keeps the quality), with the dub and a little of the original sound (music, effects). In Chrome / Edge the MP4 is written straight to the place you choose, so 3-hour videos fit. Also: dubbed sound only (.m4a) and Hindi subtitles (.srt).

Long videos take hours (mostly Bunty speaking: about 3,000 lines for 3 hours). Every step saves its progress in the browser: if the tab closes, choose the same video again and press the button to carry on. MP4 (H.264 + AAC) works best; for other files use a subtitles file and *Dubbed sound only*, or convert to MP4 with HandBrake first.

## What it does

1. **Upload the chapter.** Drop all the chapter images (or a whole folder). They are joined top to bottom in file-name order (`001.jpg`, `002.jpg`, …), so a panel that is split across two images is still cropped as one panel.
2. **Panels crop automatically.** The app finds the empty gutters between panels (white, black or any solid colour), trims the side margins, and splits panels that are very tall.
3. **Effects are set automatically for each panel**, based on what the panel looks like:

   | Panel looks like | Camera | Filter | Transition |
   |---|---|---|---|
   | Tall (long vertical panel) | Slow zoom (whole panel) | — | Crossfade |
   | Wide panel (in 9:16 Shorts mode) | Pans left / right | — | — |
   | Lots of action lines and contrast | Impact punch + shake | — | White flash |
   | Lots of red | Tension shake | Rage (red pulse) | — |
   | Dark + blue | Slow zoom in | Cold / mystery | Crossfade |
   | Dark | Slow zoom in | Dramatic vignette | Crossfade |
   | Grey panel in a colour chapter | — | Flashback (sepia + grain) | — |
   | Bright and colourful | — | Glow | — |
   | Everything else | Alternating zoom in / zoom out / drift | — | Crossfade, slide, zoom |

   Every choice can be changed per panel from the dropdowns. "Re-apply auto effects" resets them.
4. **Upload the voiceover and it syncs automatically.** The app finds the pauses between your sentences and moves to the next panel *on a pause*, giving each panel time in proportion to its "time weight" (busy and tall panels get more). You can fine-tune any panel change by dragging its line on the timeline (it snaps to pauses). Dragged lengths are kept when the timing is recalculated; uploading a new voiceover resets them. With the AI voiceover each panel lasts exactly as long as its line, so dragging is turned off there.
5. **Optional background music** (off by default; Style step → Music) loops under the narration and gets quieter while you speak.
6. **Export** a 16:9 (YouTube) or 9:16 (Shorts / Reels) video at 720p, 1080p Full HD, 1440p 2K or 2160p 4K (3840×2160).
   In Chrome or Edge it exports an **MP4 faster than real time**; long videos are written straight to disk. Other browsers record a WebM in real time.

## Free voice in the browser (no server, no key)

Voice step → **Voice: Free voice in the browser** (the default). It runs on your own computer with [Piper](https://github.com/rhasspy/piper) neural voices: Hindi male (Pratham), Hindi female (Priyamvada) or English male (Ryan).

- The first time, it downloads the voice engine and the voice (about 80 MB). After that the browser keeps them.
- Hinglish written in English letters ("Lekin ek raat sab badal gaya") is turned into Hindi letters first, so it is read in Hindi.
- It is not your own voice. For that, use your voice clone server or ElevenLabs / Cartesia.
- One-click falls back to this voice by itself when your voice server or voice key is missing or not working, so the video always has a voice.

## Recap style (the look of big Hindi recap channels)

Style → Background → **Recap style** (now the default):
- The panel fills the full height, with no shadow or border.
- The sides show the same panel zoomed in and darkened.
- Every ~3 seconds the framing punches in to a new zoom, so a panel that stays on screen through a long narration still feels alive.

This matches the layout measured from a popular recap video. For the whole workflow (script style, voice, thumbnail, SEO), see the `manhwa-recap` skill in `.claude/skills/manhwa-recap/`.

## Trailer at the start

In the Export step, the **Trailer at the start** setting chooses a 20 s, 30 s (default), 45 s or 1 min trailer, or none. The trailer is made of the video's best moments: action, epic, funny and tense panels, each with its own voice line, cut fast with a ⚡ HIGHLIGHTS badge. After a flash, the full video plays from the beginning.

It is only added when you export, so editing is not affected. The YouTube chapters start with "Trailer" at 0:00 and shift the other chapters by the trailer's length.

## Hindi script for the voice

Voices speak Hindi best from Hindi letters (देवनागरी). In the Script step, **🔤 Convert the script to Hindi** rewrites every line into spoken Hindi in Devanagari, whether it is English or Hinglish. It uses your AI (free or Claude). Without AI it only converts Hinglish letters.

With **Do this by itself before every voiceover** ticked (the default), one-click does this before making the voice. Choose Language = English to switch it off.

## Mirli: free voice and sound effects on your computer

[Mirli](https://github.com/HamSanders/soundbox) (formerly Soundbox) is a free app that runs voice and sound-effect models on your own computer. No account and no key.

**Set it up once:**

1. Install Mirli from its [download page](https://mirli.app/download/) and download a speech model, a sound-effects model and (for Ears) a speech-to-text model on its Models page.
2. Let this page use it: start Mirli with `MIRLI_ALLOWED_HOSTS=abhishek45-byte.github.io`. On Windows run `setx MIRLI_ALLOWED_HOSTS abhishek45-byte.github.io` once, then open Mirli again. Leave Mirli without an access token, because a web page cannot send one.
3. Voice step → **🎛 Mirli on this computer** → **Check Mirli**. The address is `http://127.0.0.1:17494` unless you changed it. If Chrome asks to allow access to devices on your local network, press Allow.

**Voice:** choose **Mirli on my computer** and press **⟳ Load my Mirli voices**. To speak in your own voice, clone it in Mirli's Voice Lab first and pick it here.

**Sound effects:** Style step → **💥 Sound effects** → On → **Make sound effects**. Each panel gets a sound from its effects:

| Panel | Sound |
|---|---|
| Impact punch | Impact hit |
| Rage filter or tension shake | Low boom / rumble |
| Glow / power | Power-up shimmer |
| Flash, zoom or slide transition, or an action panel | Whoosh |
| Tense or mystery panel | Tension riser |

Automatic sounds are spaced out so they never pile up. Change any panel's sound in the panel list (heartbeat, game system blip and crowd gasp are also there).

Each kind of sound is made once and kept in this browser, so the next chapter reuses it without Mirli. **New takes** makes them again. In one-click, sound effects are made automatically when they are on.

## 👂 Ears: check every voice line

Voice step → **Ears**. It listens to every panel's voice line and flags lines that are cut off, silent, distorted, too fast, or saying the wrong words. **Remake flagged lines** voices only those again. Lines you recorded yourself are never remade.

- **Quick check (no server):** length against the words, silence, clipping and long gaps.
- **Mirli:** also turns each line into text with Mirli's speech-to-text and compares it word by word with the script. Hindi letters are matched with Hinglish written in English letters.
- **Qwen2-Audio on Kaggle:** [Qwen2-Audio-7B-Instruct](https://github.com/QwenLM/Qwen2-Audio) hears each line and judges it. In a Kaggle notebook (GPU T4 ×2, Internet on) run the two lines below, then paste the `…trycloudflare.com/listen` link it prints:
  ```
  !wget -q -O ears_server.py https://abhishek45-byte.github.io/Abhishek45-byte/manhwa-studio/tools/ears_server.py
  %run -i ears_server.py
  ```
  The first run downloads the model (about 15 GB). On your own computer you need an NVIDIA GPU: 16 GB, or 8 GB with `EARS_4BIT=1`. `EARS_DEMO=1` tests the connection without a model.

Tick **Check every voice line with Ears** in the One-click card to check every line, remake the bad ones once, and check those again.

## 🎬 Let Claude watch the video and fix it

After export, Claude Code can watch the video with the [watch](https://github.com/bradautomates/claude-video) skill. It sees the frames and hears what is said, then writes a fix list:

1. Export step → **Let Claude watch the video and fix it** → **⬇ Timing sheet**. Save `manhwa-timing.json` next to the exported video.
2. Install watch in Claude Code once: `/plugin marketplace add bradautomates/claude-video`, then `/plugin install watch@claude-video`.
3. In Claude Code, open this repository (it has the `manhwa-review` skill) and type `/manhwa-review path/to/manhwa-explainer.mp4 path/to/manhwa-timing.json`. It writes `manhwa-fixes.json`. Each fix can be:
   - new narration for a line that doesn't match its panel;
   - removing an empty or repeated panel;
   - a different camera, filter, transition or sound effect;
   - a shorter hold.
4. **Apply fix list**, then **Make voiceover** (only the changed lines are voiced again), then export again.

## Clone your voice inside the app (ElevenLabs / Cartesia)

You can clone your voice without Kaggle. In the Voice step, choose **ElevenLabs** or **Cartesia**, add that service's API key, and open **🧬 Clone my voice**:

1. **● Record sample:** read the text shown for 20–60 seconds. You can also upload a clean recording instead.
2. Listen to it, tick **This is my own voice**, and press **Clone my voice**.
3. The new voice ID is filled in automatically. Press **Make voiceover** and your whole script is spoken in your voice.

Voice cloning has to be included in your plan with that service. On ElevenLabs it needs a paid plan, so check your Cartesia or ElevenLabs plan first. Only clone your own voice, or a voice you have permission to clone.

## Your own voice clone (e.g. on Kaggle)

Voice step → **Voice: My voice clone (my server)**. Every panel's line is sent to your voice-clone model, and each panel stays on screen exactly as long as your cloned voice speaks it.

1. Open your Kaggle notebook. In Settings, turn **Internet on** (this needs a phone-verified account) and pick a GPU if your model needs one.
2. Run your usual cells that load the voice-clone model.
3. In a new cell, run these two lines (or paste the whole of `tools/voice_server.py` into a cell):
   ```
   !wget -q -O voice_server.py https://abhishek45-byte.github.io/Abhishek45-byte/manhwa-studio/tools/voice_server.py
   %run -i voice_server.py
   ```
   - **Any voice clone:** define `def my_tts(text, language): ...` in your notebook first. It can return WAV/MP3 bytes, a file path, or samples (24 kHz by default; set `MY_TTS_SAMPLE_RATE`).
   - **Coqui XTTS v2:** if your notebook made `tts = TTS(...xtts_v2...)`, just set `SPEAKER_WAV` to your voice sample.
   - **Any other model:** edit `synthesize(text, language)` so it returns WAV or MP3 bytes. `numpy_to_wav()` is included.
4. The cell prints a link like `https://xxxx.trycloudflare.com/tts`. It is a free Cloudflare tunnel and needs no account. Paste it into **Voice server URL**, press **▶ Test my voice**, then **Make voiceover**.

Keep the notebook running while the voiceover is made. The link changes each time you run the cell. On your own computer, run `python tools/voice_server.py` and use `http://localhost:8020/tts`. To check the connection without a model, set `MANHWA_VOICE_DEMO=1` and the server answers with beeps.

The server only needs the Python standard library. **Request format (advanced)** lets the app talk to other servers too: it sends a JSON body with `{text}`, `{lang}` and `{voice}`, and expects either audio back or JSON with base64 `audio` or a `url`.

## Your own script

AI studio → **📝 Use my own script**: paste the script or upload a `.txt` file, then press **Use my script**. The text is matched to panels in one of three ways:

- **By line numbers:** lines such as `1. …`, `2) …`, `[3] …`, `#4 …` or `Panel 5: …` go to that panel. A line without a number is joined to the line above it.
- **One paragraph or line per panel:** used when the number of paragraphs or lines is about the same as the number of panels.
- **Plain text:** split into sentences and spread over the panels in order. Busy and tall panels get a little more.

**With an uploaded voiceover, panels follow what is being read.** When the panels have a script, each panel gets the share of *speaking* time that its line needs (pauses don't count). The panel change then lands on the pause right after that line is spoken.

After that, make the AI voiceover or record your own voice. **✨ Auto-make** keeps your script and only adds the voice and the YouTube text. **Write script** asks before it replaces your script.

## Reference video (copy a style you like)

- **YouTube link:** paste the link and press **Copy prompt for Gemini**, then paste the prompt into gemini.google.com (Gemini can watch YouTube links). Paste its reply into the app and press **Apply style**. The app sets:
  - seconds per panel and the minimum time per panel
  - narration style and how the video opens (used when writing the script)
  - language
  - camera motion
  - which transitions are used
  - music mood and volume
  - 16:9 or 9:16
- **Video file:** upload the reference video instead. The app measures the first 8 minutes on your computer: how long each shot lasts, how much the picture moves, and the format.

Only the style is copied, never the other video's script or footage. A web page cannot download YouTube videos itself, which is why the link goes through Gemini.

## Pace and motion

- **Minimum time per panel** (Voiceover section, default 3 s): no panel flashes by faster than this, even with a quick voiceover.
- **Camera motion** (Video section, 0–100): how much panels zoom or shake; 0 keeps them completely still.
- Up/down scrolling on tall panels was removed. Tall panels now show whole, with a slow zoom.

## Free mode (no API key)

The Script step opens in **free copy-paste** mode:

1. **Download panel sheets:** numbered images of your panels, 9 per sheet.
2. **Copy the prompt** and paste it into a free AI chat (chatgpt.com, gemini.google.com or claude.ai) with the sheets attached. If there are too many sheets for one message, send them in parts; the panel numbers keep everything in order.
3. **Paste the AI's reply** into box 3 and press **Import**. Each panel gets its line and mood. You can paste several replies, and the app lists any panels that are still missing.
4. **🎙 Record my voice:** a teleprompter shows each panel and its line, and you read it. Space records, and pressing Space again stops and moves to the next panel. Silence at the start and end is cut. Each panel stays on screen exactly as long as you speak. It is your real voice and needs no key.
5. **YouTube details:**
   - **Make free (template)** fills the title, description (with timestamps) and tags without any AI.
   - **Copy AI prompt** gives the chat a prompt for better ones; paste the reply into box 3.

Free chat apps have their own daily limits on messages and images. There is no free AI voice that works in the browser for Hindi, so the free voice option is your own recording. You can also mix: record some panels yourself and let an AI voice do the rest. It only voices the panels you didn't record.

## AI studio (script, voice, music, YouTube)

Press **✨ Auto-make video** after uploading the chapter. It runs these steps; each also has its own button:

1. **AI script:** Claude (`claude-opus-5-5`) looks at every panel, 14 at a time, keeping track of the story so far. It writes the narration for each panel in Hinglish, Hindi or English. It also tags each panel with a mood, which is used to choose the music. You can edit any line in the panel list. Before it runs, the app shows the estimated Claude cost (roughly $0.07 for 8 panels, about $7 for 800). If Claude declines a request, the API automatically retries it on a fallback model (`fallbacks: "default"`).
2. **AI voiceover:** every panel's line is spoken by ElevenLabs (`eleven_multilingual_v2`, handles Hindi), OpenAI (`gpt-4o-mini-tts`) or Cartesia (`sonic-3.6`). Because each panel has its own clip, panel changes line up exactly with the voice. The pauses between lines vary slightly with the mood. After you edit a line, only the changed panels are voiced again. The finished voice track can be downloaded as WAV.
3. **Automatic music:** the video is split into mood sections (calm / sad / mystery / tense / epic). Each section gets a loop synthesised in the browser, with crossfades between sections, and the music gets quieter while the narrator speaks. It contains no copyrighted tracks, so it should not trigger Content ID music claims.
4. **YouTube metadata:** Claude writes the title, a 1500–3000 character description with timestamped chapters, tags, hashtags, the channel niche, and the thumbnail text. A 1280×720 thumbnail is made from the most striking panel.
5. **Upload:** connect your channel and upload with one click, or tick "Upload automatically when export finishes".

### Keys you need

| What | Where to get it | Used for |
|---|---|---|
| Claude API key | console.anthropic.com → API keys | script + description |
| ElevenLabs, OpenAI **or** Cartesia API key | elevenlabs.io / platform.openai.com / play.cartesia.ai | AI voice |
| Google OAuth client ID | console.cloud.google.com (steps in the app's YouTube section) | YouTube upload |

Keys are typed into the page and saved only in your browser's local storage. They are not in the code and are not sent anywhere except to that service. Don't use this on a shared computer, and don't put keys into the repository.

### YouTube limits to know

- **New Google Cloud projects upload as private only.** YouTube locks videos uploaded through an unverified API project to *private* until the project passes Google's API audit (a form in the Google Cloud console). Until then, upload as private and switch the video to public in YouTube Studio.
- The default API quota allows about **6 uploads per day**.
- Custom thumbnails need a channel verified on YouTube (phone verification).
- YouTube asks creators to tick **"altered or synthetic content"** only for realistic content that could be mistaken for real people or events. An AI narrator voice over manhwa panels usually doesn't need it, but the checkbox is there.
- Monetisation: YouTube's "inauthentic / reused content" rules look at whether videos add original value, not at whether the voice is AI. Edit the script, add your own commentary, and keep each video distinct. Using someone else's manhwa art is also your own copyright responsibility.

## How to run it

It is a static website, no install or build step.

- **Locally:** open `manhwa-studio/index.html` in Chrome or Edge, or run
  `python3 -m http.server` inside `manhwa-studio/` and open http://localhost:8000.
- **Online:** enable GitHub Pages for this repository (Settings → Pages → deploy from branch) and open `/manhwa-studio/`.

## Long videos (hours)

The app is built for long recaps:

- **Many chapters at once:** choose one folder that has a sub-folder per chapter (`ch01/`, `ch02/`, …). Images are joined in folder, then file-name order.
- Full-size images are not kept in memory; only a small copy for analysis. The real image is decoded again only when its panel is on screen.
- The voiceover is stored as 16-bit mono (about 345 MB per hour). For narration longer than about 1 hour, upload it as **several parts** (select `part1.mp3`, `part2.mp3`… together); they are joined in name order. One very long file can be too big for the browser to decode in one go.
- Videos bigger than ~250 MB are written straight to disk (Chrome/Edge asks where to save), so the file size is not limited by memory.
- The panel list shows 120 panels at a time ("Show more" loads the next ones).

Tested: 25 chapter folders (300 images, 800 panels) + a 1-hour voiceover loaded in seconds, all 799 panel changes landed on pauses, and a 1-hour 720p MP4 exported. Export speed depends on the computer: roughly real time for 1080p on a machine without a hardware video encoder, faster with one (most recent laptops/GPUs).

## Tips

- If two panels get joined, open **Panel detection settings** and lower *Min gap between panels*, or use **Split** on that panel. If one panel gets cut in two, use **Merge ↓**.
- If panel changes happen in the middle of sentences, raise *Change panels only on pauses*. If too few pauses are found, raise *Pause detection*.
- Give a panel a higher **Time weight** to keep it on screen longer.
- Space bar plays / pauses the preview.
- 4K takes about 4× longer to export than 1080p and the file is much bigger (~35 Mbps). Most chapter images are only 700–1100 px wide, so 4K is upscaled: it looks sharper on YouTube (higher bitrate) but adds no real detail.

## Files

```
index.html          UI
css/style.css       styles (light + dark)
js/strip.js         load chapter, detect & crop panels
js/analyze.js       per-panel analysis + automatic effects
js/audio.js         voiceover pauses, panel/voice sync, music ducking
js/render.js        frame renderer (shared by preview and export)
js/timeline.js      waveform timeline with draggable panel changes
js/export.js        MP4 export (WebCodecs + mp4-muxer), WebM fallback
js/ai.js            Claude: script from panel images, YouTube metadata
js/tts.js           voice per panel: your voice clone server, ElevenLabs, OpenAI, Cartesia
js/localvoice.js     free voice in the browser (Piper via onnxruntime-web), Hinglish → Devanagari
tools/voice_server.py  Kaggle / local server that exposes your voice clone to the app
js/free.js          free mode: panel sheets, chat prompts, reply import, template metadata
js/recorder.js      teleprompter voice recorder (per-panel clips)
js/reference.js     style from a reference video (Gemini prompt, or measuring a video file)
js/compat.js        free AI via any OpenAI-compatible endpoint (FreeLLMAPI, OmniRoute, Gemini, OpenRouter)
js/trailer.js       trailer of the best moments in front of the exported video
js/captions.js      subtitles: narration cut into short timed chunks
js/music.js         mood sections + synthesised background music
js/youtube.js       Google sign-in, resumable upload, thumbnail
js/app.js           wiring
vendor/mp4-muxer.js       mp4-muxer 5.2.1 (MIT)
vendor/anthropic-sdk.js   Anthropic TypeScript SDK 1.16.0 (Apache-2.0) + zod 4 (MIT), bundled for the browser
```
