"""Optional: use chapter pages you downloaded yourself (e.g. with a manga
downloader browser extension) as the visuals, instead of only cover art.

Point --pages at a folder of images (sub-folders per chapter are fine). They are
read in name order; tall webtoon strips are cut into screen-sized pieces at
blank rows, and the pieces are spread across the script segments.
"""
from pathlib import Path

from PIL import Image

EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def _blank_rows(img):
    g = img.convert("L").resize((64, img.height))
    px = g.load()
    rows = []
    for y in range(img.height):
        vals = [px[x, y] for x in range(64)]
        if max(vals) - min(vals) < 12:
            rows.append(y)
    return set(rows)


def slice_pages(folder, out_dir, target_ratio=1.0, max_pieces=400):
    out_dir.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in Path(folder).rglob("*") if p.suffix.lower() in EXTS)
    pieces = []
    for f in files:
        img = Image.open(f).convert("RGB")
        want = int(img.width / target_ratio * 1.4)  # a bit taller than wide
        if img.height <= want * 1.3:
            parts = [img]
        else:
            blank, parts, top = _blank_rows(img), [], 0
            while top < img.height:
                cut = min(top + want, img.height)
                if cut < img.height:  # move the cut to the nearest blank row, so panels stay whole
                    near = [y for y in range(cut - want // 3, min(cut + want // 3, img.height)) if y in blank]
                    if near:
                        cut = min(near, key=lambda y: abs(y - cut))
                part = img.crop((0, top, img.width, cut))
                if part.height > 80 and len(_blank_rows(part)) < part.height * 0.9:
                    parts.append(part)
                top = cut
        for p in parts:
            path = out_dir / f"page{len(pieces):04d}.jpg"
            p.save(path, quality=92)
            pieces.append(path)
            if len(pieces) >= max_pieces:
                return pieces
    return pieces


def add_page_visuals(visuals, pieces, segments):
    """Give every segment its own run of page pieces (shown one after another)."""
    if not pieces:
        return
    per = max(1, len(pieces) // len(segments))
    for i, s in enumerate(segments):
        chunk = pieces[i * per:(i + 1) * per] or pieces[-1:]
        vid = f"pages{i}"
        visuals[vid] = {"path": chunk[0], "kind": "pages", "label": "", "all": chunk}
        s["visual"] = vid
