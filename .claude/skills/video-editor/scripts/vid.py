#!/usr/bin/env python3
"""vid.py - one small, readable FFmpeg toolkit for Claude's video-editor skill.

Every command writes a NEW file (never overwrites the source unless --overwrite),
then probes it and prints one JSON line: {"ok": true, "wrote": ..., "duration": ..., ...}.

  probe      IN                                   size, fps, duration, codecs, loudness-free facts
  cut        IN --start 1:20 --end 2:05 [--copy]  one span (re-encode = frame accurate; --copy = instant, keyframe)
  keep       IN --segments 0-10,25-40             keep several spans, joined in order
  join       A B C [--xfade 0.5]                  concatenate (normalises size/fps/audio first)
  vertical   IN [--mode blur|crop|pad] [--x 0.5]  9:16 1080x1920 (blur = blurred fill, crop = centre/--x crop)
  square     IN [--mode ...]                      1:1 1080x1080
  silence    IN [--db -35 --min 0.6 --pad 0.12]   jump-cut: remove pauses
  speed      IN --factor 1.25                     picture + sound
  captions   IN (--srt F | --words F) [--style shorts|clean] [--words-per 3]   burn captions
  overlay    IN --image logo.png [--pos tr --width 200 --opacity 0.9]
  music      IN --bed song.mp3 [--volume 0.18 --duck]  music under the voice
  loudness   IN [--target -14]                    two-pass EBU R128 normalise
  fade       IN [--in 0.5 --out 0.8]              picture + sound fades
  export     IN --preset youtube|shorts|reels|tiktok|gif|mp3|wav
  look       IN [--tiles 3x3]                     contact sheet PNG to inspect with your eyes
  shorts     IN --start A --end B [--words F]     cut -> 9:16 blur -> captions -> -14 LUFS, in one go

Times: seconds (12.5), mm:ss (1:20) or hh:mm:ss(.ms). Stdlib only; needs ffmpeg + ffprobe 6+.
"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile

FONT = "Inter Display"  # falls back to whatever libass finds if missing


# ---------- helpers ----------
def die(msg, kind="error"):
    print(json.dumps({"ok": False, "kind": kind, "message": msg}))
    sys.exit(1)


def need(tool):
    if not shutil.which(tool):
        die(f"{tool} not found; install it (apt-get install -y ffmpeg)", "missing_tool")


def t(s):
    """'1:20' -> 80.0, '01:02:03.5' -> 3723.5, '12.5' -> 12.5"""
    s = str(s).strip()
    parts = s.split(":")
    try:
        v = 0.0
        for p in parts:
            v = v * 60 + float(p)
        return v
    except ValueError:
        die(f"bad time '{s}' (use seconds, mm:ss or hh:mm:ss)")


def run(cmd, quiet=True):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        tail = "\n".join(p.stderr.strip().splitlines()[-8:])
        die(f"ffmpeg failed: {tail}", "ffmpeg")
    return p


def probe(path):
    if not os.path.exists(path):
        die(f"no such file: {path}", "missing_input")
    p = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path])
    d = json.loads(p.stdout)
    out = {"file": path, "duration": round(float(d["format"].get("duration", 0) or 0), 3),
           "size_mb": round(int(d["format"].get("size", 0)) / 1e6, 2), "video": None, "audio": None}
    for s in d["streams"]:
        if s["codec_type"] == "video" and not out["video"] and s.get("disposition", {}).get("attached_pic") != 1:
            num, den = (s.get("avg_frame_rate") or "0/1").split("/")
            fps = round(float(num) / float(den), 3) if float(den) else 0
            rot = 0
            for sd in s.get("side_data_list", []) or []:
                rot = int(sd.get("rotation", 0) or 0)
            out["video"] = {"codec": s["codec_name"], "width": s["width"], "height": s["height"], "fps": fps,
                            "pix_fmt": s.get("pix_fmt"), "rotation": rot,
                            "hdr": s.get("color_transfer") in ("smpte2084", "arib-std-b67")}
        elif s["codec_type"] == "audio" and not out["audio"]:
            out["audio"] = {"codec": s["codec_name"], "channels": s.get("channels"),
                            "rate": int(s.get("sample_rate", 0))}
    return out


def outname(inp, tag, ext=None, given=None):
    if given:
        return given
    base, e = os.path.splitext(inp)
    return f"{base}_{tag}{ext or e or '.mp4'}"


def guard(src, dst, overwrite):
    if os.path.abspath(src) == os.path.abspath(dst):
        die("output would overwrite the source; pass -o with another name")
    if os.path.exists(dst) and not overwrite:
        die(f"{dst} exists; pass --overwrite or another -o", "exists")


def has_audio(path):
    return probe(path)["audio"] is not None


V_ENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p"]
A_ENC = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
FAST = ["-movflags", "+faststart"]


def done(dst, **extra):
    info = probe(dst)
    v = info["video"] or {}
    a = info["audio"] or {}
    res = {"ok": True, "wrote": dst, "duration": info["duration"], "size_mb": info["size_mb"]}
    if v:
        res.update(width=v["width"], height=v["height"], fps=v["fps"], vcodec=v["codec"])
    if a:
        res.update(acodec=a["codec"], channels=a["channels"])
    res.update(extra)
    print(json.dumps(res))
    return res


def ffesc(path):
    """escape a path for use inside an ffmpeg filter argument"""
    return path.replace("\\", "/").replace(":", r"\:").replace("'", r"\'").replace(",", r"\,")


# ---------- commands ----------
def c_probe(a):
    print(json.dumps(probe(a.input), indent=1))


def c_cut(a):
    dst = outname(a.input, "cut", given=a.output); guard(a.input, dst, a.overwrite)
    s, e = t(a.start), (t(a.end) if a.end else None)
    if e is not None and e <= s:
        die("--end must be after --start")
    dur = ["-t", f"{e - s:.3f}"] if e is not None else []
    if a.copy:  # instant, but starts on the previous keyframe
        run(["ffmpeg", "-y", "-ss", f"{s:.3f}", "-i", a.input, *dur, "-c", "copy", "-avoid_negative_ts", "make_zero", dst])
    else:
        run(["ffmpeg", "-y", "-ss", f"{s:.3f}", "-i", a.input, *dur, *V_ENC, *A_ENC, *FAST, dst])
    done(dst, mode="copy (keyframe-accurate)" if a.copy else "re-encode (frame-accurate)")


def parse_segments(spec):
    segs = []
    for part in spec.split(","):
        m = re.match(r"^\s*([\d:.]+)\s*-\s*([\d:.]+)\s*$", part)
        if not m:
            die(f"bad segment '{part}' (use start-end, e.g. 0:05-0:12)")
        s, e = t(m.group(1)), t(m.group(2))
        if e <= s:
            die(f"segment '{part}' ends before it starts")
        segs.append((s, e))
    return segs


def keep_segments(src, segs, dst):
    """select+aselect keeps exact spans and stays in sync"""
    expr = "+".join(f"between(t,{s:.3f},{e:.3f})" for s, e in segs)
    vf = f"select='{expr}',setpts=N/FRAME_RATE/TB"
    cmd = ["ffmpeg", "-y", "-i", src, "-vf", vf]
    if has_audio(src):
        cmd += ["-af", f"aselect='{expr}',asetpts=N/SR/TB", *A_ENC]
    else:
        cmd += ["-an"]
    run(cmd + [*V_ENC, *FAST, dst])


def c_keep(a):
    dst = outname(a.input, "keep", given=a.output); guard(a.input, dst, a.overwrite)
    segs = parse_segments(a.segments)
    keep_segments(a.input, segs, dst)
    done(dst, kept=sum(e - s for s, e in segs), segments=len(segs))


def c_join(a):
    dst = a.output or outname(a.inputs[0], "joined"); guard(a.inputs[0], dst, a.overwrite)
    infos = [probe(p) for p in a.inputs]
    W, H = infos[0]["video"]["width"], infos[0]["video"]["height"]
    fps = infos[0]["video"]["fps"] or 30
    cmd = ["ffmpeg", "-y"]
    for p in a.inputs:
        cmd += ["-i", p]
    fc, n = [], len(a.inputs)
    for i, info in enumerate(infos):
        fc.append(f"[{i}:v]scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,"
                  f"setsar=1,fps={fps},format=yuv420p[v{i}]")
        if info["audio"]:
            fc.append(f"[{i}:a]aresample=48000,aformat=channel_layouts=stereo[a{i}]")
        else:
            fc.append(f"anullsrc=r=48000:cl=stereo,atrim=0:{info['duration']}[a{i}]")
    if a.xfade and n > 1:
        x = a.xfade
        off, lv, la = 0.0, "v0", "a0"
        for i in range(1, n):
            off += infos[i - 1]["duration"] - x
            fc.append(f"[{lv}][v{i}]xfade=transition={a.transition}:duration={x}:offset={off:.3f}[xv{i}]")
            fc.append(f"[{la}][a{i}]acrossfade=d={x}[xa{i}]")
            lv, la = f"xv{i}", f"xa{i}"
        fc.append(f"[{lv}]null[v];[{la}]anull[a]")
    else:
        fc.append("".join(f"[v{i}][a{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=1[v][a]")
    run(cmd + ["-filter_complex", ";".join(fc), "-map", "[v]", "-map", "[a]", *V_ENC, *A_ENC, *FAST, dst])
    done(dst, clips=n, transition=(a.transition if a.xfade else "cut"))


def reframe_filter(mode, W, H, x):
    if mode == "crop":
        # x = 0..1 horizontal position of the crop window
        return (f"scale={W}:{H}:force_original_aspect_ratio=increase,"
                f"crop={W}:{H}:(iw-{W})*{x}:(ih-{H})/2,setsar=1")
    if mode == "pad":
        return f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
    # blur: full frame in the middle, a blurred zoomed copy behind it
    return (f"split[bg][fg];[bg]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
            f"boxblur=24:2,eq=brightness=-0.06[bgb];[fg]scale={W}:{H}:force_original_aspect_ratio=decrease[fgs];"
            f"[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1")


def reframe(src, dst, W, H, mode, x):
    cmd = ["ffmpeg", "-y", "-i", src, "-filter_complex", f"[0:v]{reframe_filter(mode, W, H, x)}[v]", "-map", "[v]"]
    cmd += ["-map", "0:a", *A_ENC] if has_audio(src) else ["-an"]
    run(cmd + [*V_ENC, *FAST, dst])


def c_vertical(a, W=1080, H=1920, tag="9x16"):
    dst = outname(a.input, tag, given=a.output); guard(a.input, dst, a.overwrite)
    reframe(a.input, dst, W, H, a.mode, a.x)
    done(dst, mode=a.mode)


def detect_silence(src, db, mn):
    p = subprocess.run(["ffmpeg", "-hide_banner", "-i", src, "-af", f"silencedetect=noise={db}dB:d={mn}",
                        "-f", "null", "-"], capture_output=True, text=True)
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", p.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", p.stderr)]
    return list(zip(starts, ends + [None] * (len(starts) - len(ends))))


def c_silence(a):
    dst = outname(a.input, "jumpcut", given=a.output); guard(a.input, dst, a.overwrite)
    if not has_audio(a.input):
        die("no audio track to find pauses in")
    total = probe(a.input)["duration"]
    sil = detect_silence(a.input, a.db, a.min)
    if not sil:
        die(f"no pauses quieter than {a.db} dB for {a.min}s; try --db -30 (louder room) or --min 0.4", "nothing_to_do")
    keep, cur = [], 0.0
    for s, e in sil:
        s = max(0.0, s + a.pad)
        e = total if e is None else max(0.0, e - a.pad)
        if s > cur + 0.05:
            keep.append((cur, s))
        cur = max(cur, e)
    if total - cur > 0.05:
        keep.append((cur, total))
    keep_segments(a.input, keep, dst)
    kept = sum(e - s for s, e in keep)
    done(dst, removed_seconds=round(total - kept, 2), pauses=len(sil))


def atempo_chain(f):
    parts = []
    while f > 2.0:
        parts.append("atempo=2.0"); f /= 2.0
    while f < 0.5:
        parts.append("atempo=0.5"); f /= 0.5
    parts.append(f"atempo={f:.4f}")
    return ",".join(parts)


def c_speed(a):
    dst = outname(a.input, f"x{a.factor}", given=a.output); guard(a.input, dst, a.overwrite)
    cmd = ["ffmpeg", "-y", "-i", a.input, "-filter:v", f"setpts=PTS/{a.factor}"]
    cmd += ["-filter:a", atempo_chain(a.factor), *A_ENC] if has_audio(a.input) else ["-an"]
    run(cmd + [*V_ENC, *FAST, dst])
    done(dst, factor=a.factor)


# ----- captions -----
def ass_time(x):
    x = max(0.0, x)
    h, r = divmod(x, 3600); m, s = divmod(r, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


def srt_to_cues(path):
    txt = open(path, encoding="utf-8-sig").read().replace("\r", "")
    cues = []
    for block in re.split(r"\n\s*\n", txt.strip()):
        lines = block.split("\n")
        for i, ln in enumerate(lines):
            m = re.match(r"([\d:,\.]+)\s*-->\s*([\d:,\.]+)", ln)
            if m:
                cues.append((t(m.group(1).replace(",", ".")), t(m.group(2).replace(",", ".")),
                             " ".join(lines[i + 1:]).strip()))
                break
    return cues


def words_to_cues(path, per):
    """words.json from transcribe.py: [{"word","start","end"}, ...] -> short punchy cues"""
    words = json.load(open(path, encoding="utf-8"))
    cues, chunk = [], []
    for w in words:
        chunk.append(w)
        end_sentence = w["word"].strip()[-1:] in ".?!,"
        if len(chunk) >= per or end_sentence:
            cues.append((chunk[0]["start"], chunk[-1]["end"], " ".join(x["word"].strip() for x in chunk)))
            chunk = []
    if chunk:
        cues.append((chunk[0]["start"], chunk[-1]["end"], " ".join(x["word"].strip() for x in chunk)))
    # close tiny gaps so text does not flicker
    fixed = []
    for i, (s, e, x) in enumerate(cues):
        if i + 1 < len(cues) and cues[i + 1][0] - e < 0.25:
            e = cues[i + 1][0]
        fixed.append((s, e, x))
    return fixed


def write_ass(cues, W, H, style, path):
    if style == "shorts":  # big bold centred, lower-middle (clear of TikTok/Reels UI)
        size, outline, margin, up, bold = int(H * 0.048), 6, int(H * 0.30), True, -1
    else:  # clean: classic bottom subtitles
        size, outline, margin, up, bold = int(H * 0.045), 3, int(H * 0.06), False, 0
    def clean(x):
        x = x.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", " ")
        return x.upper() if up else x
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{FONT},{size},&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,{bold},0,0,0,100,100,0,0,1,{outline},2,2,{int(W*0.08)},{int(W*0.08)},{margin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    pop = r"{\fscx80\fscy80\t(0,90,\fscx100\fscy100)}" if style == "shorts" else ""
    with open(path, "w", encoding="utf-8") as f:
        f.write(head)
        for s, e, x in cues:
            f.write(f"Dialogue: 0,{ass_time(s)},{ass_time(e)},Default,,0,0,0,,{pop}{clean(x)}\n")


def burn(src, dst, cues, style):
    info = probe(src)
    W, H = info["video"]["width"], info["video"]["height"]
    with tempfile.TemporaryDirectory() as td:
        ass = os.path.join(td, "subs.ass")
        write_ass(cues, W, H, style, ass)
        cmd = ["ffmpeg", "-y", "-i", src, "-vf", f"ass='{ffesc(ass)}'"]
        cmd += ["-c:a", "copy"] if info["audio"] else ["-an"]
        run(cmd + [*V_ENC, *FAST, dst])


def c_captions(a):
    dst = outname(a.input, "captioned", given=a.output); guard(a.input, dst, a.overwrite)
    if bool(a.srt) == bool(a.words):
        die("give exactly one of --srt or --words")
    cues = srt_to_cues(a.srt) if a.srt else words_to_cues(a.words, a.words_per)
    if not cues:
        die("no captions found in the file")
    burn(a.input, dst, cues, a.style)
    done(dst, cues=len(cues), style=a.style)


def c_overlay(a):
    dst = outname(a.input, "logo", given=a.output); guard(a.input, dst, a.overwrite)
    m = 30
    pos = {"tl": f"{m}:{m}", "tr": f"W-w-{m}:{m}", "bl": f"{m}:H-h-{m}", "br": f"W-w-{m}:H-h-{m}",
           "c": "(W-w)/2:(H-h)/2"}[a.pos]
    fc = f"[1:v]scale={a.width}:-1,format=rgba,colorchannelmixer=aa={a.opacity}[lg];[0:v][lg]overlay={pos}[v]"
    cmd = ["ffmpeg", "-y", "-i", a.input, "-i", a.image, "-filter_complex", fc, "-map", "[v]"]
    cmd += ["-map", "0:a", "-c:a", "copy"] if has_audio(a.input) else ["-an"]
    run(cmd + [*V_ENC, *FAST, dst])
    done(dst, position=a.pos)


def c_music(a):
    dst = outname(a.input, "music", given=a.output); guard(a.input, dst, a.overwrite)
    dur = probe(a.input)["duration"]
    fo = max(0.0, dur - 2.0)
    bed = f"[1:a]aloop=loop=-1:size=2e9,atrim=0:{dur:.3f},volume={a.volume},afade=t=out:st={fo:.3f}:d=2[m]"
    if has_audio(a.input):
        if a.duck:  # music dips whenever the voice talks
            fc = (f"{bed};[0:a]asplit=2[v1][v2];[m][v2]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=350[md];"
                  f"[v1][md]amix=inputs=2:duration=first:normalize=0[a]")
        else:
            fc = f"{bed};[0:a][m]amix=inputs=2:duration=first:normalize=0[a]"
    else:
        fc = f"{bed};[m]anull[a]"
    run(["ffmpeg", "-y", "-i", a.input, "-stream_loop", "-1", "-i", a.bed, "-filter_complex", fc,
         "-map", "0:v", "-map", "[a]", "-c:v", "copy", *A_ENC, "-t", f"{dur:.3f}", *FAST, dst])
    done(dst, ducking=bool(a.duck))


def loudnorm(src, dst, target, copy_video=True):
    p = subprocess.run(["ffmpeg", "-hide_banner", "-i", src, "-af",
                        f"loudnorm=I={target}:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", p.stderr, re.S)
    if not m:
        die("could not measure loudness (is there audio?)")
    j = json.loads(m.group(0))
    af = (f"loudnorm=I={target}:TP=-1.5:LRA=11:measured_I={j['input_i']}:measured_TP={j['input_tp']}:"
          f"measured_LRA={j['input_lra']}:measured_thresh={j['input_thresh']}:offset={j['target_offset']}:linear=true")
    vcodec = ["-c:v", "copy"] if copy_video else V_ENC
    run(["ffmpeg", "-y", "-i", src, "-af", af, *vcodec, *A_ENC, *FAST, dst])
    return float(j["input_i"])


def c_loudness(a):
    dst = outname(a.input, "loud", given=a.output); guard(a.input, dst, a.overwrite)
    before = loudnorm(a.input, dst, a.target)
    done(dst, lufs_before=before, lufs_target=a.target)


def c_fade(a):
    dst = outname(a.input, "fade", given=a.output); guard(a.input, dst, a.overwrite)
    d = probe(a.input)["duration"]
    vf, af = [], []
    if a.fin:
        vf.append(f"fade=t=in:st=0:d={a.fin}"); af.append(f"afade=t=in:st=0:d={a.fin}")
    if a.fout:
        st = max(0, d - a.fout)
        vf.append(f"fade=t=out:st={st:.3f}:d={a.fout}"); af.append(f"afade=t=out:st={st:.3f}:d={a.fout}")
    cmd = ["ffmpeg", "-y", "-i", a.input, "-vf", ",".join(vf) or "null"]
    cmd += ["-af", ",".join(af) or "anull", *A_ENC] if has_audio(a.input) else ["-an"]
    run(cmd + [*V_ENC, *FAST, dst])
    done(dst)


PRESETS = {  # width, height (None = keep), fps, crf, audio kbps
    "youtube": (1920, 1080, None, 18, 256),
    "shorts": (1080, 1920, None, 20, 192),
    "reels": (1080, 1920, 30, 20, 192),
    "tiktok": (1080, 1920, 30, 20, 192),
}


def c_export(a):
    p = a.preset
    if p in ("mp3", "wav"):
        dst = outname(a.input, "audio", "." + p, a.output); guard(a.input, dst, a.overwrite)
        codec = ["-c:a", "libmp3lame", "-q:a", "2"] if p == "mp3" else ["-c:a", "pcm_s16le"]
        run(["ffmpeg", "-y", "-i", a.input, "-vn", *codec, dst]); done(dst); return
    if p == "gif":
        dst = outname(a.input, "preview", ".gif", a.output); guard(a.input, dst, a.overwrite)
        vf = f"fps=12,scale={a.width or 480}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer"
        run(["ffmpeg", "-y", "-i", a.input, "-t", str(a.max or 8), "-filter_complex", vf, dst]); done(dst); return
    W, H, fps, crf, ak = PRESETS[p]
    dst = outname(a.input, p, ".mp4", a.output); guard(a.input, dst, a.overwrite)
    vf = reframe_filter(a.mode, W, H, 0.5)
    if fps:
        vf += f",fps={fps}"
    cmd = ["ffmpeg", "-y", "-i", a.input, "-filter_complex", f"[0:v]{vf}[v]", "-map", "[v]",
           "-c:v", "libx264", "-preset", "slow", "-crf", str(crf), "-pix_fmt", "yuv420p", "-profile:v", "high"]
    cmd += ["-map", "0:a", "-c:a", "aac", "-b:a", f"{ak}k", "-ar", "48000"] if has_audio(a.input) else ["-an"]
    if a.max:
        cmd += ["-t", str(a.max)]
    run(cmd + [*FAST, dst])
    done(dst, preset=p)


def c_look(a):
    dst = outname(a.input, "sheet", ".png", a.output)
    if os.path.exists(dst) and not a.overwrite:
        die(f"{dst} exists; pass --overwrite", "exists")
    cols, rows = map(int, a.tiles.lower().split("x"))
    n = cols * rows
    d = probe(a.input)["duration"]
    every = max(d / n, 0.04)
    vf = (f"fps=1/{every:.4f},scale=480:-1,drawtext=font='DejaVu Sans':text='%{{pts\\:hms}}':x=8:y=8:"
          f"fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6,tile={cols}x{rows}:padding=6:margin=6")
    run(["ffmpeg", "-y", "-i", a.input, "-vf", vf, "-frames:v", "1", dst])
    print(json.dumps({"ok": True, "wrote": dst, "frames": n, "every_seconds": round(every, 2),
                      "next": "open the PNG with the Read tool and look at it"}))


def c_shorts(a):
    dst = outname(a.input, "short", ".mp4", a.output); guard(a.input, dst, a.overwrite)
    s, e = t(a.start), t(a.end)
    if e <= s:
        die("--end must be after --start")
    with tempfile.TemporaryDirectory() as td:
        cut = os.path.join(td, "cut.mp4"); vert = os.path.join(td, "vert.mp4"); cap = os.path.join(td, "cap.mp4")
        run(["ffmpeg", "-y", "-ss", f"{s:.3f}", "-i", a.input, "-t", f"{e - s:.3f}", *V_ENC, *A_ENC, cut])
        reframe(cut, vert, 1080, 1920, a.mode, a.x)
        cur = vert
        if a.words:
            words = json.load(open(a.words, encoding="utf-8"))
            words = [dict(w, start=w["start"] - s, end=w["end"] - s) for w in words if w["end"] > s and w["start"] < e]
            wj = os.path.join(td, "w.json"); json.dump(words, open(wj, "w"))
            if words:
                burn(vert, cap, words_to_cues(wj, a.words_per), "shorts"); cur = cap
        if has_audio(cur):
            loudnorm(cur, dst, -14)
        else:
            shutil.copy(cur, dst)
    done(dst, captions=bool(a.words), lufs_target=-14)


# ---------- CLI ----------
def main():
    need("ffmpeg"); need("ffprobe")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def cmd(name, fn, inp=True):
        p = sub.add_parser(name)
        if inp:
            p.add_argument("input")
        p.add_argument("-o", "--output")
        p.add_argument("--overwrite", action="store_true")
        p.set_defaults(fn=fn)
        return p

    cmd("probe", c_probe)
    p = cmd("cut", c_cut); p.add_argument("--start", default="0"); p.add_argument("--end"); p.add_argument("--copy", action="store_true")
    p = cmd("keep", c_keep); p.add_argument("--segments", required=True)
    p = cmd("join", c_join, inp=False); p.add_argument("inputs", nargs="+"); p.add_argument("--xfade", type=float, default=0)
    p.add_argument("--transition", default="fade", help="xfade name: fade, wipeleft, slideup, circleopen, dissolve ...")
    for name, W, H, tag in (("vertical", 1080, 1920, "9x16"), ("square", 1080, 1080, "1x1")):
        p = cmd(name, lambda a, W=W, H=H, tag=tag: c_vertical(a, W, H, tag))
        p.add_argument("--mode", choices=["blur", "crop", "pad"], default="blur")
        p.add_argument("--x", type=float, default=0.5, help="crop position 0=left .5=centre 1=right")
    p = cmd("silence", c_silence); p.add_argument("--db", type=float, default=-35); p.add_argument("--min", type=float, default=0.6)
    p.add_argument("--pad", type=float, default=0.12, help="seconds of pause kept on each side of speech")
    p = cmd("speed", c_speed); p.add_argument("--factor", type=float, required=True)
    p = cmd("captions", c_captions); p.add_argument("--srt"); p.add_argument("--words")
    p.add_argument("--style", choices=["shorts", "clean"], default="clean"); p.add_argument("--words-per", type=int, default=3)
    p = cmd("overlay", c_overlay); p.add_argument("--image", required=True)
    p.add_argument("--pos", choices=["tl", "tr", "bl", "br", "c"], default="tr")
    p.add_argument("--width", type=int, default=200); p.add_argument("--opacity", type=float, default=0.9)
    p = cmd("music", c_music); p.add_argument("--bed", required=True); p.add_argument("--volume", type=float, default=0.18)
    p.add_argument("--duck", action="store_true")
    p = cmd("loudness", c_loudness); p.add_argument("--target", type=float, default=-14)
    p = cmd("fade", c_fade); p.add_argument("--in", dest="fin", type=float, default=0.5); p.add_argument("--out", dest="fout", type=float, default=0.8)
    p = cmd("export", c_export); p.add_argument("--preset", required=True, choices=list(PRESETS) + ["gif", "mp3", "wav"])
    p.add_argument("--mode", choices=["blur", "crop", "pad"], default="pad"); p.add_argument("--max", type=float)
    p.add_argument("--width", type=int)
    p = cmd("look", c_look); p.add_argument("--tiles", default="3x3")
    p = cmd("shorts", c_shorts); p.add_argument("--start", required=True); p.add_argument("--end", required=True)
    p.add_argument("--words"); p.add_argument("--words-per", type=int, default=3)
    p.add_argument("--mode", choices=["blur", "crop", "pad"], default="blur"); p.add_argument("--x", type=float, default=0.5)

    a = ap.parse_args()
    for f in ("srt", "words", "image", "bed"):
        v = getattr(a, f, None)
        if v and not os.path.exists(v):
            die(f"no such file for --{f}: {v}", "missing_input")
    if getattr(a, "input", None) and a.cmd != "probe" and not os.path.exists(a.input):
        die(f"no such file: {a.input}", "missing_input")
    a.fn(a)


if __name__ == "__main__":
    main()
