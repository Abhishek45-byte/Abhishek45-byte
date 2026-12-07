"""Settings: config.json next to agent.py, with defaults for everything.

Secrets never go in config.json. They come from environment variables:
  LLM_API_KEY        key for the script-writing AI (OpenRouter by default)
  LLM_BASE_URL       optional, any OpenAI-compatible endpoint
  LLM_MODEL          optional, overrides config "llm_model"
  YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN   YouTube upload (or token.json from `agent.py auth`)
"""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE_DIR = ROOT / "state"
OUTPUT_DIR = ROOT / "output"

DEFAULTS = {
    # Who you are on YouTube (used in the script and the description)
    "channel_name": "Manga Colors",
    "language": "english",            # english | hinglish | hindi
    "voice": "",                      # empty = best default voice for the language
    "voice_rate": "+4%",

    # What to cover
    "format": "review",               # review = one manga per video, top = a top-N countdown
    "top_n": 5,
    "required_tags": ["Full Color"],  # AniList tag for fully coloured manga, manhwa and webtoons
    "min_anilist_score": 81,          # AniList scores are out of 100; 81+ means above 8/10
    "min_mal_score": 8.0,             # checked on MyAnimeList too when the title is there
    "min_popularity": 3000,           # skip titles too obscure for anyone to search for
    "countries": [],                  # e.g. ["KR"] for manhwa only; empty = any

    # The video
    "target_minutes": 6,
    "make_short": True,               # also make a 9:16 YouTube Short for the same manga
    "music_dir": "music",             # drop royalty-free .mp3 files here; empty folder = no music
    "music_volume": 0.07,

    # Upload
    "privacy": "private",             # private | unlisted | public | schedule
    "publish_hour": 18,               # used by "schedule": goes public at the next one of this hour
    "timezone": "Asia/Kolkata",
    "category_id": "24",              # 24 = Entertainment
    "playlist_title": "Full Color Manga Reviews",
    "contains_synthetic_media": False,
    "post_comment": True,

    # Script AI (OpenAI-compatible)
    "llm_base_url": "https://openrouter.ai/api/v1",
    "llm_model": "anthropic/claude-sonnet-5.5",
}

DEFAULT_VOICES = {
    "english": "en-US-AndrewMultilingualNeural",
    "hinglish": "en-IN-PrabhatNeural",
    "hindi": "hi-IN-MadhurNeural",
}


def load_config(path=None):
    cfg = dict(DEFAULTS)
    p = Path(path) if path else ROOT / "config.json"
    if p.exists():
        cfg.update(json.loads(p.read_text(encoding="utf-8")))
    cfg["llm_base_url"] = os.environ.get("LLM_BASE_URL") or cfg["llm_base_url"]
    cfg["llm_model"] = os.environ.get("LLM_MODEL") or cfg["llm_model"]
    if not cfg["voice"]:
        cfg["voice"] = DEFAULT_VOICES.get(cfg["language"], DEFAULT_VOICES["english"])
    return cfg
