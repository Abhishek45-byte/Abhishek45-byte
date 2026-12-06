"""YouTube chapter list from make_video.js's <out>.json.
Usage: python3 -I chapters.py video.json script.tsv "2:Saal 2126: paisa hi sab kuch" "41:Pehli jung" ...
Each argument is <panel number>:<chapter title>. Prints lines ready for the description
("0:00 Trailer" first when the video has a trailer). YouTube needs >= 3 chapters, the first at 0:00, each >= 10 s.
"""
import json, sys
info = json.load(open(sys.argv[1], encoding="utf-8"))
nums = [int(l.split("\t")[0]) for l in open(sys.argv[2], encoding="utf-8") if l.strip() and not l.startswith("#")]
off = info["trailer"]
fmt = lambda s: f"{int(s // 3600)}:{int(s % 3600 // 60):02d}:{int(s % 60):02d}" if s >= 3600 else f"{int(s // 60)}:{int(s % 60):02d}"
out = ["0:00 Trailer: best moments"] if off else []
for arg in sys.argv[3:]:
    n, title = arg.split(":", 1)
    t = info["panels"][nums.index(int(n))]["start"] + off
    out.append(f"{fmt(t if out else 0)} {title.strip()}")
print("\n".join(out))
