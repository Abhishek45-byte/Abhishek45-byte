"""What the agent has already made and how each video did (state/history.json)."""
import json
from datetime import datetime, timezone

from .config import STATE_DIR

HISTORY = STATE_DIR / "history.json"


def load_history():
    if HISTORY.exists():
        return json.loads(HISTORY.read_text(encoding="utf-8"))
    return {"videos": []}


def save_history(h):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY.write_text(json.dumps(h, indent=2, ensure_ascii=False), encoding="utf-8")


def covered_ids(h):
    ids = set()
    for v in h["videos"]:
        ids.update(v.get("anilist_ids", []))
    return ids


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()
