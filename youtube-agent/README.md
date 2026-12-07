# YouTube manga agent

An agent that runs your channel by itself:

1. **Finds** the best fully coloured manga, manhwa and webtoons rated **above 8/10**. It uses the AniList `Full Color` tag and score, checks the score on MyAnimeList too, and skips anything it already covered.
2. **Writes a script that sounds like a person talking**: a hook in the first 15 seconds, real opinions, one honest weakness, no spoilers past the setup, and no "AI words" (delve, tapestry, em dashes...). It **makes the video** from that: a natural neural voice, cover / banner / character cards with slow camera moves, burned-in subtitles, optional music, and loudness at YouTube's -14 LUFS. It also makes a 9:16 **Short** and a 1280x720 **thumbnail**.
3. **Uploads** to your channel with the title, a full description (hook, clickable chapters, manga info, credits, hashtags), tags, thumbnail and playlist. It also posts a first comment that asks viewers a question, and uploads the Short with a link to the full video.
4. **Learns**: every run reads your views. Genres that got more views per day are picked more often, and `state/report.md` shows what is working.

```
youtube-agent/
  agent.py              commands: auth, discover, run, stats, demo
  config.json           your settings (channel name, language, length, privacy...)
  ytagent/discover.py   step 1: AniList + MyAnimeList
  ytagent/scriptwriter.py  step 2: human-sounding script + YouTube text (any OpenAI-compatible AI)
  ytagent/voice.py      voice: edge-tts (free), gTTS backup
  ytagent/video.py      video, Short, thumbnail (Pillow + ffmpeg)
  ytagent/pages.py      optional: use chapter pages you downloaded
  ytagent/youtube.py    step 3: upload, playlist, comment, stats
  ytagent/growth.py     learning from views + report
  state/history.json    what was made and how it did
```

## Hindi voice (the default)

Videos are made in **Hindi**: the script is written in everyday spoken Hindi (Devanagari, with the English words people really use, like स्टोरी and कैरेक्टर). It is read by Microsoft's free neural Hindi voice `hi-IN-MadhurNeural`, with Hindi subtitles, a Hindi thumbnail and a Hindi description. Titles and tags mix Hindi and English (for example, "Solo Leveling Review: ये मैनहवा क्यों पढ़ना चाहिए?"), because people search both ways.

Want a female voice? Set `"voice": "hi-IN-SwaraNeural"` in `config.json`. Hear a voice first:

```bash
edge-tts --voice hi-IN-MadhurNeural --text "नमस्ते दोस्तों, आज का मैनहवा कमाल का है" --write-media test.mp3
```

On Windows and Mac, Hindi subtitles need a Hindi font. Windows has Nirmala UI built in. On Linux, run `sudo apt install fonts-noto-core`.

## Setup (once, about 20 minutes)

### 1. Install

You need Python 3.10+ and ffmpeg (`winget install ffmpeg` / `brew install ffmpeg` / `sudo apt install ffmpeg`).

```bash
cd youtube-agent
```

```bash
pip install -r requirements.txt
```

Test it without any keys (made-up manga, silent voice):

```bash
python agent.py demo --voice silent
```

### 2. Script AI key

Get a key at openrouter.ai (Keys page). The default model is `anthropic/claude-sonnet-5.5`; change `llm_model` in `config.json` to use any other model. Any OpenAI-compatible service works: set `LLM_BASE_URL` and `LLM_MODEL`.

```bash
export LLM_API_KEY=sk-or-...
```

On Windows PowerShell: `$env:LLM_API_KEY="sk-or-..."`. Without a key the agent still runs, but writes a plain template script.

### 3. YouTube login

1. Go to console.cloud.google.com, create a project, and enable **YouTube Data API v3**.
2. Open **OAuth consent screen**: choose External, add your Google account as a test user, then press **Publish app** ("In production"). If you stay in "Testing", Google logs the agent out every 7 days. Because the app is unverified, you see a warning when you log in: press Advanced → continue. That's fine for your own channel.
3. Open **Credentials → Create credentials → OAuth client ID → Desktop app**. Download the JSON, save it as `youtube-agent/client_secret.json`, then run:

```bash
python agent.py auth
```

A browser opens. Pick your channel's account. This saves `token.json` and prints the three values for GitHub (step 5).

### 4. First video

```bash
python agent.py discover
```

```bash
python agent.py run
```

Watch `output/<date>-<title>/video.mp4`, `short.mp4` and `thumbnail.jpg`, and read `description.txt`. When you like them:

```bash
python agent.py run --upload --privacy private
```

### 5. Run it every day by itself (GitHub Actions, free)

In GitHub → this repository → Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `LLM_API_KEY` | your OpenRouter key |
| `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN` | printed by `python agent.py auth` |

Merge this branch into the default branch. The workflow `.github/workflows/youtube-agent.yml` then runs every day: it updates stats, makes one video and its Short, uploads them, and commits `state/` back. You can also start it by hand in the Actions tab. The finished files stay downloadable there for 7 days.

Uploads are **private** until you change that. Once you've checked a few, add a repository **variable** `AGENT_PRIVACY` = `schedule`. Each video then goes public at the next `publish_hour` (18:00 India time by default).

## Settings (`config.json`)

| Setting | Default | |
|---|---|---|
| `channel_name` | Manga Colors | said in the script, shown on screen |
| `language` | hindi | `hindi`, `hinglish` or `english` (picks a matching voice) |
| `voice` | hi-IN-MadhurNeural | Hindi male voice. Female: `hi-IN-SwaraNeural`. English: `en-US-AndrewMultilingualNeural`. All voices: `edge-tts --list-voices` |
| `voice_rate` | +0% | speaking speed, e.g. `+8%` faster, `-5%` slower |
| `format` | review | `review` = one manga, `top` = a top-`top_n` countdown |
| `min_anilist_score` / `min_mal_score` | 81 / 8.0 | "above 8" |
| `required_tags` | Full Color | AniList tags. `[]` = any manga |
| `countries` | any | `["KR"]` = manhwa only, `["JP"]` = Japanese manga |
| `target_minutes` | 6 | script length |
| `make_short` | true | also make and upload a Short |
| `privacy` | private | `private`, `unlisted`, `public`, `schedule` |
| `music_dir` | music | put royalty-free mp3s here (YouTube Audio Library) |

## Using chapter pages you downloaded

By default the video uses the cover, banner and character art from AniList. That is safer for copyright and is how review channels work. To show the actual pages instead (for example, downloaded with a manga downloader extension in your browser), run:

```bash
python agent.py run --pages "C:/Users/you/Downloads/Some Manhwa/Chapter 1"
```

Tall webtoon strips are cut at the blank gaps between panels and spread across the script. Note that chapter pages are the publisher's copyrighted art. Channels that post full pages get copyright claims and strikes much more often than review channels. Use a few panels to support what you're saying, not whole chapters.

## Good to know

- **YouTube keeps uploads private until Google audits the API project.** New Google Cloud projects can only upload private videos. Fill in the YouTube API audit form (Google Cloud → YouTube Data API → Quotas → "request audit") to publish through the API. Until then, switch videos to public in YouTube Studio.
- **Quota:** about 6 uploads a day (a video and its Short count as 2).
- **Custom thumbnails** need a phone-verified channel (youtube.com/verify).
- **Monetisation:** YouTube's "inauthentic content" rule targets mass-produced, repetitive videos. Read each script before it goes public, add your own opinion where you can, and keep the pace at one video a day or less. The agent varies the hook, structure and visuals, but your own voice and taste are what make a channel grow.
- **Pin the first comment** in YouTube Studio; the API can post a comment but can't pin it.
- `python agent.py stats` writes `state/report.md`: views, likes, comments, views per day, and which genres the agent now prefers.
