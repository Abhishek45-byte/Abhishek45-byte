# The "15 repos to turn Claude into a video editor" — what each one is

Source: a VDM Social infographic. Checked on 2026-12-08 by cloning each one. Star counts are from the post, not verified.
The useful ideas from them are built into this skill (`SKILL.md`, `scripts/vid.py`, `scripts/transcribe.py`).

| # | Repo | What it is | Status | Used here |
|---|---|---|---|---|
| 01 | yt-dlp/yt-dlp | Downloader for YouTube + ~1800 sites | real, essential | yes: download commands |
| 02 | openai/whisper | Speech recognition, 99 languages | real, essential | yes, via **faster-whisper** (same models, ~4x faster on CPU) |
| 03 | kajisho5/ffmpeg-skill | Big Claude skill: 41 Python scripts over FFmpeg (MIT) | real, cloned | its workflow, request table and gotchas inspired `vid.py` + SKILL.md |
| 04 | ychol-kr/claude-ffmpeg-skill | FFmpeg skill | **could not clone** (private or gone) | — |
| 05 | kurbaltaev/ghost-editor | Video editor agent | **could not clone** | — |
| 06 | agncidaniel/claude-shorts | Long video → shorts | **could not clone** | its idea is the "viral shorts" recipe in SKILL.md |
| 07 | cloudai-x/threejs-skills | Three.js 3D skills | not checked | for 3D scenes |
| 08 | impertio-studio/threejs-claude-skill-package | Three.js skills | not checked | — |
| 09 | iart-ai/motion-skills | Index of 19 motion-graphics skill packs (TikTok, explainers, data, maps, lower thirds, b-roll, Manim, Remotion) | real, cloned (README/index + verify scripts) | its "render a frame → look → fix" loop = `vid.py look` |
| 10 | Barty-Bart/motion-graphics | Skills: sound effects pass (SFX library), object separation | real, cloned | idea: add pops/whooshes on visible actions |
| 11 | mattypark/Motion-graphics-skill | Motion graphics skill | not checked | — |
| 12 | LPengYang/MotionClone | Research code: copy camera/object motion from a video into an AI-generated video (needs a GPU) | research | not a Claude skill |
| 13 | Bujiazi/MotionClone | Same paper, official code | research | not a Claude skill |
| 14 | heygen-com/hyperframes | HTML + GSAP → deterministic MP4 renderer with Claude skills (by HeyGen) | real, cloned | its render contract is summarised in SKILL.md |
| 15 | zhuyansen/awesome-claude-video-skills | Curated list of ~100 video skills | real, cloned | a place to find more |

## Installing the big ones as well (optional, on your own computer)

Claude Code can install skill repos as plugins. Read a skill's `SKILL.md` before installing it: a skill can tell Claude to run commands.

```bash
# FFmpeg skill with 41 scripts (more features than vid.py: stabilise, colour, multicam sync, HDR)
/plugin marketplace add kajisho5/ffmpeg-skill

# HyperFrames: motion graphics from HTML (needs Node 22+)
npx hyperframes init my-video        # or: /plugin marketplace add heygen-com/hyperframes

# iArt motion packs, one per audience
npx skills add iart-ai/tiktok-video-skills
```

Note: HyperFrames asks to send a usage note to HeyGen at first run; you can say no. iArt's README
promotes a paid service; the skill packs themselves are MIT.
