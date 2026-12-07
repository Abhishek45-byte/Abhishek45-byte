#!/usr/bin/env python3
"""YouTube manga agent: find -> script -> voice -> video -> upload -> learn.

  python agent.py auth                    log in to YouTube once (saves token.json)
  python agent.py discover                list the manga it would pick next
  python agent.py run                     make a video (files in output/), no upload
  python agent.py run --upload            make it and upload it to your channel
  python agent.py run --pages ~/Downloads/solo-leveling-ch1   use chapter pages you downloaded
  python agent.py stats                   update view counts and write state/report.md
  python agent.py demo                    offline test with made-up data (no keys, no internet)
"""
import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

from ytagent import discover, growth, scriptwriter, video
from ytagent.config import DEFAULT_VOICES, OUTPUT_DIR, STATE_DIR, load_config
from ytagent.state import covered_ids, load_history, now_iso, save_history


def log(msg):
    print(msg, flush=True)


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:50]


def stamp(t):
    m, s = divmod(int(t), 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


TEXT = {
    "english": {
        "short": "{title}: {score}/10, full colour {kind}. Full review on the channel.",
        "chapters": "Chapters", "rating": "Rating", "genres": "Genres", "by": "By", "status": "Status",
        "chapters_n": "{n} chapters", "more": "More info",
        "cta": "New full colour manga, manhwa and webtoon reviews every week on {channel}. "
               "Subscribe so you don't miss the next one, and tell me in the comments what I should cover next.",
        "credit": "Artwork belongs to its creators and publishers, shown here for review and commentary. "
                  "Please support the official release.",
        "full": "Full video",
    },
    "hindi": {
        "short": "{title}: {score}/10, फुल कलर {kind}। पूरा रिव्यू चैनल पर।",
        "chapters": "Chapters", "rating": "रेटिंग", "genres": "जॉनर", "by": "लेखक / आर्टिस्ट", "status": "स्टेटस",
        "chapters_n": "{n} चैप्टर", "more": "ज़्यादा जानकारी",
        "cta": "{channel} पर हर हफ़्ते नए फुल कलर मंगा, मैनहवा और वेबटून के रिव्यू, हिंदी में। "
               "चैनल को सब्सक्राइब करो और कमेंट में बताओ अगला वीडियो किस पर बनाऊँ।",
        "credit": "आर्टवर्क उसके क्रिएटर्स और पब्लिशर्स का है, यहाँ सिर्फ़ रिव्यू और कमेंट्री के लिए दिखाया गया है। "
                  "ऑफ़िशियल रिलीज़ पढ़कर सपोर्ट करें।",
        "full": "पूरा वीडियो",
    },
}


def description(script, mangas, chapters, cfg, short=False):
    tx = TEXT["hindi"] if cfg["language"] in ("hindi", "hinglish") else TEXT["english"]
    tags = ["#" + re.sub(r"\W", "", h) for h in script.get("hashtags", [])][:3]
    parts = []
    if short:
        m = mangas[-1]
        parts += [tx["short"].format(title=m["title"], score=m["score"], kind=m["kind"]),
                  " ".join(tags + ["#Shorts"])]
        return "\n\n".join(parts)
    parts.append(script["description_intro"].strip())
    gaps = [b[0] - a[0] for a, b in zip(chapters, chapters[1:])]
    if len(chapters) >= 3 and min(gaps) >= 10:  # YouTube's rules for clickable chapters
        parts.append(tx["chapters"] + "\n" + "\n".join(f"{stamp(t)} {h}" for t, h in chapters))
    info = []
    for m in mangas:
        bits = [f"{m['title']} ({m['kind']}, {m['year'] or '?'})", f"{tx['rating']}: {m['score']}/10 AniList"
                + (f", {m['mal_score']}/10 MyAnimeList" if m.get("mal_score") else "")]
        if m["genres"]:
            bits.append(f"{tx['genres']}: " + ", ".join(m["genres"]))
        if m["creators"]:
            bits.append(f"{tx['by']}: " + ", ".join(m["creators"]))
        bits.append(f"{tx['status']}: {m['status']}"
                    + (", " + tx["chapters_n"].format(n=m["chapters"]) if m.get("chapters") else ""))
        bits.append(f"{tx['more']}: {m['url']}")
        info.append("\n".join(bits))
    parts.append("\n\n".join(info))
    parts.append(tx["cta"].format(channel=cfg["channel_name"]))
    parts.append(tx["credit"])
    parts.append(" ".join(tags))
    return "\n\n".join(parts)


def make(cfg, args, mangas, out):
    out.mkdir(parents=True, exist_ok=True)
    (out / "manga.json").write_text(json.dumps(mangas, indent=2, ensure_ascii=False))
    log("Images")
    if args.demo:
        visuals = demo_visuals(mangas, out / "img")
    else:
        visuals = video.download_visuals(mangas, out / "img", log, cfg["language"])
    log(f"Script ({cfg['llm_model']}, {cfg['language']})")
    script = scriptwriter.write(cfg, mangas, list(visuals), log)
    if args.pages:
        from ytagent.pages import add_page_visuals, slice_pages
        pieces = slice_pages(args.pages, out / "pages")
        log(f"  {len(pieces)} page pieces from {args.pages}")
        add_page_visuals(visuals, pieces, script["segments"])
    (out / "script.json").write_text(json.dumps(script, indent=2, ensure_ascii=False))
    (out / "script.txt").write_text("\n\n".join(f"[{s['heading']}]\n{s['text']}" for s in script["segments"]))
    log(f"Video ({len(script['segments'])} segments, voice {cfg['voice'] if args.voice != 'silent' else 'silent'})")
    vid_path, chapters = video.build_long(script, visuals, cfg, out / "work", args.voice, log)
    final = out / "video.mp4"
    vid_path.replace(final)
    thumb = video.thumbnail(script, mangas, visuals, out / "thumbnail.jpg")
    short = None
    if cfg["make_short"] and not args.no_short:
        log("Short (9:16)")
        s = video.build_short(script, mangas, visuals, cfg, out / "work_short", args.voice, log)
        if s:
            short = out / "short.mp4"
            s.replace(short)
    desc = description(script, mangas, chapters, cfg)
    (out / "description.txt").write_text(desc)
    meta = {"title": script["video_title"], "description": desc, "tags": script.get("tags", []),
            "short_title": script.get("short_title"), "short_description": description(script, mangas, [], cfg, True),
            "comment": script.get("comment"), "chapters": chapters}
    (out / "youtube.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False))
    log(f"Done: {final} ({stamp(video.duration(final))}), {thumb}" + (f", {short}" if short else ""))
    return final, thumb, short, meta


def cmd_run(cfg, args):
    history = load_history()
    if args.demo:
        mangas = demo_mangas(cfg)
    else:
        log("Finding manga")
        weights = growth.genre_weights(history)
        if weights:
            log("  channel prefers: " + ", ".join(f"{g} x{w:.2f}" for g, w in sorted(weights.items(), key=lambda x: -x[1])[:4]))
        n = cfg["top_n"] if cfg["format"] == "top" else 1
        mangas = discover.pick(cfg, weights, covered_ids(history), n, log=log)
        if not mangas:
            sys.exit("No new manga matched the filters; lower min_anilist_score or change required_tags")
    log("Picked: " + ", ".join(f"{m['title']} ({m['score']}/10)" for m in mangas))
    out = OUTPUT_DIR / f"{date.today()}-{slug(mangas[-1]['title'])}"
    final, thumb, short, meta = make(cfg, args, mangas, out)

    entry = {"made_at": now_iso(), "anilist_ids": [m["anilist_id"] for m in mangas], "title": meta["title"],
             "format": cfg["format"], "genres": sorted({g for m in mangas for g in m["genres"]}), "folder": str(out)}
    if args.upload and not args.demo:
        from ytagent import youtube
        privacy = args.privacy or cfg["privacy"]
        log(f"Uploading ({privacy})")
        yt = youtube.client()
        vid, when = youtube.upload(yt, final, meta["title"], meta["description"], meta["tags"], cfg, privacy, thumb, log)
        entry.update(video_id=vid, privacy=privacy, publish_at=when)
        youtube.add_to_playlist(yt, vid, cfg["playlist_title"], log)
        if cfg["post_comment"] and meta.get("comment") and privacy != "private":
            youtube.comment(yt, vid, meta["comment"], log)
        if short:
            sid, _ = youtube.upload(yt, short, (meta["short_title"] or meta["title"])[:90] + " #Shorts",
                                    meta["short_description"] + f"\n\n{TEXT['hindi' if cfg['language'] != 'english' else 'english']['full']}: https://youtu.be/{vid}",
                                    meta["tags"][:10], cfg, privacy, None, log)
            entry["short_id"] = sid
    if not args.demo:
        history["videos"].append(entry)
        save_history(history)


def cmd_stats(cfg, args):
    from ytagent import youtube
    history = load_history()
    yt = youtube.client()
    growth.refresh(history, yt, log)
    save_history(history)
    rep = growth.report(history, youtube.channel_stats(yt))
    (STATE_DIR / "report.md").write_text(rep)
    print(rep)


def cmd_discover(cfg, args):
    history = load_history()
    ranked = discover.rank(discover.fetch_candidates(cfg), growth.genre_weights(history), covered_ids(history))
    for m in ranked[:args.limit]:
        print(f"{m['score']:>4}  {m['popularity']:>7,}  {m['kind']:<7} {m['title']}  [{', '.join(m['genres'][:3])}]")


# ---------- offline demo ----------

def demo_mangas(cfg):
    m = {"anilist_id": 0, "mal_id": None, "mal_score": 8.7, "url": "https://anilist.co", "title": "Crimson Skyline",
         "title_romaji": "Crimson Skyline", "kind": "manhwa", "country": "KR", "status": "finished", "chapters": 120,
         "year": 2021, "score": 8.6, "popularity": 50000, "favourites": 3000, "trending": 10,
         "genres": ["Action", "Fantasy", "Drama"], "themes": ["Swordplay", "Revenge"],
         "synopsis": "A disgraced knight wakes up ten years in the past, the night before his kingdom fell. "
                     "This time he knows who betrayed it, but nobody believes a stable boy.",
         "creators": ["Demo Writer (Story)", "Demo Artist (Art)"],
         "characters": [{"name": "Ian Vale", "role": "MAIN", "about": "The knight who came back.", "image": None},
                        {"name": "Princess Sera", "role": "MAIN", "about": "Sharper than anyone at court.", "image": None}],
         "recommendations": [], "cover": None, "banner": None}
    return [m]


def demo_visuals(mangas, img_dir):
    from PIL import Image, ImageDraw
    img_dir.mkdir(parents=True, exist_ok=True)
    vis = {}
    specs = [("0:cover", (460, 690), "cover"), ("0:banner", (1900, 400), "banner"),
             ("0:char0", (230, 345), "char"), ("0:char1", (230, 345), "char")]
    for k, (vid, size, kind) in enumerate(specs):
        im = Image.new("RGB", size)
        d = ImageDraw.Draw(im)
        for y in range(size[1]):
            d.line([(0, y), (size[0], y)], fill=(200 - k * 40, 40 + y * 150 // size[1], 120 + k * 30))
        d.ellipse([size[0] * 0.2, size[1] * 0.2, size[0] * 0.8, size[1] * 0.6], fill=(255, 200, 60))
        p = img_dir / f"{vid.replace(':', '_')}.jpg"
        im.save(p)
        label = mangas[0]["characters"][int(vid[-1])]["name"] if kind == "char" else mangas[0]["title"]
        vis[vid] = {"path": p, "kind": kind, "label": label, "sub": "Main character" if kind == "char" else None}
    return vis


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["run", "discover", "stats", "auth", "demo"])
    ap.add_argument("--config", help="path to config.json")
    ap.add_argument("--upload", action="store_true", help="upload to YouTube after making the video")
    ap.add_argument("--privacy", choices=["private", "unlisted", "public", "schedule"])
    ap.add_argument("--format", choices=["review", "top"])
    ap.add_argument("--language", choices=["english", "hinglish", "hindi"])
    ap.add_argument("--pages", help="folder of chapter images you downloaded (optional)")
    ap.add_argument("--voice", choices=["edge", "gtts", "silent"], help="force one voice engine")
    ap.add_argument("--no-short", action="store_true")
    ap.add_argument("--limit", type=int, default=25)
    args = ap.parse_args()
    cfg = load_config(args.config)
    if args.format:
        cfg["format"] = args.format
    if args.language:
        cfg["language"] = args.language
        cfg["voice"] = DEFAULT_VOICES[args.language]
    args.demo = args.command == "demo"
    if args.command == "auth":
        from ytagent import youtube
        youtube.auth()
    elif args.command in ("run", "demo"):
        cmd_run(cfg, args)
    elif args.command == "stats":
        cmd_stats(cfg, args)
    elif args.command == "discover":
        cmd_discover(cfg, args)


if __name__ == "__main__":
    main()
