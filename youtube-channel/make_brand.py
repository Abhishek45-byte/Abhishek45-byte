"""Brand kit generator for the manhwa explainer YouTube channel.

Run:  python3 make_brand.py
Needs: Pillow (pip install pillow). Uses the Inter font if installed,
otherwise any bold system font it can find.

Change NAME / TAGLINE / MONOGRAM below and run again to rebrand.
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

NAME = "ABHI GUPTA"
TAGLINE = "Manhwa explained, desi style"
MONOGRAM = "AG"
HANDLE = "@AbhiGuptaManhwa"
SCHEDULE = "NEW RECAPS EVERY WEEK"

# Colours
INK = (14, 11, 26)          # near-black background
PURPLE = (88, 28, 180)
MAGENTA = (225, 45, 120)
YELLOW = (255, 210, 63)     # same yellow as Manhwa Studio subtitles
WHITE = (255, 255, 255)

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets")
os.makedirs(OUT, exist_ok=True)

FONT_DIRS = ["/usr/share/fonts/opentype/inter", "/usr/share/fonts/truetype/dejavu",
             "/Library/Fonts", "C:/Windows/Fonts"]
FONT_FILES = {"black": ["InterDisplay-Black.otf", "Inter-Black.otf", "DejaVuSans-Bold.ttf", "arialbd.ttf", "Arial Bold.ttf"],
              "bold": ["Inter-Bold.otf", "DejaVuSans-Bold.ttf", "arialbd.ttf", "Arial Bold.ttf"],
              "medium": ["Inter-SemiBold.otf", "DejaVuSans.ttf", "arial.ttf", "Arial.ttf"]}


def font(weight, size):
    for d in FONT_DIRS:
        for f in FONT_FILES[weight]:
            p = os.path.join(d, f)
            if os.path.exists(p):
                return ImageFont.truetype(p, size)
    return ImageFont.load_default(size)


def gradient(w, h, c1, c2, angle=35):
    """Linear gradient from c1 to c2."""
    img = Image.new("RGB", (w, h))
    px = img.load()
    a = math.radians(angle)
    dx, dy = math.cos(a), math.sin(a)
    span = abs(w * dx) + abs(h * dy)
    for y in range(h):
        for x in range(w):
            t = (x * dx + y * dy) / span
            t = max(0.0, min(1.0, t))
            px[x, y] = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))
    return img


def fast_gradient(w, h, c1, c2, angle=35):
    """Gradient made small then scaled up (fast for big images)."""
    small = gradient(max(2, w // 8), max(2, h // 8), c1, c2, angle)
    return small.resize((w, h), Image.BICUBIC)


def glow(img, center, radius, colour, strength=160):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x, y = center
    d.ellipse((x - radius, y - radius, x + radius, y + radius), fill=colour + (strength,))
    layer = layer.filter(ImageFilter.GaussianBlur(radius * 0.55))
    img.alpha_composite(layer)


def speed_lines(img, center, count, inner, colour, alpha=40, seed=7):
    """Manga-style radial speed lines."""
    rnd = random.Random(seed)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx, cy = center
    far = max(img.size) * 1.5
    for i in range(count):
        a = 2 * math.pi * i / count + rnd.uniform(-0.02, 0.02)
        w = rnd.uniform(0.004, 0.012)
        r0 = inner * rnd.uniform(1.0, 1.4)
        pts = [(cx + r0 * math.cos(a), cy + r0 * math.sin(a)),
               (cx + far * math.cos(a - w), cy + far * math.sin(a - w)),
               (cx + far * math.cos(a + w), cy + far * math.sin(a + w))]
        d.polygon(pts, fill=colour + (alpha,))
    img.alpha_composite(layer)


def crown(draw, cx, top, width, colour, outline=None, ow=0):
    """Simple 3-point crown."""
    h = width * 0.62
    l, r = cx - width / 2, cx + width / 2
    base = top + h
    pts = [(l, base), (l, top + h * 0.28), (l + width * 0.25, top + h * 0.58),
           (cx, top), (r - width * 0.25, top + h * 0.58), (r, top + h * 0.28), (r, base)]
    draw.polygon(pts, fill=colour, outline=outline, width=ow)
    draw.rectangle((l, base + width * 0.06, r, base + width * 0.17), fill=colour)
    jr = width * 0.06
    for jx, jy in [(l, top + h * 0.28), (cx, top), (r, top + h * 0.28)]:
        draw.ellipse((jx - jr, jy - jr, jx + jr, jy + jr), fill=colour)
    return base + width * 0.17


def text_center(draw, cx, y, text, fnt, fill, stroke=0, stroke_fill=None, tracking=0):
    if tracking:
        widths = [draw.textlength(ch, font=fnt) for ch in text]
        total = sum(widths) + tracking * (len(text) - 1)
        x = cx - total / 2
        for ch, w in zip(text, widths):
            draw.text((x, y), ch, font=fnt, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)
            x += w + tracking
        return
    w = draw.textlength(text, font=fnt)
    draw.text((cx - w / 2, y), text, font=fnt, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)


def slanted_panel(draw, box, skew, fill, outline=WHITE, width=6):
    x0, y0, x1, y1 = box
    draw.polygon([(x0 + skew, y0), (x1, y0), (x1 - skew, y1), (x0, y1)], fill=fill, outline=outline, width=width)


# ---------------------------------------------------------------- profile picture
def profile(size=800):
    img = fast_gradient(size, size, PURPLE, MAGENTA, 45).convert("RGBA")
    glow(img, (size // 2, size // 2), int(size * 0.33), YELLOW, 70)
    speed_lines(img, (size // 2, size // 2), 72, size * 0.28, WHITE, 30)
    d = ImageDraw.Draw(img)
    cw = size * 0.36
    bottom = crown(d, size / 2, size * 0.13, cw, YELLOW)
    f = font("black", int(size * 0.36))
    bbox = d.textbbox((0, 0), MONOGRAM, font=f)
    th = bbox[3] - bbox[1]
    y = bottom + size * 0.06 - bbox[1]
    text_center(d, size / 2, y, MONOGRAM, f, WHITE, stroke=int(size * 0.018), stroke_fill=INK)
    # small "MANHWA" label under the monogram
    lf = font("bold", int(size * 0.062))
    ly = y + bbox[1] + th + size * 0.04
    label = "MANHWA"
    lw = d.textlength(label, font=lf) + size * 0.06 * 1.0 + 0.05 * size
    d.rounded_rectangle((size / 2 - lw / 2, ly, size / 2 + lw / 2, ly + size * 0.095),
                        radius=size * 0.02, fill=INK)
    text_center(d, size / 2, ly + size * 0.012, label, lf, YELLOW, tracking=int(size * 0.012))
    img.convert("RGB").save(os.path.join(OUT, "profile-picture-800.png"))

    # preview as YouTube shows it (circle)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size, size), fill=255)
    circ = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    circ.paste(img, (0, 0), mask)
    circ.save(os.path.join(OUT, "profile-picture-circle-preview.png"))
    return img


# ---------------------------------------------------------------- banner
def banner(w=2560, h=1440):
    img = fast_gradient(w, h, INK, (40, 14, 80), 20).convert("RGBA")
    glow(img, (w // 2, h // 2), 700, MAGENTA, 90)
    glow(img, (w // 2 - 500, h // 2), 420, PURPLE, 120)
    speed_lines(img, (w // 2, h // 2), 140, 300, WHITE, 18)
    d = ImageDraw.Draw(img)

    # Manga panels on the sides (visible on TV / desktop only)
    rnd = random.Random(3)
    for side in (-1, 1):
        for i in range(3):
            x = w / 2 + side * (900 + i * 180)
            y = 420 + i * 120 + rnd.randint(-40, 40)
            bw, bh = 300, 420
            fill = (PURPLE, MAGENTA, (30, 24, 60))[i] + (150,)
            layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
            slanted_panel(ImageDraw.Draw(layer), (x - bw / 2, y, x + bw / 2, y + bh), 40 * side, fill,
                          outline=WHITE + (160,), width=6)
            img.alpha_composite(layer)
    d = ImageDraw.Draw(img)

    # Safe area: 1546 x 423, centred
    sx0, sy0 = (w - 1546) // 2, (h - 423) // 2
    cx = w / 2
    # crown + name
    fn = font("black", 170)
    nb = d.textbbox((0, 0), NAME, font=fn)
    cwid, gap = 130, 40
    total = cwid + gap + (nb[2] - nb[0])
    left = cx - total / 2
    crown(d, left + cwid / 2, sy0 + 62, cwid, YELLOW)
    ny = sy0 + 40 - nb[1]
    d.text((left + cwid + gap - nb[0], ny), NAME, font=fn, fill=WHITE, stroke_width=8, stroke_fill=INK)
    # tagline pill
    ft = font("bold", 58)
    tw = d.textlength(TAGLINE, font=ft)
    py = sy0 + 255
    d.rounded_rectangle((cx - tw / 2 - 40, py, cx + tw / 2 + 40, py + 86), radius=43, fill=YELLOW)
    text_center(d, cx, py + 8, TAGLINE, ft, INK)
    # schedule line
    fs = font("medium", 40)
    text_center(d, cx, sy0 + 365, SCHEDULE + "  •  " + HANDLE, fs, (230, 220, 255), tracking=3)
    img.convert("RGB").save(os.path.join(OUT, "banner-2560x1440.png"), optimize=True)

    # Preview with the safe-area box drawn on it
    prev = img.copy()
    pd = ImageDraw.Draw(prev)
    pd.rectangle((sx0, sy0, sx0 + 1546, sy0 + 423), outline=(0, 255, 140), width=6)
    pd.rectangle(((w - 2560) // 2, (h - 423) // 2, (w + 2560) // 2, (h + 423) // 2), outline=(0, 180, 255), width=4)
    pd.text((sx0 + 10, sy0 + 430), "green = visible on every device (phone)   blue = desktop", font=font("medium", 34), fill=(0, 255, 140))
    prev.convert("RGB").resize((1280, 720)).save(os.path.join(OUT, "banner-safe-area-preview.png"))


# ---------------------------------------------------------------- watermark
def watermark(size=300):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((6, 6, size - 6, size - 6), fill=MAGENTA, outline=WHITE, width=10)
    crown(d, size / 2, size * 0.2, size * 0.36, YELLOW)
    f = font("black", int(size * 0.2))
    text_center(d, size / 2, size * 0.5, "SUB", f, WHITE)
    img.save(os.path.join(OUT, "watermark-subscribe-300.png"))


# ---------------------------------------------------------------- thumbnail template
def thumbnail(w=1280, h=720):
    img = fast_gradient(w, h, (30, 24, 60), (70, 40, 110), 30).convert("RGBA")
    d = ImageDraw.Draw(img)
    # placeholder for the panel image (right side)
    slanted_panel(d, (660, 40, 1250, 680), 60, (50, 44, 80), outline=WHITE, width=8)
    text_center(d, 955, 330, "PUT PANEL / CHARACTER HERE", font("bold", 26), (180, 170, 210))
    speed_lines(img, (300, 360), 60, 120, YELLOW, 25)
    d = ImageDraw.Draw(img)
    # big hook text (left), max 3 short lines
    for i, (line, fill) in enumerate([("HE WAS", WHITE), ("THE", YELLOW), ("WEAKEST...", YELLOW)]):
        f = font("black", 104)
        while d.textlength(line, font=f) > 590:
            f = font("black", f.size - 4)
        d.text((40, 60 + i * 130), line, font=f, fill=fill, stroke_width=8, stroke_fill=INK)
    # chapter badge
    d.rounded_rectangle((40, 560, 400, 650), radius=20, fill=MAGENTA)
    d.text((66, 574), "CH. 1–50", font=font("black", 56), fill=WHITE)
    # corner logo
    crown(d, 1200, 590, 70, YELLOW)
    d.text((1158, 640), MONOGRAM, font=font("black", 40), fill=WHITE, stroke_width=3, stroke_fill=INK)
    img.convert("RGB").save(os.path.join(OUT, "thumbnail-template-1280x720.png"))


# ---------------------------------------------------------------- end screen
def end_screen(w=1920, h=1080):
    img = fast_gradient(w, h, INK, (45, 16, 85), 25).convert("RGBA")
    glow(img, (w // 2, h // 2), 600, MAGENTA, 60)
    speed_lines(img, (w // 2, 300), 100, 200, WHITE, 14)
    d = ImageDraw.Draw(img)
    text_center(d, w / 2, 90, "WATCH NEXT", font("black", 96), WHITE, stroke=6, stroke_fill=INK)
    # two video boxes (YouTube end-screen elements sit on top)
    for x in (230, 1010):
        d.rounded_rectangle((x, 300, x + 680, 300 + 383), radius=16, outline=YELLOW, width=6, fill=(30, 20, 55))
        text_center(d, x + 340, 470, "VIDEO", font("bold", 40), (160, 150, 200))
    # subscribe circle
    r = 120
    cx, cy = w / 2, 870
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=YELLOW, width=6)
    text_center(d, cx, cy - 22, "SUBSCRIBE", font("bold", 34), (160, 150, 200))
    text_center(d, cx - 480, 850, NAME, font("black", 56), WHITE)
    text_center(d, cx + 480, 850, HANDLE, font("bold", 44), YELLOW)
    img.convert("RGB").save(os.path.join(OUT, "end-screen-1920x1080.png"))


if __name__ == "__main__":
    profile()
    banner()
    watermark()
    thumbnail()
    end_screen()
    for f in sorted(os.listdir(OUT)):
        im = Image.open(os.path.join(OUT, f))
        print(f"{f:40s} {im.size[0]}x{im.size[1]}  {os.path.getsize(os.path.join(OUT, f)) // 1024} KB")
