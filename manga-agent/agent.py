#!/usr/bin/env python3
"""Manga Agent: finds the best manga / manhwa stories and downloads chapters.

  python agent.py top      --country KR --genre Action --limit 20
  python agent.py pick     --country KR --count 5          # AI picks the best stories
  python agent.py download "Solo Leveling" --chapters 1-3
  python agent.py auto     --country KR --count 3 --chapters 1-2

Rankings come from AniList. Chapters come from the official MangaDex API.
Downloaded pages are named 001.png, 002.png, ... so a chapter folder can be
dropped straight into Manhwa Studio.
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import sys
import time
from pathlib import Path

import requests

UA = {"User-Agent": "manga-agent/1.0 (personal reading tool)"}
ANILIST = "https://graphql.anilist.co"
MANGADEX = "https://api.mangadex.org"
OPENROUTER = "https://openrouter.ai/api/v1/chat/completions"

SESSION = requests.Session()
SESSION.headers.update(UA)

COUNTRIES = {"KR": "manhwa (Korea)", "JP": "manga (Japan)", "CN": "manhua (China)"}
SORTS = {"score": "SCORE_DESC", "popular": "POPULARITY_DESC", "trending": "TRENDING_DESC"}


# --------------------------------------------------------------------- helpers
def get_json(method: str, url: str, retries: int = 4, **kw) -> dict:
    """HTTP with retry on rate limits and server errors."""
    for attempt in range(retries):
        try:
            r = SESSION.request(method, url, timeout=30, **kw)
        except requests.RequestException as e:
            if attempt == retries - 1:
                raise
            print(f"  network error ({e}); retrying...", file=sys.stderr)
            time.sleep(2 ** attempt)
            continue
        if r.status_code == 429 or r.status_code >= 500:
            wait = int(r.headers.get("Retry-After", 2 ** (attempt + 1)))
            print(f"  server said {r.status_code}; waiting {wait}s...", file=sys.stderr)
            time.sleep(wait)
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError(f"gave up on {url}")


def clean_html(text: str | None) -> str:
    text = re.sub(r"<[^>]+>", "", text or "")
    return re.sub(r"\s+", " ", text).strip()


def safe_name(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "", name).strip()[:80] or "untitled"


def parse_range(spec: str) -> list[float]:
    """'1-3,7' -> [1, 2, 3, 7]."""
    out: list[float] = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            out.extend(float(n) for n in range(int(float(a)), int(float(b)) + 1))
        else:
            out.append(float(part))
    return out


# ------------------------------------------------------------- find the best
def top_stories(country: str | None, genre: str | None, sort: str, limit: int,
                min_score: int = 0) -> list[dict]:
    query = """
    query ($page:Int,$per:Int,$sort:[MediaSort],$country:CountryCode,$genre:[String],$min:Int){
      Page(page:$page, perPage:$per){
        media(type:MANGA, sort:$sort, countryOfOrigin:$country, genre_in:$genre,
              isAdult:false, format_not:NOVEL, averageScore_greater:$min){
          id title{romaji english} synonyms averageScore popularity genres
          chapters status countryOfOrigin description(asHtml:false) siteUrl
        }
      }
    }"""
    variables = {"page": 1, "per": min(limit, 50), "sort": [SORTS[sort]],
                 "country": country, "genre": [genre] if genre else None,
                 "min": min_score or None}
    variables = {k: v for k, v in variables.items() if v is not None}
    data = get_json("POST", ANILIST, json={"query": query, "variables": variables})
    if data.get("errors"):
        raise RuntimeError(data["errors"][0].get("message"))
    stories = []
    for m in data["data"]["Page"]["media"]:
        stories.append({
            "title": m["title"]["english"] or m["title"]["romaji"],
            "romaji": m["title"]["romaji"],
            "synonyms": m.get("synonyms") or [],
            "score": m["averageScore"],
            "popularity": m["popularity"],
            "genres": m["genres"],
            "chapters": m["chapters"],
            "status": m["status"],
            "country": m["countryOfOrigin"],
            "summary": clean_html(m["description"])[:400],
            "url": m["siteUrl"],
        })
    return stories


def print_table(stories: list[dict]) -> None:
    print(f"{'#':>2}  {'Score':>5}  {'Fans':>7}  {'Ch':>4}  Title  [genres]")
    for i, s in enumerate(stories, 1):
        ch = s["chapters"] or "?"
        print(f"{i:>2}  {s['score'] or '-':>5}  {s['popularity']:>7}  {ch:>4}  "
              f"{s['title']}  [{', '.join(s['genres'][:3])}]")


def rule_based_pick(stories: list[dict], count: int) -> list[dict]:
    """No AI key: rank by score, popularity and how much story there is."""
    def value(s):
        score = (s["score"] or 0) / 100
        fans = min(s["popularity"] / 300_000, 1)
        length = min((s["chapters"] or 100) / 150, 1)
        return 0.55 * score + 0.30 * fans + 0.15 * length
    picked = sorted(stories, key=value, reverse=True)[:count]
    for s in picked:
        s["why"] = (f"score {s['score']}, {s['popularity']:,} fans, "
                    f"{s['chapters'] or 'ongoing'} chapters of material")
    return picked


def ai_pick(stories: list[dict], count: int, goal: str, model: str) -> list[dict]:
    """Ask an LLM (OpenRouter) to choose the best stories for the goal."""
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        print("(No OPENROUTER_API_KEY set: using the built-in ranking instead of AI.)\n")
        return rule_based_pick(stories, count)
    listing = "\n".join(
        f"{i}. {s['title']} | score {s['score']} | fans {s['popularity']} | "
        f"chapters {s['chapters'] or 'ongoing'} | {', '.join(s['genres'])} | {s['summary'][:250]}"
        for i, s in enumerate(stories))
    prompt = (f"You are a manga expert. Goal: {goal}\n\nCandidates:\n{listing}\n\n"
              f"Pick the {count} best candidates for the goal. Reply with JSON only: "
              '{"picks":[{"index":<number>,"why":"<one short sentence>"}]}')
    try:
        data = get_json("POST", OPENROUTER, retries=2,
                        headers={"Authorization": f"Bearer {key}"},
                        json={"model": model, "temperature": 0.3,
                              "messages": [{"role": "user", "content": prompt}]})
        text = data["choices"][0]["message"]["content"]
        picks = json.loads(re.search(r"\{.*\}", text, re.S).group(0))["picks"]
        chosen = []
        for p in picks[:count]:
            s = dict(stories[int(p["index"])])
            s["why"] = p.get("why", "")
            chosen.append(s)
        if chosen:
            return chosen
    except Exception as e:  # any AI failure falls back to the built-in ranking
        print(f"(AI pick failed: {e}. Using the built-in ranking.)\n")
    return rule_based_pick(stories, count)


# ------------------------------------------------------------------ download
def find_on_mangadex(titles: list[str], lang: str) -> dict | None:
    best, best_ratio = None, 0.0
    for title in titles:
        params = {"title": title, "limit": 10, "order[relevance]": "desc",
                  "availableTranslatedLanguage[]": lang, "hasAvailableChapters": "true",
                  "contentRating[]": ["safe", "suggestive"]}
        for m in get_json("GET", f"{MANGADEX}/manga", params=params)["data"]:
            a = m["attributes"]
            names = list(a["title"].values()) + [v for alt in a["altTitles"] for v in alt.values()]
            for n in names:
                r = difflib.SequenceMatcher(None, title.lower(), n.lower()).ratio()
                if r > best_ratio:
                    best, best_ratio = m, r
        if best_ratio > 0.92:
            break
        time.sleep(0.25)
    return best if best_ratio >= 0.6 else None


def chapter_list(manga_id: str, lang: str) -> dict[float, dict]:
    """One readable chapter per chapter number (prefers the version with most pages)."""
    chapters: dict[float, dict] = {}
    offset = 0
    while True:
        params = {"translatedLanguage[]": lang, "limit": 100, "offset": offset,
                  "order[chapter]": "asc", "includeExternalUrl": 0,
                  "contentRating[]": ["safe", "suggestive"]}
        page = get_json("GET", f"{MANGADEX}/manga/{manga_id}/feed", params=params)
        for c in page["data"]:
            a = c["attributes"]
            if a.get("externalUrl") or a.get("isUnavailable") or not a.get("pages"):
                continue  # official-publisher links can't be downloaded; skip them
            try:
                num = float(a["chapter"])
            except (TypeError, ValueError):
                continue
            if num not in chapters or a["pages"] > chapters[num]["attributes"]["pages"]:
                chapters[num] = c
        offset += 100
        if offset >= page["total"]:
            break
        time.sleep(0.25)
    return chapters


def download_chapter(chapter: dict, folder: Path, data_saver: bool) -> int:
    folder.mkdir(parents=True, exist_ok=True)
    srv = get_json("GET", f"{MANGADEX}/at-home/server/{chapter['id']}")
    quality = "data-saver" if data_saver else "data"
    files = srv["chapter"]["dataSaver" if data_saver else "data"]
    saved = 0
    for i, name in enumerate(files, 1):
        ext = Path(name).suffix or ".jpg"
        dest = folder / f"{i:03d}{ext}"
        if dest.exists() and dest.stat().st_size > 0:
            saved += 1
            continue
        url = f"{srv['baseUrl']}/{quality}/{srv['chapter']['hash']}/{name}"
        for attempt in range(3):
            try:
                r = SESSION.get(url, timeout=60)
                r.raise_for_status()
                dest.write_bytes(r.content)
                saved += 1
                break
            except requests.RequestException:
                time.sleep(2 ** attempt)
        print(f"\r    page {i}/{len(files)}", end="", flush=True)
    print()
    return saved


def download_story(titles: list[str], chapters_spec: str, lang: str, out: Path,
                   data_saver: bool) -> None:
    print(f"🔎 Looking for '{titles[0]}' on MangaDex...")
    manga = find_on_mangadex(titles, lang)
    if not manga:
        print(f"   Not found with '{lang}' chapters. Skipping.\n")
        return
    a = manga["attributes"]
    english = [alt["en"] for alt in a["altTitles"] if "en" in alt]
    name = a["title"].get("en") or (english[0] if english else next(iter(a["title"].values())))
    print(f"   Found: {name}  (https://mangadex.org/title/{manga['id']})")
    available = chapter_list(manga["id"], lang)
    if not available:
        print("   No downloadable chapters (they may only be on the official site).\n")
        return
    spec = chapters_spec.lower().strip()
    if spec == "all":
        wanted = sorted(available)
    elif spec.startswith("first"):
        wanted = sorted(available)[: int(spec[5:] or 1)]
        if wanted[0] > 1:
            print(f"   ⚠️  Warning: MangaDex has no chapter 1 for this story. Its first chapter "
                  f"there is {wanted[0]:g}, so you'll get chapters "
                  f"{', '.join(f'{n:g}' for n in wanted)}, not the start of the story.\n"
                  f"   The early chapters are probably only on an official site (Webtoon, Tapas, ...).")
    else:
        wanted = parse_range(spec)
    missing = [n for n in wanted if n not in available]
    if missing:
        nums = sorted(available)
        print(f"   Not available: chapters {', '.join(f'{n:g}' for n in missing)}. "
              f"MangaDex has {len(nums)} chapters, from {nums[0]:g} to {nums[-1]:g}.")
    for num in [n for n in wanted if n in available]:
        label = f"{int(num):04d}" + (f"{num % 1:.2g}"[1:] if num % 1 else "")
        folder = out / safe_name(name) / f"Chapter {label}"
        print(f"⬇️  Chapter {num:g} -> {folder}")
        n = download_chapter(available[num], folder, data_saver)
        print(f"    saved {n} pages")
        time.sleep(0.5)
    print()


# ----------------------------------------------------------------------- CLI
def main() -> None:
    p = argparse.ArgumentParser(description="Find the best manga/manhwa and download chapters.")
    sub = p.add_subparsers(dest="cmd", required=True)

    def add_filters(sp):
        sp.add_argument("--country", choices=list(COUNTRIES), help="KR=manhwa, JP=manga, CN=manhua")
        sp.add_argument("--genre", help="e.g. Action, Fantasy, Romance, Comedy")
        sp.add_argument("--sort", choices=list(SORTS), default="score")
        sp.add_argument("--limit", type=int, default=30, help="how many to rank (max 50)")
        sp.add_argument("--min-score", type=int, default=0)

    def add_dl(sp):
        sp.add_argument("--chapters", default="1", help="e.g. 1-5,8 or first3 or all")
        sp.add_argument("--lang", default="en")
        sp.add_argument("--out", default="downloads")
        sp.add_argument("--data-saver", action="store_true", help="smaller images")

    def add_ai(sp):
        sp.add_argument("--count", type=int, default=5)
        sp.add_argument("--goal", default="stories that make the most exciting YouTube recap videos: "
                        "strong hook, clear power progression or drama, lots of chapters")
        sp.add_argument("--model", default=os.environ.get("MANGA_AGENT_MODEL", "openrouter/auto"))

    add_filters(sub.add_parser("top", help="list the best stories"))
    sp = sub.add_parser("pick", help="AI chooses the best stories for your goal")
    add_filters(sp); add_ai(sp)
    sp = sub.add_parser("download", help="download chapters of a story by title")
    sp.add_argument("title"); add_dl(sp)
    sp = sub.add_parser("auto", help="pick the best stories, then download them")
    add_filters(sp); add_ai(sp); add_dl(sp)
    args = p.parse_args()

    if args.cmd == "download":
        download_story([args.title], args.chapters, args.lang, Path(args.out), args.data_saver)
        return

    print(f"📚 Ranking {COUNTRIES.get(args.country, 'manga, manhwa and manhua')}"
          f"{' / ' + args.genre if args.genre else ''} by {args.sort}...\n")
    stories = top_stories(args.country, args.genre, args.sort, args.limit, args.min_score)
    if not stories:
        print("Nothing matched those filters.")
        return
    if args.cmd == "top":
        print_table(stories)
        return

    picks = ai_pick(stories, args.count, args.goal, args.model)
    print("🏆 Best picks:")
    for i, s in enumerate(picks, 1):
        print(f" {i}. {s['title']}  (score {s['score']})\n    {s['why']}\n    {s['url']}")
    print()
    if args.cmd == "auto":
        for s in picks:
            download_story([s["title"], s["romaji"], *s["synonyms"][:2]],
                           args.chapters, args.lang, Path(args.out), args.data_saver)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("\nStopped.")
