"""Step 1: find the best full-colour manga / manhwa / webtoons rated above 8/10.

Source: AniList (free GraphQL API, no key). Scores are double-checked on
MyAnimeList through Jikan when the title is listed there.
Titles already covered are skipped, and genres that did well on the channel
are preferred (see growth.py).
"""
import math
import random
import re
import time

import requests

ANILIST = "https://graphql.anilist.co"
JIKAN = "https://api.jikan.moe/v4/manga/{}"
UA = {"User-Agent": "manga-review-agent/1.0", "Content-Type": "application/json"}

QUERY = """
query ($page: Int, $minScore: Int, $tags: [String], $sort: [MediaSort], $minPop: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    media(type: MANGA, isAdult: false, averageScore_greater: $minScore,
          tag_in: $tags, sort: $sort, popularity_greater: $minPop) {
      id idMal siteUrl countryOfOrigin status chapters volumes
      title { romaji english native }
      description(asHtml: false)
      averageScore popularity favourites trending
      genres
      tags { name rank isMediaSpoiler isGeneralSpoiler }
      startDate { year }
      coverImage { extraLarge color }
      bannerImage
      staff(perPage: 4) { edges { role node { name { full } } } }
      characters(perPage: 6, sort: [ROLE, RELEVANCE]) {
        edges { role node { name { full } image { large } description(asHtml: false) } }
      }
      recommendations(perPage: 3, sort: RATING_DESC) {
        nodes { mediaRecommendation { title { english romaji } } }
      }
    }
  }
}
"""


def _gql(variables, tries=4):
    for i in range(tries):
        r = requests.post(ANILIST, json={"query": QUERY, "variables": variables}, headers=UA, timeout=30)
        if r.status_code == 429:  # rate limit: AniList says how long to wait
            time.sleep(int(r.headers.get("Retry-After", 60)) + 1)
            continue
        r.raise_for_status()
        return r.json()["data"]["Page"]
    raise RuntimeError("AniList kept rate-limiting; try again later")


def clean_text(s, limit=None):
    if not s:
        return ""
    s = re.sub(r"~!.*?!~", "", s, flags=re.S)            # AniList spoiler blocks
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\(Source:[^)]*\)", "", s, flags=re.I)
    s = re.sub(r"__|\*\*|\[|\]\([^)]*\)", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    if limit and len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0] + "..."
    return s


def display_title(m):
    t = m["title"]
    return t.get("english") or t.get("romaji") or t.get("native")


KIND = {"KR": "manhwa", "CN": "manhua", "TW": "manhua", "JP": "manga"}


def simplify(m):
    """Keep only the facts the script writer needs, spoiler-free."""
    staff = []
    for e in m["staff"]["edges"]:
        role = e["role"] or ""
        if any(k in role.lower() for k in ("story", "art", "original")):
            staff.append(f'{e["node"]["name"]["full"]} ({role})')
    chars = []
    for e in m["characters"]["edges"]:
        n = e["node"]
        chars.append({
            "name": n["name"]["full"],
            "role": e["role"],
            "about": clean_text(n.get("description"), 300),
            "image": (n.get("image") or {}).get("large"),
        })
    recs = []
    for n in m["recommendations"]["nodes"]:
        mr = n.get("mediaRecommendation")
        if mr:
            recs.append(mr["title"].get("english") or mr["title"].get("romaji"))
    return {
        "anilist_id": m["id"],
        "mal_id": m.get("idMal"),
        "url": m["siteUrl"],
        "title": display_title(m),
        "title_romaji": m["title"].get("romaji"),
        "kind": KIND.get(m.get("countryOfOrigin"), "manga"),
        "country": m.get("countryOfOrigin"),
        "status": (m.get("status") or "").replace("_", " ").lower(),
        "chapters": m.get("chapters"),
        "year": (m.get("startDate") or {}).get("year"),
        "score": round(m["averageScore"] / 10, 1),
        "popularity": m.get("popularity") or 0,
        "favourites": m.get("favourites") or 0,
        "trending": m.get("trending") or 0,
        "genres": m.get("genres") or [],
        "themes": [t["name"] for t in m.get("tags") or []
                   if not t["isMediaSpoiler"] and not t["isGeneralSpoiler"] and (t["rank"] or 0) >= 60][:10],
        "synopsis": clean_text(m.get("description"), 1500),
        "creators": staff,
        "characters": chars,
        "recommendations": recs,
        "cover": m["coverImage"]["extraLarge"],
        "cover_color": m["coverImage"].get("color"),
        "banner": m.get("bannerImage"),
    }


def mal_score(mal_id):
    if not mal_id:
        return None
    try:
        time.sleep(0.4)  # Jikan allows ~3 requests a second
        r = requests.get(JIKAN.format(mal_id), headers=UA, timeout=20)
        if r.ok:
            return (r.json().get("data") or {}).get("score")
    except requests.RequestException:
        pass
    return None


def fetch_candidates(cfg, pages=3):
    seen, out = set(), []
    for sort in (["TRENDING_DESC"], ["POPULARITY_DESC"], ["SCORE_DESC"]):
        for page in range(1, pages + 1):
            data = _gql({"page": page, "minScore": cfg["min_anilist_score"] - 1,
                         "tags": cfg["required_tags"] or None, "sort": sort,
                         "minPop": cfg["min_popularity"]})
            for m in data["media"]:
                if m["id"] in seen:
                    continue
                if cfg["countries"] and m.get("countryOfOrigin") not in cfg["countries"]:
                    continue
                seen.add(m["id"])
                out.append(simplify(m))
            if not data["pageInfo"]["hasNextPage"]:
                break
    return out


def rank(cands, genre_weights, covered):
    """Higher score, more readers, trending, and genres that worked on the channel."""
    scored = []
    for c in cands:
        if c["anilist_id"] in covered:
            continue
        gw = [genre_weights.get(g, 1.0) for g in c["genres"]] or [1.0]
        s = (c["score"] / 10) ** 2 * math.log10(c["popularity"] + 10) * (sum(gw) / len(gw))
        s *= 1 + min(c["trending"], 200) / 400
        scored.append((s, c))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [c for _, c in scored]


def pick(cfg, genre_weights, covered, count=1, explore=0.25, log=print):
    ranked = rank(fetch_candidates(cfg), genre_weights, covered)
    log(f"  {len(ranked)} new titles above {cfg['min_anilist_score'] / 10}/10 with tags {cfg['required_tags']}")
    chosen = []
    pool = ranked[: max(count * 4, 12)]
    while pool and len(chosen) < count:
        # Mostly take the best one, sometimes try something new (so the channel keeps learning).
        c = random.choice(pool[:8]) if random.random() < explore else pool[0]
        pool.remove(c)
        ms = mal_score(c["mal_id"])
        if ms is not None and ms < cfg["min_mal_score"]:
            log(f"  skip {c['title']}: MyAnimeList score {ms}")
            continue
        c["mal_score"] = ms
        chosen.append(c)
    if count > 1:  # countdown order: best last
        chosen.sort(key=lambda c: (c["score"], c.get("mal_score") or 0))
    return chosen
