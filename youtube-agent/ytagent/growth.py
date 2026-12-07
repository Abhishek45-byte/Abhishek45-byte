"""The "grow my channel" part: read how each upload did and steer the next ones.

- Genres whose videos got more views per day get picked more often (discover.rank).
- The report (state/report.md) shows the best and worst videos and what to do next.
"""
from datetime import datetime, timezone
from statistics import median

from .state import now_iso


def _per_day(v):
    st = v.get("stats") or {}
    if not st.get("published") or st.get("privacy") != "public":
        return None
    pub = datetime.fromisoformat(st["published"].replace("Z", "+00:00"))
    days = max((datetime.now(timezone.utc) - pub).total_seconds() / 86400, 1)
    return st["views"] / days


def refresh(history, yt, log=print):
    ids = [x for v in history["videos"] for x in (v.get("video_id"), v.get("short_id")) if x]
    if not ids:
        return
    from .youtube import stats
    s = stats(yt, ids)
    for v in history["videos"]:
        if v.get("video_id") in s:
            v["stats"] = s[v["video_id"]] | {"fetched_at": now_iso()}
        if v.get("short_id") in s:
            v["short_stats"] = s[v["short_id"]]
    log(f"  stats updated for {len(s)} videos")


def genre_weights(history):
    rated = [(v, _per_day(v)) for v in history["videos"]]
    rated = [(v, r) for v, r in rated if r is not None]
    if len(rated) < 3:
        return {}  # not enough data yet: no preference
    mid = median(r for _, r in rated) or 1
    by_genre = {}
    for v, r in rated:
        for g in v.get("genres", []):
            by_genre.setdefault(g, []).append(r / mid)
    return {g: max(0.5, min(2.0, sum(x) / len(x))) for g, x in by_genre.items()}


def report(history, channel=None):
    lines = ["# Channel report", f"_updated {now_iso()}_", ""]
    if channel:
        lines += [f"**{channel['name']}**: {channel['subscribers']:,} subscribers, {channel['views']:,} views, "
                  f"{channel['videos']} videos", ""]
    rated = sorted(((v, _per_day(v)) for v in history["videos"]), key=lambda x: -(x[1] or -1))
    lines += ["| Video | Views | Likes | Comments | Views/day |", "|---|---|---|---|---|"]
    for v, r in rated:
        st = v.get("stats") or {}
        lines.append(f"| [{v['title']}](https://youtu.be/{v.get('video_id')}) | {st.get('views', '-')} | "
                     f"{st.get('likes', '-')} | {st.get('comments', '-')} | {round(r, 1) if r is not None else '-'} |")
    w = genre_weights(history)
    if w:
        best = sorted(w.items(), key=lambda x: -x[1])
        lines += ["", "**Genres the agent now prefers:** " + ", ".join(f"{g} x{x:.2f}" for g, x in best[:5]),
                  "**Genres it picks less:** " + ", ".join(f"{g} x{x:.2f}" for g, x in best[-3:])]
    else:
        lines += ["", "Need at least 3 public videos before the agent starts preferring genres."]
    lines += ["", "## What helps growth (do these by hand)",
              "- Reply to every comment in the first hour after a video goes public.",
              "- Pin the agent's first comment in YouTube Studio (the API cannot pin).",
              "- Check YouTube Studio > Analytics > 'Audience retention'. If people leave in the first 30 s, "
              "make the hook stronger (edit the STYLE rules in ytagent/scriptwriter.py).",
              "- Post the Short the same day: Shorts bring new viewers to the long video."]
    return "\n".join(lines) + "\n"
