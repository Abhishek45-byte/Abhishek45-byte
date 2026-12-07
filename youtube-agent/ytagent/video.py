"""Step 2c: build the video with Pillow (frames) and ffmpeg (motion, subtitles, audio).

Long video: 1920x1080, one slow-moving still per script segment (cover, banner or
character card), burned-in subtitles, optional ducked music, loudness normalised
to YouTube's -14 LUFS. Short: 1080x1920, under 60 seconds. Thumbnail: 1280x720.
"""
import random
import re
import subprocess
from io import BytesIO
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

from .voice import duration, speak

FPS = 30
FONT_CANDIDATES = {
    "latin": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf",
        "/usr/share/fonts/opentype/inter/Inter-Bold.otf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/Library/Fonts/Arial Bold.ttf",
    ],
    "devanagari": [
        "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansDevanagari-Bold.ttf",
        "C:/Windows/Fonts/NirmalaB.ttf",
        "/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc",
    ],
}
SUB_FONT = {"hindi": "Noto Sans Devanagari"}


def font(size, text=""):
    script = "devanagari" if re.search(r"[\u0900-\u097F]", text) else "latin"
    for p in FONT_CANDIDATES[script] + FONT_CANDIDATES["latin"]:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size)


def ff(args, cwd):
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", *args], cwd=cwd, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("ffmpeg failed: " + r.stderr[-2000:])


# ---------- images ----------

ROLE = {"hindi": {"MAIN": "मुख्य किरदार", "SUPPORTING": "सहायक किरदार", "BACKGROUND": "किरदार"}}


def download_visuals(mangas, img_dir, log=print, language="english"):
    """Returns {visual_id: {"path", "kind", "label", "sub"}}."""
    img_dir.mkdir(parents=True, exist_ok=True)
    visuals = {}

    def get(url, name):
        p = img_dir / name
        if not p.exists():
            r = requests.get(url, timeout=30, headers={"User-Agent": "manga-review-agent/1.0"})
            r.raise_for_status()
            Image.open(BytesIO(r.content)).convert("RGB").save(p, quality=95)
        return p

    for i, m in enumerate(mangas):
        try:
            visuals[f"{i}:cover"] = {"path": get(m["cover"], f"{i}_cover.jpg"), "kind": "cover", "label": m["title"]}
        except Exception as e:  # noqa: BLE001
            raise RuntimeError(f"cover image for {m['title']} failed: {e}") from e
        if m.get("banner"):
            try:
                visuals[f"{i}:banner"] = {"path": get(m["banner"], f"{i}_banner.jpg"), "kind": "banner", "label": m["title"]}
            except Exception as e:  # noqa: BLE001
                log(f"  banner skipped: {e}")
        for j, c in enumerate(m["characters"]):
            if c.get("image") and "default" not in c["image"]:
                try:
                    visuals[f"{i}:char{j}"] = {"path": get(c["image"], f"{i}_char{j}.jpg"), "kind": "char",
                                               "label": c["name"],
                                               "sub": ROLE.get(language, {}).get(c["role"], c["role"].title() + " character")}
                except Exception as e:  # noqa: BLE001
                    log(f"  character image skipped: {e}")
    return visuals


def cover_fit(img, size):
    return ImageOps.fit(img, size, Image.LANCZOS)


def contain(img, box):
    img = img.copy()
    scale = min(box[0] / img.width, box[1] / img.height)
    return img.resize((max(1, int(img.width * scale)), max(1, int(img.height * scale))), Image.LANCZOS)


def blurred_bg(img, size, dark=0.42):
    bg = cover_fit(img, (size[0] // 4, size[1] // 4)).filter(ImageFilter.GaussianBlur(12))
    bg = ImageEnhance.Brightness(bg.resize(size, Image.BILINEAR)).enhance(dark)
    return ImageEnhance.Color(bg).enhance(1.3)


def paste_card(canvas, img, xy, radius, shadow=40):
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, img.width, img.height], radius, fill=255)
    sh = Image.new("RGBA", (img.width + shadow * 4, img.height + shadow * 4), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([shadow * 2, shadow * 2, shadow * 2 + img.width, shadow * 2 + img.height],
                                         radius, fill=(0, 0, 0, 170))
    sh = sh.filter(ImageFilter.GaussianBlur(shadow))
    canvas.paste(sh, (xy[0] - shadow * 2, xy[1] - shadow * 2 + shadow // 2), sh)
    canvas.paste(img, xy, mask)


def pill(draw, xy, text, size, fill=(255, 214, 10), color=(15, 15, 15)):
    f = font(size, text)
    x0, y0, x1, y1 = draw.textbbox((0, 0), text, font=f)
    pad = size // 2
    draw.rounded_rectangle([xy[0], xy[1], xy[0] + x1 - x0 + pad * 2, xy[1] + y1 - y0 + pad * 1.4], size // 2, fill=fill)
    draw.text((xy[0] + pad - x0, xy[1] + pad * 0.7 - y0), text, font=f, fill=color)


def wrap(draw, text, f, width):
    lines, cur = [], ""
    for w in text.split():
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=f) <= width or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    return lines + ([cur] if cur else [])


def render_still(v, heading, channel, out, size=(3840, 2160)):
    """Landscape still at 2x so the zoom stays smooth."""
    W, H = size
    img = Image.open(v["path"]).convert("RGB")
    canvas = blurred_bg(img, size).convert("RGBA")
    d = ImageDraw.Draw(canvas)
    if v["kind"] == "char":
        card = contain(img, (int(W * 0.34), int(H * 0.66)))
        paste_card(canvas, card, (int(W * 0.1), int(H * 0.08)), 36)
        x = int(W * 0.1) + card.width + int(W * 0.06)
        f = font(170, v["label"])
        y = int(H * 0.22)
        for line in wrap(d, v["label"], f, W - x - int(W * 0.06))[:3]:
            d.text((x, y), line, font=f, fill="white", stroke_width=8, stroke_fill="black")
            y += 200
        if v.get("sub"):
            pill(d, (x, y + 40), v["sub"], 80)
    else:
        card = contain(img, (int(W * 0.9), int(H * 0.72)))
        top = max(int(H * 0.07), int(H * 0.43 - card.height / 2))  # wide banners sit in the middle
        paste_card(canvas, card, ((W - card.width) // 2, top), 40)
    if heading:
        pill(d, (int(W * 0.03), int(H * 0.035)), heading.upper()[:34], 72)
    f = font(60, channel)
    tw = d.textlength(channel, font=f)
    d.text((W - tw - W * 0.03, H * 0.04), channel, font=f, fill=(255, 255, 255, 200), stroke_width=4, stroke_fill="black")
    canvas.convert("RGB").save(out, quality=93)


# ---------- subtitles ----------

def chunks(text, max_chars=40):
    words, out, cur = text.split(), [], []
    for w in words:
        cur.append(w)
        line = " ".join(cur)
        if len(line) >= max_chars or (re.search(r"[.!?,;:]$", w) and len(line) > max_chars * 0.55):
            out.append(line)
            cur = []
    if cur:
        out.append(" ".join(cur))
    return out


def ass_time(t):
    h, rem = divmod(max(t, 0), 3600)
    m, s = divmod(rem, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


def write_ass(text, speech_secs, path, res, fontname, size, margin_v, max_chars):
    parts = chunks(text, max_chars)
    weights = [len(p) + 6 for p in parts]
    total = sum(weights)
    t, events = 0.05, []
    for p, w in zip(parts, weights):
        d = speech_secs * w / total
        safe = p.replace("\\", "/").replace("{", "(").replace("}", ")")
        events.append(f"Dialogue: 0,{ass_time(t)},{ass_time(t + d)},Main,,0,0,0,,{safe}")
        t += d
    path.write_text(f"""[Script Info]
ScriptType: v4.00+
PlayResX: {res[0]}
PlayResY: {res[1]}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,{fontname},{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,{max(3, size // 16)},2,2,60,60,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + "\n".join(events) + "\n", encoding="utf-8")


# ---------- clips ----------

MOTIONS = [
    ("1+0.09*on/{n}", "(iw-iw/zoom)/2", "(ih-ih/zoom)/2"),            # zoom in
    ("1.09-0.09*on/{n}", "(iw-iw/zoom)/2", "(ih-ih/zoom)/2"),         # zoom out
    ("1.07", "(iw-iw/zoom)*on/{n}", "(ih-ih/zoom)/2"),                # pan right
    ("1.07", "(iw-iw/zoom)*(1-on/{n})", "(ih-ih/zoom)/2"),            # pan left
]


def make_clip(stills, audio, ass, dur, out, cwd, out_size, motion_start):
    """stills: list of image names sharing the segment time; each gets its own camera move."""
    k = len(stills)
    each = dur / k
    inputs, chains = [], []
    for j, st in enumerate(stills):
        n = max(1, round(each * FPS))
        z, x, y = (m.format(n=n) for m in MOTIONS[(motion_start + j) % len(MOTIONS)])
        inputs += ["-i", st]
        chains.append(f"[{j}:v]zoompan=z='{z}':x='{x}':y='{y}':d={n}:s={out_size[0]}x{out_size[1]}:fps={FPS},setsar=1[v{j}]")
    joined = "".join(f"[v{j}]" for j in range(k))
    fc = ";".join(chains) + f";{joined}concat=n={k}:v=1:a=0,ass={ass},fade=t=in:st=0:d=0.35," \
         f"fade=t=out:st={max(dur - 0.35, 0):.2f}:d=0.35,format=yuv420p[v];" \
         f"[{k}:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]"
    ff([*inputs, "-i", audio, "-filter_complex", fc, "-map", "[v]", "-map", "[a]", "-t", f"{dur:.3f}",
        "-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k", out], cwd)


def finish(parts, out, cwd, cfg):
    """Join clips, normalise the voice, mix in music quietly if there is any."""
    (cwd / "list.txt").write_text("".join(f"file '{p}'\n" for p in parts))
    ff(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "joined.mp4"], cwd)
    music_dir = Path(cfg["music_dir"])
    if not music_dir.is_absolute():
        music_dir = Path(__file__).resolve().parent.parent / music_dir
    tracks = sorted(music_dir.glob("*.mp3")) + sorted(music_dir.glob("*.m4a")) if music_dir.exists() else []
    if tracks:
        track = random.choice(tracks)
        ff(["-i", "joined.mp4", "-stream_loop", "-1", "-i", str(track), "-filter_complex",
            f"[0:a]loudnorm=I=-14:TP=-1.5:LRA=11[v];[1:a]volume={cfg['music_volume']},afade=t=in:d=2[m];"
            "[v][m]amix=inputs=2:duration=first:normalize=0[a]",
            "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
            "-movflags", "+faststart", out], cwd)
    else:
        ff(["-i", "joined.mp4", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out], cwd)


def build_long(script, visuals, cfg, work, voice_engine=None, log=print):
    work.mkdir(parents=True, exist_ok=True)
    fontname = SUB_FONT.get(cfg["language"], "DejaVu Sans")
    parts, chapters, t = [], [], 0.0
    for i, s in enumerate(script["segments"]):
        log(f"  segment {i + 1}/{len(script['segments'])}: {s['heading']}")
        speech = speak(s["text"], work / f"seg{i}.mp3", cfg, voice_engine, log)
        dur = speech + 0.45
        v = visuals[s["visual"]]
        srcs = v.get("all") or [v["path"]]
        srcs = srcs[:max(1, int(dur // 2.5))]  # at least ~2.5 s per picture
        stills = []
        for j, src in enumerate(srcs):
            render_still({**v, "path": src}, s["heading"] if j == 0 or v["kind"] != "pages" else "",
                         cfg["channel_name"], work / f"seg{i}_{j}.jpg")
            stills.append(f"seg{i}_{j}.jpg")
        write_ass(s["text"], speech, work / f"seg{i}.ass", (1920, 1080), fontname, 62, 60, 42)
        make_clip(stills, f"seg{i}.mp3", f"seg{i}.ass", dur, f"seg{i}.mp4", work, (1920, 1080), i)
        parts.append(f"seg{i}.mp4")
        chapters.append((t, s["heading"]))
        t += duration(work / f"seg{i}.mp4")
    finish(parts, "video.mp4", work, cfg)
    return work / "video.mp4", chapters


def build_short(script, mangas, visuals, cfg, work, voice_engine=None, log=print):
    text = script.get("short_script")
    if not text:
        return None
    work.mkdir(parents=True, exist_ok=True)
    speech = speak(text, work / "short.mp3", cfg, voice_engine, log)
    if speech > 58:
        factor = min(speech / 57, 1.25)
        ff(["-i", "short.mp3", "-filter:a", f"atempo={factor:.3f}", "short_fast.mp3"], work)
        (work / "short_fast.mp3").replace(work / "short.mp3")
        speech = duration(work / "short.mp3")
        if speech > 59:
            log("  short script too long even sped up: skipping the Short")
            return None
    m = mangas[-1]
    W, H = 2160, 3840
    img = Image.open(visuals[f"{len(mangas) - 1}:cover"]["path"]).convert("RGB")
    canvas = blurred_bg(img, (W, H)).convert("RGBA")
    d = ImageDraw.Draw(canvas)
    card = contain(img, (int(W * 0.8), int(H * 0.52)))
    paste_card(canvas, card, ((W - card.width) // 2, int(H * 0.17)), 48)
    f = font(130, m["title"])
    y = int(H * 0.055)
    for line in wrap(d, m["title"], f, W * 0.88)[:2]:
        d.text(((W - d.textlength(line, font=f)) / 2, y), line, font=f, fill="white", stroke_width=9, stroke_fill="black")
        y += 160
    badge = f"{m['score']}/10"
    pill(d, (int(W * 0.06), int(H * 0.17) + card.height - 60), badge, 110)
    canvas.convert("RGB").save(work / "short.jpg", quality=93)
    write_ass(text, speech, work / "short.ass", (1080, 1920), SUB_FONT.get(cfg["language"], "DejaVu Sans"), 70, 330, 26)
    make_clip(["short.jpg"], "short.mp3", "short.ass", speech + 0.4, "short_clip.mp4", work, (1080, 1920), 0)
    finish(["short_clip.mp4"], "short.mp4", work, cfg)
    return work / "short.mp4"


def thumbnail(script, mangas, visuals, out):
    W, H = 1280, 720
    i = len(mangas) - 1
    m = mangas[i]
    bg_src = visuals.get(f"{i}:banner") or visuals[f"{i}:cover"]
    bg = Image.open(bg_src["path"]).convert("RGB")
    canvas = ImageEnhance.Brightness(cover_fit(bg, (W, H)).filter(ImageFilter.GaussianBlur(3))).enhance(0.75)
    canvas = ImageEnhance.Color(canvas).enhance(1.5).convert("RGBA")
    grad = Image.new("L", (W, 1))
    for x in range(W):
        grad.putpixel((x, 0), int(235 * max(0, 1 - x / (W * 0.68))))
    canvas.paste(Image.new("RGBA", (W, H), (0, 0, 0, 255)), (0, 0), grad.resize((W, H)))
    if len(mangas) == 1:
        cover = contain(Image.open(visuals["0:cover"]["path"]).convert("RGB"), (440, 660))
        cover = cover.rotate(-4, expand=True, resample=Image.BICUBIC, fillcolor=(0, 0, 0, 0)) if cover.mode == "RGBA" else cover
        paste_card(canvas, cover, (W - cover.width - 50, (H - cover.height) // 2), 18, 20)
    else:
        for k in range(len(mangas)):
            c = contain(Image.open(visuals[f"{k}:cover"]["path"]).convert("RGB"), (230, 340))
            paste_card(canvas, c, (W - 260 - (len(mangas) - 1 - k) * 120, 60 + k * 50), 12, 12)
    d = ImageDraw.Draw(canvas)
    text = (script.get("thumbnail_text") or m["title"]).upper()
    size = 120
    while size > 56:
        f = font(size, text)
        lines = wrap(d, text, f, 640)
        if len(lines) <= 3:
            break
        size -= 8
    y = (H - len(lines) * size * 1.08) / 2
    colors = [(255, 230, 0), (255, 255, 255), (255, 255, 255)]
    for k, line in enumerate(lines[:3]):
        d.text((50, y), line, font=f, fill=colors[k % 3], stroke_width=max(6, size // 12), stroke_fill="black")
        y += size * 1.08
    pill(d, (50, 40), f"\u2605 {m['score']}/10", 48, fill=(230, 30, 60), color=(255, 255, 255))
    canvas.convert("RGB").save(out, quality=92)
    return out
