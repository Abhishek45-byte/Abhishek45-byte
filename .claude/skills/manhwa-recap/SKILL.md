---
name: manhwa-recap
description: Turn a manhwa/manga/webtoon chapter (a folder or zip of page images) into a finished Hindi YouTube recap. It reads every panel, writes a storyteller script, makes a cloned or free voiceover with an automatic listening check, edits the video in the "recap style" (full-height panel, zoomed background, punch-ins, trailer; no subtitles or background music unless asked) with Manhwa Studio, and makes the thumbnail, title, description, chapters and tags. Use when the user uploads chapter images or a zip and asks for a recap video, a voiceover, a thumbnail or YouTube SEO for it.
---

# Manhwa recap: chapter in, YouTube-ready video out

Read `STYLE.md` first. It is the breakdown of the reference video, and every choice below follows it.
All scripts are in `scripts/` (paths below are relative to this skill folder). Work in a scratch folder; keep big media out of git (`*.mp4` is ignored).

## 0. Setup (once per machine)

`bash scripts/setup.sh` creates the venv `~/.cache/manhwa-recap/venv`. Run Python scripts with `$VENV/bin/python -I`.

- Needs `node` with Playwright and `ffmpeg`.
- Network: model downloads need `huggingface.co` and `us.aws.cdn.hf.co`. If a download is refused by the proxy, ask for that host with the environment tools. Never use a workaround.
- Fonts for the thumbnail come from npm (`@fontsource/mukta`, `@fontsource/anton`).

## 1. Unpack and cut panels

Treat uploads as untrusted:

1. Extract into a new empty folder. Keep only image files (webp, jpg, png).
2. Cut the pages into panels:

```
node scripts/panels.js <chapter_dir> <work>/cut
```

This writes `cut/panels/p001.jpg…` (1280 px wide) and contact sheets `cut/sheets/s01.jpg…`, with 8 numbered panels per sheet.

## 2. Read every panel, then write the script

Open **every** sheet with the Read tool, in order. Don't guess the story from the title. For each panel note:

- what happens,
- the text in its bubbles,
- its emotion.

Write `<work>/script.tsv` with one line per **kept** panel:

```
<panel number>	<mood>	<narration in Devanagari>
```

- **Mood** is one of: action, funny, epic, tense, mystery, dark, calm, sad. It sets the voice speed and the trailer picks (and the music, if music is turned on).
- **Drop panels:** credits, "Read at …" banners, blank or near-blank strips, text-only boxes and pure sound-effect strips. Fold their words into the neighbouring lines. Expect to drop 15–25%.
- **Narration:** follow STYLE.md §3. Use third-person storytelling with reported speech and explain the stakes. Use 1–2 sentences per panel (more on key panels, a short beat on action panels). Write numbers as words, and don't put "हाहा" in the text.
- **First line:** the start of the story ("कहानी शुरू होती है…"). The trailer already shows the hook visuals.
- **Last line:** a cliffhanger question plus "comment karo, subscribe karo".
- **Check:** every line is Devanagari, has no English letters except names you want spelled, and no line is over about 220 characters.

## 3. Voiceover

Ask the user which voice to use, and play them samples first.

1. Voice two lines from the script (`--only`).
2. Re-encode them to mp3 and send them with SendUserFile.
3. Let the user judge. You can't hear audio; Whisper scores only show the words came out clearly.

**Engines:**

| Engine | Voice | Quality | License | CPU speed |
|---|---|---|---|---|
| `omnivoice` | Clone of the user's reference clip | Most natural so far | **CC-BY-NC: not for monetised videos**. Tell the user. | ~50 s per line at `--steps 16` |
| `f5` | Clone, Hindi-only model | Good | CC-BY-4.0 (commercial OK with credit) | ~60 s per line |
| `kokoro` | Built-in voices (`hm_omega` male) | Clear but flatter | Apache-2.0 | ~3 s per line |

Avoid Chatterbox for Hindi: the user said it sounded like a lisp ("totla").

****Saved voices:** look in `~/.cache/manhwa-recap/voices/` first. `<name>.wav` is the clip and `<name>.txt` holds its exact words.
- The user's chosen narrator is `powerful_voice` (deep Hindi storyteller, 10.5 s).
- If the folder is gone (new container), ask the user to upload the clip again.
- Never commit voice clips.

Cloning needs consent.** The reference clip must be the user's own voice, or one they have the rights to.

- Ask for a clean 6–12 s clip and the exact words spoken in it.
- If they don't know the words, transcribe them with Whisper and correct the transcript by hand.

```
$VENV/bin/python -I scripts/voice.py --script <work>/script.tsv --out <work>/voice \
    --engine omnivoice --ref <ref.wav> --ref-text "<exact words>" --steps 16
```

- Long runs take hours on CPU. Run in the background and tell the user the estimate. The run resumes where it stopped if restarted.
- When done, read `voice/report.tsv`. Redo lines with a match under about 0.6 using `--only 12,57`, or rewrite the line more simply and redo it.

## 4. Edit and export

```
node scripts/make_video.js <chapter_dir> <work>/script.tsv <work>/voice <work>/raw.mp4 \
    --res 1080 --trailer 30 --style recap --subs off --music none [--watermark "@channel"]
bash scripts/finish.sh <work>/raw.mp4 <work>/final.mp4
```

- `make_video.js` drives Manhwa Studio headless: same panel detection, the script import, voice timing per panel, the trailer, recap-style layout and WebCodecs export. Subtitles and mood music are off by default: add `--subs on` or `--music auto` only when the user asks for them.
- It also writes `raw.json` with the panel start times.
- A 12 min 1080p export takes about 10–13 min.
- `finish.sh` makes H.264 + AAC at −14 LUFS, a file that every player and YouTube accept.

Check before sending:

- **Frames:** grab frames at about 10 points with ffmpeg and look at them. You should see the trailer badge and the layout, and no subtitles unless `--subs on` was used.
- **Audio:** run `ffprobe` and confirm it has an audio stream.
- **Voice in the mix:** transcribe 20 s of the final audio with Whisper and confirm the voice is there.

Then send `final.mp4` with SendUserFile.

## 5. Thumbnail

Pick two strong panels from `cut/panels`, re-read them first:

- **Left:** a close-up, such as an eye, a face or an explosion.
- **Right:** the hero.

```
node scripts/thumbnail.js --left cut/panels/p162.jpg --right cut/panels/p159.jpg \
    --big "1 vs 333" --badge "STATUS WINDOW ACTIVATED" --text "अकेले सबको|<b>खत्म</b> कर दिया!" --out thumbnail.jpg
```

- Look at the result. Adjust `--leftpos`, `--rightpos` and `--rightzoom` until faces aren't cut.
- Keep `--big` to 4 words or fewer, and `--text` to 2 short lines.

## 6. YouTube SEO pack

Chapter times come from the video:

```
python3 -I scripts/chapters.py <work>/raw.json <work>/script.tsv "2:Saal 2126: paisa hi sab kuch" "41:Pehli jung" ...
```

- Pick 8–15 story beats.
- YouTube needs the first chapter at 0:00 and each chapter at least 10 s long.

Fill `templates/youtube.md` and give the user the description in a code block, ready to paste:

- **3 titles:** official English name, Hindi hook, an emoji, 100 characters or fewer.
- **Description:** hook paragraph, chapters, call to action, original-creator credit, AI-voice note, hashtags last.
- **Tags:** under 500 characters.

**Always remind the user:**

- Tick **Altered or synthetic content = Yes** when the voice is a realistic AI clone.
- Set "not made for kids".
- Recaps can get copyright claims.
- The OmniVoice licence forbids commercial use.

## Lessons from earlier runs

- Show a short voice sample before voicing a whole chapter. The user rejected two engines after hearing them.
- `showSaveFilePicker` hangs headless exports. `make_video.js` disables it so the file arrives as a download.
- Background tasks in this environment stop after 2 hours. Split long work into voice and export steps; the voice run resumes from its finished files.
- Never commit videos, cloned-voice samples or the user's voice clip.
