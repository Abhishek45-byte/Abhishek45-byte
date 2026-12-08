/*
 * longfile.js — work on very long videos (hours) one part at a time.
 *
 * A browser cannot load a 10-hour video or its sound into memory. This file
 * reads only the MP4/MOV index (the "moov" box, a few MB), then reads the bytes
 * of just the samples it needs straight from the file on disk:
 *   DS.mp4Index(file)                  -> codecs + sample tables
 *   DS.readAudioRange(file, idx, a, b) -> { L, R, mono, duration } at 48 kHz
 *   DS.partFrames(file, idx, t0, t1)   -> frames object for DS.exportMp4 (time 0 = t0)
 *   DS.quietCut(file, idx, t, win)     -> the quietest moment near t
 *   DS.joinParts(files, writable)      -> one MP4 from part MP4s, no re-encoding
 */
(function () {
  const DS = (window.DS = window.DS || {});
  const SR = 48000;

  const read = async (file, off, len) => new Uint8Array(await file.slice(off, off + len).arrayBuffer());
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const i32 = (b, o) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
  const u64 = (b, o) => u32(b, o) * 2 ** 32 + u32(b, o + 4);
  const u16 = (b, o) => (b[o] << 8) | b[o + 1];
  const type = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const hex2 = (n) => n.toString(16).padStart(2, '0');

  /** Child boxes of b[from, to): [{ type, start (payload), end }] */
  function boxes(b, from, to) {
    const out = [];
    let o = from;
    while (o + 8 <= to) {
      let size = u32(b, o), head = 8;
      const t = type(b, o + 4);
      if (size === 1) { size = u64(b, o + 8); head = 16; } else if (size === 0) size = to - o;
      if (size < head || o + size > to) break;
      out.push({ type: t, start: o + head, end: o + size });
      o += size;
    }
    return out;
  }
  const child = (b, box, t) => boxes(b, box.start, box.end).find((x) => x.type === t);
  const path = (b, box, ...ts) => ts.reduce((x, t) => x && child(b, x, t), box);

  /* ---------- codec strings for WebCodecs ---------- */
  function hevcCodec(b, s, fourcc) {
    const p = b[s + 1];
    const space = ['', 'A', 'B', 'C'][p >> 6], tier = p & 0x20 ? 'H' : 'L', prof = p & 0x1f;
    let compat = u32(b, s + 2), rev = 0;
    for (let i = 0; i < 32; i++) { rev = (rev << 1) | (compat & 1); compat >>>= 1; }
    const level = b[s + 12];
    const cons = [];
    for (let i = 6; i < 12; i++) cons.push(b[s + i]);
    while (cons.length && !cons[cons.length - 1]) cons.pop();
    return `${fourcc}.${space}${prof}.${(rev >>> 0).toString(16)}.${tier}${level}${cons.map((c) => '.' + c.toString(16)).join('')}`;
  }
  function esdsInfo(b, box) {
    let o = box.start + 4; // fullbox
    const len = () => { let n = 0; for (let k = 0; k < 4; k++) { const c = b[o++]; n = (n << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return n; };
    let oti = 0x40, asc = null;
    while (o < box.end) {
      const tag = b[o++];
      const n = len();
      if (tag === 0x03) { o += 2; const f = b[o++]; if (f & 0x80) o += 2; if (f & 0x40) o += 1 + b[o]; if (f & 0x20) o += 2; }
      else if (tag === 0x04) { oti = b[o]; o += 13; }
      else if (tag === 0x05) { asc = b.slice(o, o + n); o += n; }
      else o += n;
    }
    return { oti, asc };
  }

  function sampleEntry(b, stsd, kind) {
    const e = boxes(b, stsd.start + 8, stsd.end)[0];
    if (!e) return null;
    const fourcc = e.type;
    if (kind === 'vide') {
      const width = u16(b, e.start + 24), height = u16(b, e.start + 26);
      const kids = boxes(b, e.start + 78, e.end);
      const k = (t) => kids.find((x) => x.type === t);
      let codec = null, mux = null, description;
      if (k('avcC')) {
        const c = k('avcC');
        codec = `avc1.${hex2(b[c.start + 1])}${hex2(b[c.start + 2])}${hex2(b[c.start + 3])}`;
        description = b.slice(c.start, c.end); mux = 'avc';
      } else if (k('hvcC')) {
        const c = k('hvcC');
        codec = hevcCodec(b, c.start, fourcc === 'hev1' ? 'hev1' : 'hvc1');
        description = b.slice(c.start, c.end); mux = 'hevc';
      } else if (k('vpcC')) {
        const c = k('vpcC'), s = c.start + 4;
        codec = `vp09.${String(b[s]).padStart(2, '0')}.${String(b[s + 1]).padStart(2, '0')}.${String(b[s + 2] >> 4).padStart(2, '0')}`;
        mux = 'vp9';
      } else if (k('av1C')) {
        const c = k('av1C'), s = c.start;
        const prof = b[s + 1] >> 5, lvl = b[s + 1] & 31, tier = b[s + 2] & 0x80 ? 'H' : 'M';
        const depth = b[s + 2] & 0x40 ? (prof === 2 && b[s + 2] & 0x20 ? 12 : 10) : 8;
        codec = `av01.${prof}.${String(lvl).padStart(2, '0')}${tier}.${String(depth).padStart(2, '0')}`;
        description = b.slice(c.start, c.end); mux = 'av1';
      }
      return { fourcc, codec, mux, description, width, height };
    }
    // audio
    const ver = u16(b, e.start + 8);
    const channels = u16(b, e.start + 16);
    const sampleRate = u32(b, e.start + 24) >>> 16;
    const kids = boxes(b, e.start + 28 + (ver === 1 ? 16 : ver === 2 ? 36 : 0), e.end);
    let codec = null, mux = null, description;
    if (fourcc === 'mp4a') {
      const es = kids.find((x) => x.type === 'esds') || (kids.find((x) => x.type === 'wave') && boxes(b, kids.find((x) => x.type === 'wave').start, kids.find((x) => x.type === 'wave').end).find((x) => x.type === 'esds'));
      const info = es ? esdsInfo(b, es) : { oti: 0x40, asc: null };
      if (info.oti === 0x6b || info.oti === 0x69) codec = 'mp3';
      else { codec = 'mp4a.40.' + (info.asc ? info.asc[0] >> 3 : 2); description = info.asc || undefined; mux = 'aac'; }
    } else if (fourcc === 'Opus') { codec = 'opus'; mux = 'opus'; }
    return { fourcc, codec, mux, description, channels, sampleRate };
  }

  function sampleTable(b, stbl, timescale, shift) {
    const g = (t) => child(b, stbl, t);
    const stsz = g('stsz'), stco = g('stco') || g('co64'), stts = g('stts'), stsc = g('stsc');
    if (!stsz || !stco || !stts || !stsc) return null;
    const fixed = u32(b, stsz.start + 4), n = u32(b, stsz.start + 8);
    const size = new Uint32Array(n);
    for (let i = 0; i < n; i++) size[i] = fixed || u32(b, stsz.start + 12 + i * 4);
    // chunk offsets
    const nc = u32(b, stco.start + 4), big = stco.type === 'co64';
    const chunk = new Float64Array(nc);
    for (let i = 0; i < nc; i++) chunk[i] = big ? u64(b, stco.start + 8 + i * 8) : u32(b, stco.start + 8 + i * 4);
    // samples per chunk -> sample offsets
    const offset = new Float64Array(n);
    const ne = u32(b, stsc.start + 4);
    let s = 0;
    for (let e = 0; e < ne; e++) {
      const first = u32(b, stsc.start + 8 + e * 12) - 1, per = u32(b, stsc.start + 12 + e * 12);
      const last = e + 1 < ne ? u32(b, stsc.start + 8 + (e + 1) * 12) - 1 : nc;
      for (let c = first; c < last && s < n; c++) {
        let o = chunk[c];
        for (let k = 0; k < per && s < n; k++) { offset[s] = o; o += size[s]; s++; }
      }
    }
    // decode times
    const dts = new Float64Array(n), dur = new Float32Array(n);
    let t = 0;
    s = 0;
    for (let e = 0, m = u32(b, stts.start + 4); e < m; e++) {
      const cnt = u32(b, stts.start + 8 + e * 8), d = u32(b, stts.start + 12 + e * 8);
      for (let k = 0; k < cnt && s < n; k++, s++) { dts[s] = t / timescale; dur[s] = d / timescale; t += d; }
    }
    // presentation times
    const pts = new Float64Array(n);
    const ctts = g('ctts');
    if (ctts) {
      s = 0;
      for (let e = 0, m = u32(b, ctts.start + 4); e < m; e++) {
        const cnt = u32(b, ctts.start + 8 + e * 8), off = i32(b, ctts.start + 12 + e * 8) / timescale;
        for (let k = 0; k < cnt && s < n; k++, s++) pts[s] = dts[s] + off;
      }
      for (; s < n; s++) pts[s] = dts[s];
    } else pts.set(dts);
    for (let i = 0; i < n; i++) { pts[i] += shift; dts[i] += shift; }
    // key frames
    const sync = new Uint8Array(n);
    const stss = g('stss');
    if (stss) for (let e = 0, m = u32(b, stss.start + 4); e < m; e++) sync[u32(b, stss.start + 8 + e * 4) - 1] = 1;
    else sync.fill(1);
    return { n, offset, size, dts, pts, dur, sync };
  }

  /** Read the index of an MP4 / MOV file without reading the video itself. */
  DS.mp4Index = async function (file) {
    let off = 0, moov = null;
    while (off + 8 <= file.size) {
      const h = await read(file, off, 16);
      let size = u32(h, 0), head = 8;
      const t = type(h, 4);
      if (size === 1) { size = u64(h, 8); head = 16; } else if (size === 0) size = file.size - off;
      if (size < 8) break;
      if (t === 'moov') { moov = await read(file, off, size); break; }
      if (t === 'moof') throw new Error('This MP4 is "fragmented" (a screen or live recording). Long-video mode needs a normal MP4: re-save it with any video converter, or use the Kaggle long-video notebook.');
      off += size;
    }
    if (!moov) throw new Error('This file has no MP4 index. Long-video mode needs an MP4 or MOV file (use the Kaggle notebook for MKV / WebM).');
    const root = { start: 8, end: moov.length };
    const mvhd = child(moov, root, 'mvhd');
    const mts = mvhd ? (moov[mvhd.start] === 1 ? u32(moov, mvhd.start + 20) : u32(moov, mvhd.start + 12)) : 1000;
    const out = { video: null, audio: null, duration: 0 };
    for (const trak of boxes(moov, root.start, root.end).filter((x) => x.type === 'trak')) {
      const mdia = child(moov, trak, 'mdia');
      const hdlr = mdia && child(moov, mdia, 'hdlr'), mdhd = mdia && child(moov, mdia, 'mdhd');
      if (!hdlr || !mdhd) continue;
      const kind = type(moov, hdlr.start + 8);
      if (kind !== 'vide' && kind !== 'soun') continue;
      if ((kind === 'vide' && out.video) || (kind === 'soun' && out.audio)) continue;
      const v1 = moov[mdhd.start] === 1;
      const ts = u32(moov, mdhd.start + (v1 ? 20 : 12));
      // edit list: an empty edit delays the track, media_time skips its start
      let shift = 0;
      const elst = path(moov, trak, 'edts', 'elst');
      if (elst) {
        const ev = moov[elst.start] === 1, ne = u32(moov, elst.start + 4), w = ev ? 20 : 12;
        for (let e = 0; e < ne; e++) {
          const p = elst.start + 8 + e * w;
          const segDur = ev ? u64(moov, p) : u32(moov, p), mt = ev ? u64(moov, p + 8) : i32(moov, p + 4);
          if (mt === -1 || (ev && u32(moov, p + 8) === 0xffffffff)) { shift += segDur / mts; continue; }
          shift -= mt / ts;
          break;
        }
      }
      const stbl = path(moov, mdia, 'minf', 'stbl');
      const stsd = stbl && child(moov, stbl, 'stsd');
      if (!stsd) continue;
      const entry = sampleEntry(moov, stsd, kind);
      const table = sampleTable(moov, stbl, ts, shift);
      if (!entry || !table || !table.n) continue;
      let rotation = 0;
      const tkhd = child(moov, trak, 'tkhd');
      if (tkhd && kind === 'vide') {
        const m = tkhd.start + (moov[tkhd.start] === 1 ? 52 : 40);
        const a = i32(moov, m) / 65536, bb = i32(moov, m + 4) / 65536;
        rotation = ((Math.round((Math.atan2(bb, a) * 180) / Math.PI) % 360) + 360) % 360;
      }
      const end = table.pts.reduce((x, p, i) => Math.max(x, p + table.dur[i]), 0);
      out.duration = Math.max(out.duration, end);
      const track = { ...entry, ...table, timescale: ts, rotation, end };
      if (kind === 'vide') out.video = track; else out.audio = track;
    }
    if (!out.video) throw new Error('No video track found in this file.');
    return out;
  };

  /* ---------- reading sample bytes in batches ---------- */
  async function readSamples(file, tr, from, to) { // [from, to) in decode order
    const out = [];
    let i = from;
    while (i < to) {
      // one slice for a run of samples that sit next to each other in the file
      let j = i + 1;
      const base = tr.offset[i];
      let end = base + tr.size[i];
      while (j < to && tr.offset[j] === end && end - base < 8e6) { end += tr.size[j]; j++; }
      const bytes = await read(file, base, end - base);
      for (let k = i; k < j; k++) out.push(bytes.subarray(tr.offset[k] - base, tr.offset[k] - base + tr.size[k]));
      i = j;
    }
    return out;
  }
  const firstAtOrAfter = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; };

  /** Decoded sound of [a, b) seconds, at 48 kHz: { L, R, mono, duration }. */
  DS.readAudioRange = async function (file, idx, a, b, onProgress) {
    const tr = idx.audio;
    const len = Math.max(0, Math.round((b - a) * SR));
    const L = new Float32Array(len), R = new Float32Array(len);
    const res = { L, R, mono: null, duration: b - a };
    if (!tr) { res.mono = L; return res; }
    if (typeof AudioDecoder === 'undefined') throw new Error('This browser cannot decode sound by parts. Use Chrome or Edge on a computer.');
    const cfg = { codec: tr.codec, sampleRate: tr.sampleRate, numberOfChannels: tr.channels };
    if (tr.description) cfg.description = tr.description;
    let ok = false;
    try { ok = (await AudioDecoder.isConfigSupported(cfg)).supported; } catch (e) { ok = false; }
    if (!ok) throw new Error(`This browser cannot decode this video's sound (${tr.codec}). Use Chrome or Edge, or the Kaggle notebook.`);
    let err = null;
    const dec = new AudioDecoder({
      output: (d) => {
        try {
          const rate = d.sampleRate, n = d.numberOfFrames, ch = d.numberOfChannels;
          const c0 = new Float32Array(n), c1 = ch > 1 ? new Float32Array(n) : c0;
          d.copyTo(c0, { planeIndex: 0, format: 'f32-planar' });
          if (ch > 1) d.copyTo(c1, { planeIndex: 1, format: 'f32-planar' });
          const t = d.timestamp / 1e6 - a;
          // place it at 48 kHz (simple linear resample per packet)
          const j0 = Math.max(0, Math.ceil(t * SR)), j1 = Math.min(len, Math.floor((t + n / rate) * SR));
          for (let j = j0; j < j1; j++) {
            const f = (j / SR - t) * rate, k = f | 0, w = f - k, k1 = Math.min(n - 1, k + 1);
            L[j] = c0[k] * (1 - w) + c0[k1] * w;
            R[j] = c1[k] * (1 - w) + c1[k1] * w;
          }
        } finally { d.close(); }
      },
      error: (e) => (err = e),
    });
    dec.configure(cfg);
    const i0 = Math.max(0, firstAtOrAfter(tr.pts, a) - 2), i1 = Math.min(tr.n, firstAtOrAfter(tr.pts, b) + 2);
    for (let i = i0; i < i1; i += 400) {
      const end = Math.min(i1, i + 400);
      const data = await readSamples(file, tr, i, end);
      for (let k = i; k < end; k++) {
        dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(tr.pts[k] * 1e6), duration: Math.round(tr.dur[k] * 1e6), data: data[k - i] }));
      }
      while (dec.decodeQueueSize > 50) await new Promise((r) => setTimeout(r, 1));
      if (err) throw err;
      onProgress && onProgress((end - i0) / Math.max(1, i1 - i0));
    }
    await dec.flush();
    dec.close();
    if (err) throw err;
    if (tr.channels > 1) {
      const mono = new Float32Array(len);
      for (let i = 0; i < len; i++) mono[i] = (L[i] + R[i]) * 0.5;
      res.mono = mono;
    } else { res.R = L; res.mono = L; }
    return res;
  };

  /** The quietest moment within ±win seconds of t (prefers moments close to t). */
  DS.quietCut = async function (file, idx, t, win = 30) {
    const a = Math.max(0, t - win), b = Math.min(idx.duration, t + win);
    if (b - a < 2) return t;
    const { mono } = await DS.readAudioRange(file, idx, a, b);
    const F = Math.round(SR * 0.05), n = Math.floor(mono.length / F);
    const e = new Float32Array(n);
    for (let f = 0; f < n; f++) { let s = 0; for (let i = f * F; i < (f + 1) * F; i++) s += mono[i] * mono[i]; e[f] = s / F; }
    let best = t, bestScore = Infinity;
    for (let f = 4; f + 4 < n; f++) {
      let s = 0;
      for (let k = -4; k < 4; k++) s += e[f + k]; // 0.4 s around
      const at = a + (f * F) / SR;
      const score = Math.sqrt(s / 8) * (1 + Math.abs(at - t) / win);
      if (score < bestScore) { bestScore = score; best = at; }
    }
    return best;
  };

  /** Frames of [t0, t1] for DS.exportMp4. frameAt(t) uses part time (0 = t0). */
  DS.partFrames = async function (file, idx, t0, t1) {
    const tr = idx.video;
    if (typeof VideoDecoder === 'undefined') throw new Error('This browser cannot decode video by parts. Use Chrome or Edge on a computer.');
    const config = { codec: tr.codec, codedWidth: tr.width, codedHeight: tr.height };
    if (tr.description) config.description = tr.description;
    let ok = false;
    try { ok = tr.codec && (await VideoDecoder.isConfigSupported(config)).supported; } catch (e) { ok = false; }
    if (!ok) throw new Error(`This browser cannot decode this video (${tr.codec || tr.fourcc}). Use Chrome or Edge, or the Kaggle notebook.`);
    // start at the key frame before t0, stop a little after t1 (B-frames)
    let first = firstAtOrAfter(tr.dts, t0);
    first = Math.min(first, tr.n - 1);
    while (first > 0 && (!tr.sync[first] || tr.pts[first] > t0 + 1e-3)) first--;
    let last = Math.min(tr.n, firstAtOrAfter(tr.dts, t1) + 8);
    const queue = [];
    let wake = null, err = null, cur = null, next = first, flushed = false;
    const dec = new VideoDecoder({
      output: (f) => { queue.push(f); if (wake) { wake(); wake = null; } },
      error: (e) => { err = e; if (wake) { wake(); wake = null; } },
    });
    dec.configure(config);
    const feed = async () => {
      if (next >= last) {
        if (!flushed) { flushed = true; await dec.flush().catch(() => {}); }
        return false;
      }
      const end = Math.min(last, next + 16);
      const data = await readSamples(file, tr, next, end);
      for (let k = next; k < end; k++) {
        dec.decode(new EncodedVideoChunk({ type: tr.sync[k] ? 'key' : 'delta', timestamp: Math.round(tr.pts[k] * 1e6), duration: Math.round(tr.dur[k] * 1e6), data: data[k - next] }));
      }
      next = end;
      return true;
    };
    const span = tr.end - tr.pts[0];
    const fps = span > 0 ? tr.n / span : 30;
    const rot = tr.rotation;
    return {
      kind: 'fast',
      width: rot % 180 ? tr.height : tr.width,
      height: rot % 180 ? tr.width : tr.height,
      rotation: rot,
      fps: Math.min(60, Math.max(10, fps)),
      async frameAt(t) {
        const us = (t0 + t) * 1e6;
        for (;;) {
          if (err) throw err;
          while (queue.length && queue[0].timestamp <= us + 500) { if (cur) cur.close(); cur = queue.shift(); }
          if (queue.length || flushed) return cur || queue[0] || null;
          if (dec.decodeQueueSize > 12) { await new Promise((r) => { wake = r; setTimeout(r, 50); }); continue; }
          const more = await feed();
          if (more && !queue.length) await new Promise((r) => { wake = r; setTimeout(r, 30); });
        }
      },
      close() {
        if (cur) cur.close();
        for (const f of queue) f.close();
        try { dec.close(); } catch (e) { /* closed */ }
      },
    };
  };

  /** SPS/PPS (and VPS) of an avcC / hvcC box as length-prefixed NAL units. */
  function paramNals(desc, mux) {
    if (!desc || (mux !== 'avc' && mux !== 'hevc')) return null;
    const b = desc, nals = [];
    let L, o;
    if (mux === 'avc') {
      L = (b[4] & 3) + 1;
      o = 5;
      for (let k = 0, n = b[o++] & 31; k < n; k++) { const len = u16(b, o); nals.push(b.subarray(o + 2, o + 2 + len)); o += 2 + len; }
      for (let k = 0, n = b[o++]; k < n; k++) { const len = u16(b, o); nals.push(b.subarray(o + 2, o + 2 + len)); o += 2 + len; }
    } else {
      L = (b[21] & 3) + 1;
      o = 23;
      for (let a = 0, na = b[22]; a < na; a++) {
        o += 1;
        for (let k = 0, n = u16(b, o), _ = (o += 2); k < n; k++) { const len = u16(b, o); nals.push(b.subarray(o + 2, o + 2 + len)); o += 2 + len; }
      }
    }
    const out = new Uint8Array(nals.reduce((t, x) => t + L + x.length, 0));
    let p = 0;
    for (const x of nals) {
      for (let i = L - 1; i >= 0; i--) out[p + (L - 1 - i)] = (x.length >>> (8 * i)) & 255;
      out.set(x, p + L);
      p += L + x.length;
    }
    return out;
  }
  const sameBytes = (a, b) => (!a && !b) || (a && b && a.length === b.length && a.every((x, i) => x === b[i]));

  /**
   * Join part MP4s (all made by Dub Studio, same settings) into one MP4,
   * copying the coded video and sound: no re-encoding. writable: a
   * FileSystemWritableFileStream. Returns the start time of every part.
   */
  DS.joinParts = async function (files, writable, onProgress, signal) {
    const idxs = [];
    for (const f of files) idxs.push(await DS.mp4Index(f));
    const v0 = idxs[0].video, a0 = idxs.find((x) => x.audio) && idxs.find((x) => x.audio).audio;
    for (const x of idxs) {
      if (x.video.codec !== v0.codec || x.video.width !== v0.width || x.video.height !== v0.height) throw new Error('The parts were made with different video settings (size or format). Export every part with the same settings, then join.');
    }
    if (!v0.mux) throw new Error('Unknown video format in the parts.');
    const target = new Mp4Muxer.FileSystemWritableFileStreamTarget(writable);
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: v0.mux, width: v0.width, height: v0.height },
      audio: a0 && a0.mux ? { codec: a0.mux, numberOfChannels: a0.channels, sampleRate: a0.sampleRate } : undefined,
      fastStart: false,
      firstTimestampBehavior: 'offset',
    });
    const total = idxs.reduce((n, x) => n + x.video.n + (x.audio ? x.audio.n : 0), 0);
    let done = 0, offset = 0, firstV = true, firstA = true;
    const starts = [];
    for (let p = 0; p < files.length; p++) {
      const x = idxs[p];
      starts.push(offset);
      const v = x.video, a = a0 && a0.mux ? x.audio : null;
      // each part starts at its own earliest time (sound can start a little before 0)
      let base = Infinity;
      for (let k = 0; k < Math.min(v.n, 16); k++) base = Math.min(base, v.pts[k]);
      if (a && a.n) base = Math.min(base, a.pts[0]);
      const shift = offset - base;
      // a part encoded with other settings: give the decoder its settings in its first key frame
      const inband = p > 0 && !sameBytes(v.description, v0.description) ? paramNals(v.description, v.mux) : null;
      let needParams = !!inband;
      // write video and sound in time order, in batches
      let iv = 0, ia = 0;
      while (iv < v.n || (a && ia < a.n)) {
        if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const takeVideo = !a || ia >= a.n || (iv < v.n && v.dts[iv] <= a.dts[ia]);
        if (takeVideo) {
          const end = Math.min(v.n, iv + 60);
          const data = await readSamples(files[p], v, iv, end);
          for (let k = iv; k < end; k++) {
            const meta = firstV ? { decoderConfig: { codec: v.codec, codedWidth: v.width, codedHeight: v.height, description: v.description } } : undefined;
            firstV = false;
            const pts = (v.pts[k] + shift) * 1e6;
            let bytes = data[k - iv];
            if (needParams && v.sync[k]) {
              const withParams = new Uint8Array(inband.length + bytes.length);
              withParams.set(inband, 0);
              withParams.set(bytes, inband.length);
              bytes = withParams;
              needParams = false;
            }
            muxer.addVideoChunkRaw(bytes, v.sync[k] ? 'key' : 'delta', pts, v.dur[k] * 1e6, meta, (v.pts[k] - v.dts[k]) * 1e6);
          }
          done += end - iv;
          iv = end;
        } else {
          const end = Math.min(a.n, ia + 200);
          const data = await readSamples(files[p], a, ia, end);
          for (let k = ia; k < end; k++) {
            const meta = firstA ? { decoderConfig: { codec: a.codec, numberOfChannels: a.channels, sampleRate: a.sampleRate, description: a.description } } : undefined;
            firstA = false;
            muxer.addAudioChunkRaw(data[k - ia], 'key', (a.pts[k] + shift) * 1e6, a.dur[k] * 1e6, meta);
          }
          done += end - ia;
          ia = end;
        }
        onProgress && onProgress(done / total, `Joining part ${p + 1} of ${files.length}…`);
      }
      offset += Math.max(v.end, a ? a.end : 0) - base;
    }
    muxer.finalize();
    await writable.close();
    return starts;
  };
})();
