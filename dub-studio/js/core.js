/*
 * core.js — the parts of Dub Studio that do not touch the page:
 *  - SRT read / write
 *  - finding speech by loudness (for editing without a transcript)
 *  - filler-word detection ("um", "uh", …)
 *  - the edit plan: which parts of the video are kept, how long each part
 *    lasts in the new video, where each dubbed line goes and how much it is
 *    sped up so it fits
 *  - pitch-preserving speed-up (WSOLA) for dubbed lines
 *  - the final audio mix
 * Works in the browser (window.DS) and in Node (module.exports) for tests.
 */
(function (root) {
  const DS = (root.DS = root.DS || {});
  const SR = (DS.SR = 48000);

  /* ---------------- SRT ---------------- */
  const ts = (s) => {
    const m = String(s).trim().match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/);
    if (!m) return NaN;
    return (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]);
  };
  DS.parseSrt = function (text) {
    const out = [];
    const blocks = String(text).replace(/\r/g, '').replace(/^WEBVTT[^\n]*\n/, '').split(/\n\s*\n/);
    for (const b of blocks) {
      const lines = b.split('\n').map((x) => x.trim()).filter(Boolean);
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, z] = lines[i].split('-->');
      const start = ts(a), end = ts(z);
      const t = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (isFinite(start) && isFinite(end) && end > start && t) out.push({ start, end, text: t });
    }
    return out.sort((x, y) => x.start - y.start);
  };
  const stamp = (s) => {
    s = Math.max(0, s);
    const ms = Math.round(s * 1000);
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), x = Math.floor((ms % 60000) / 1000), r = ms % 1000;
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(h)}:${p(m)}:${p(x)},${p(r, 3)}`;
  };
  /** items: [{start, end, text}] */
  DS.toSrt = (items) =>
    items.filter((x) => x.text && x.end > x.start).map((x, i) => `${i + 1}\n${stamp(x.start)} --> ${stamp(x.end)}\n${x.text.trim()}\n`).join('\n');

  /* ---------------- speech by loudness ---------------- */
  /**
   * Speech parts of a mono signal, found by loudness (no words).
   * Returns [{start, end, text: ''}].
   */
  DS.speechFromLoudness = function (mono, sr, o = {}) {
    const hop = Math.round(sr * 0.02);
    const n = Math.floor(mono.length / hop);
    if (!n) return [];
    const db = new Float32Array(n);
    for (let f = 0; f < n; f++) {
      let e = 0;
      const a = f * hop;
      for (let i = 0; i < hop; i++) { const v = mono[a + i]; e += v * v; }
      db[f] = 10 * Math.log10(e / hop + 1e-10);
    }
    const sorted = Array.from(db).sort((x, y) => x - y);
    const floor = sorted[Math.floor(n * 0.1)], peak = sorted[Math.floor(n * 0.95)];
    const sens = o.sensitivity == null ? 0.5 : o.sensitivity; // 0 = only loud parts, 1 = almost everything
    const thr = Math.max(floor + 6, peak - 18 - 24 * sens);
    const minSilence = o.minSilence || 0.3, minSpeech = o.minSpeech || 0.12, pad = o.pad == null ? 0.06 : o.pad;
    let runs = [];
    let s = -1;
    for (let f = 0; f <= n; f++) {
      const on = f < n && db[f] > thr;
      if (on && s < 0) s = f;
      if (!on && s >= 0) { runs.push([s * 0.02, f * 0.02]); s = -1; }
    }
    // join runs split by short silences
    const joined = [];
    for (const r of runs) {
      const last = joined[joined.length - 1];
      if (last && r[0] - last[1] < minSilence) last[1] = r[1];
      else joined.push(r.slice());
    }
    const dur = mono.length / sr;
    return joined
      .filter((r) => r[1] - r[0] >= minSpeech)
      .map((r) => ({ start: Math.max(0, r[0] - pad), end: Math.min(dur, r[1] + pad), text: '' }));
  };

  /* ---------------- filler words ---------------- */
  const FILLER = /^(?:u+m+|u+h+m*|e+r+m+|e+r+|a+h+|h+m+|m+h*m+|u+h+ h+u+h+|like|you know|matlab|haan+|hmm+|acha+|um+ um+)$/i;
  DS.isFiller = (text) => {
    const t = String(text || '').toLowerCase().replace(/[\s.,!?…\-–—"'()[\]]+/g, ' ').trim();
    return !t || FILLER.test(t) || /^\[(music|applause|laughter|silence|noise|blank_audio)\]$/i.test(String(text).trim()) || /^[\s.♪*-]+$/.test(String(text));
  };

  /* ---------------- the edit plan ---------------- */
  /**
   * segs:  [{start, end, text, dub, clipLen, skip}]  (clipLen = seconds of the dubbed clip, 0 = none)
   * dur:   length of the source video in seconds
   * o: {
   *   cutSilence:   shorten pauses between lines,
   *   keepGap:      longest pause kept (s),
   *   cutFillers:   remove lines that are only "um", "uh", …,
   *   cutSkipped:   remove lines marked skip,
   *   maxSpeed:     fastest a dubbed line may be sped up,
   * }
   * Returns { pieces, places, total }:
   *   pieces: [{src0, src1, out0, out1, kind: 'gap'|'speech', seg}] in order. Video
   *           time in a piece runs from src0 to src1 while the new video runs from
   *           out0 to out1 (slower than normal when a dubbed line needs more room).
   *   places: [{seg, out0, out1, speed}] where each dubbed clip is played.
   */
  DS.plan = function (segs, dur, o = {}) {
    const keepGap = o.keepGap == null ? 0.35 : o.keepGap;
    const maxSpeed = Math.max(1, o.maxSpeed || 1.3);
    // lines that stay, in order, without overlaps
    const all = segs
      .map((s, i) => ({ s, i, a: Math.max(0, Math.min(dur, s.start)), b: Math.max(0, Math.min(dur, s.end)) }))
      .filter((x) => x.b - x.a > 0.01)
      .sort((x, y) => x.a - y.a);
    const cut = [];
    const keep = [];
    for (const x of all) {
      const drop = (o.cutFillers && DS.isFiller(x.s.text) && x.s.text !== '') || (o.cutSkipped && x.s.skip);
      (drop ? cut : keep).push(x);
    }
    let prevEnd = 0;
    for (const x of keep) {
      if (x.a < prevEnd) x.a = prevEnd;
      if (x.b <= x.a) x.dead = true;
      else prevEnd = x.b;
    }
    const lines = keep.filter((x) => !x.dead);

    // the gap before line k (k = lines.length: after the last line), as kept pieces
    const gapParts = (k) => {
      const a = k === 0 ? 0 : lines[k - 1].b;
      const b = k === lines.length ? dur : lines[k].a;
      if (b - a < 0.005) return [];
      // take out removed lines (fillers, skipped)
      let parts = [[a, b]];
      for (const c of cut) {
        const next = [];
        for (const [p, q] of parts) {
          if (c.b <= p || c.a >= q) { next.push([p, q]); continue; }
          if (c.a > p) next.push([p, c.a]);
          if (c.b < q) next.push([c.b, q]);
        }
        parts = next;
      }
      if (!o.cutSilence) return parts.filter(([p, q]) => q - p > 0.005);
      const half = keepGap / 2;
      const out = [];
      parts.forEach(([p, q], j) => {
        const first = j === 0 && k > 0, last = j === parts.length - 1 && k < lines.length;
        // keep a little air after the previous line and before the next one
        const want = (first ? half : 0) + (last ? half : 0);
        if (q - p <= want + 0.02) { out.push([p, q]); return; }
        if (first && half > 0) out.push([p, p + half]);
        if (last && half > 0) out.push([q - half, q]);
      });
      return out.filter(([p, q]) => q - p > 0.005);
    };

    const pieces = [];
    const places = [];
    let out = 0;
    const add = (src0, src1, len, kind, seg) => {
      if (len <= 0.0005) return;
      pieces.push({ src0, src1, out0: out, out1: out + len, kind, seg });
      out += len;
    };
    const gaps = [];
    for (let k = 0; k <= lines.length; k++) gaps.push(gapParts(k));
    const glen = (k) => gaps[k].reduce((t, [p, q]) => t + q - p, 0);

    for (let k = 0; k <= lines.length; k++) {
      for (const [p, q] of gaps[k]) add(p, q, q - p, 'gap', null);
      if (k === lines.length) break;
      const x = lines[k], s = x.s;
      const L = x.b - x.a;
      const d = s.clipLen || 0;
      let len = L, speed = 1;
      if (d > 0) {
        // the dubbed line may run on into the pause after it
        const after = glen(k + 1);
        const avail = L + after;
        speed = Math.min(maxSpeed, Math.max(1, d / avail));
        const need = d / speed;
        len = Math.max(L, need - after);
        places.push({ seg: s, index: x.i, out0: out, out1: out + need, speed });
      }
      add(x.a, x.b, len, 'speech', s);
    }
    return { pieces, places, total: out };
  };

  /** Video time for a time in the new video (pieces from DS.plan). */
  DS.srcTime = function (pieces, t, hint = { k: 0 }) {
    let k = Math.min(hint.k || 0, pieces.length - 1);
    if (k < 0) return 0;
    while (k > 0 && t < pieces[k].out0) k--;
    while (k < pieces.length - 1 && t >= pieces[k].out1) k++;
    hint.k = k;
    const p = pieces[k];
    const f = (t - p.out0) / (p.out1 - p.out0 || 1);
    return { src: p.src0 + Math.max(0, Math.min(1, f)) * (p.src1 - p.src0), piece: p, k };
  };

  /* ---------------- pitch-preserving speed-up (WSOLA) ---------------- */
  DS.stretch = function (x, speed, sr = SR) {
    if (!x || x.length < 8 || Math.abs(speed - 1) < 0.01) return x;
    const N = Math.round(sr * 0.032) & ~1, Hs = N >> 1, Ha = Hs * speed;
    const tol = Math.round(sr * 0.008);
    const D = 4; // search on every 4th sample
    const w = new Float32Array(N);
    for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    const outLen = Math.ceil(x.length / speed);
    const out = new Float32Array(outLen + N), norm = new Float32Array(outLen + N);
    const at = (i) => (i >= 0 && i < x.length ? x[i] : 0);
    let prev = 0;
    for (let k = 0; ; k++) {
      const syn = k * Hs;
      if (syn >= outLen) break;
      let pos;
      if (k === 0) pos = 0;
      else {
        const nominal = Math.round(k * Ha), nat = prev + Hs;
        let best = nominal, bestC = -Infinity;
        for (let d = -tol; d <= tol; d += D) {
          const c0 = nominal + d;
          if (c0 < 0) continue;
          let c = 0;
          for (let i = 0; i < N; i += D * 2) c += at(c0 + i) * at(nat + i);
          if (c > bestC) { bestC = c; best = c0; }
        }
        pos = best;
      }
      for (let i = 0; i < N; i++) { out[syn + i] += at(pos + i) * w[i]; norm[syn + i] += w[i]; }
      prev = pos;
    }
    const res = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) res[i] = norm[i] > 1e-3 ? out[i] / norm[i] : out[i];
    return res;
  };

  /** Make a clip about as loud as the others (RMS ~ -20 dBFS, peaks below 0.95). */
  DS.normalize = function (x, target = 0.1) {
    let e = 0, pk = 0, n = 0;
    for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > 0.01) { e += v * v; n++; } if (v > pk) pk = v; }
    if (!n || !pk) return x;
    const g = Math.min(target / Math.sqrt(e / n), 0.95 / pk, 8);
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = x[i] * g;
    return y;
  };

  /** Trim near-silence at both ends of a clip (keeps a few ms). */
  DS.trim = function (x, sr = SR) {
    const thr = 0.012;
    let s = 0, e = x.length;
    while (s < e && Math.abs(x[s]) < thr) s++;
    while (e > s && Math.abs(x[e - 1]) < thr) e--;
    s = Math.max(0, s - Math.round(sr * 0.02));
    e = Math.min(x.length, e + Math.round(sr * 0.06));
    return x.slice(s, e);
  };

  /* ---------------- the final audio ---------------- */
  /**
   * orig:  {L, R} Float32 at SR (R may equal L)
   * plan:  from DS.plan
   * clips: Map seg -> Float32 (dubbed clip, not yet sped up)
   * o: { origGain (under the dub), gapGain (between lines), dubGain }
   * Returns {L, R}.
   */
  DS.mix = function (orig, plan, clips, o = {}) {
    const total = Math.ceil(plan.total * SR);
    const L = new Float32Array(total), R = new Float32Array(total);
    const dubbing = clips && clips.size > 0;
    const og = o.origGain == null ? (dubbing ? 0.1 : 1) : o.origGain;
    const gg = o.gapGain == null ? og : o.gapGain;
    const fade = Math.round(SR * 0.012);
    if (orig && (og > 0 || gg > 0)) {
      for (const p of plan.pieces) {
        const g = p.kind === 'gap' ? gg : og;
        if (g <= 0) continue;
        const o0 = Math.round(p.out0 * SR), o1 = Math.min(total, Math.round(p.out1 * SR));
        const n = o1 - o0;
        if (n <= 0) continue;
        const step = ((p.src1 - p.src0) * SR) / n;
        const s0 = p.src0 * SR;
        const len = orig.L.length;
        for (let i = 0; i < n; i++) {
          const f = s0 + i * step, j = f | 0, t = f - j;
          if (j + 1 >= len) break;
          const env = g * Math.min(1, i / fade, (n - i) / fade);
          L[o0 + i] += (orig.L[j] * (1 - t) + orig.L[j + 1] * t) * env;
          R[o0 + i] += (orig.R[j] * (1 - t) + orig.R[j + 1] * t) * env;
        }
      }
    }
    if (dubbing) {
      const dg = o.dubGain == null ? 1 : o.dubGain;
      for (const pl of plan.places) {
        const c = clips.get(pl.seg);
        if (!c) continue;
        const y = DS.stretch(c, pl.speed);
        const o0 = Math.round(pl.out0 * SR);
        for (let i = 0; i < y.length && o0 + i < total; i++) { L[o0 + i] += y[i] * dg; R[o0 + i] += y[i] * dg; }
      }
    }
    // soft limiter
    for (let i = 0; i < total; i++) {
      const l = L[i], r = R[i];
      L[i] = l > 0.95 || l < -0.95 ? Math.tanh(l) : l;
      R[i] = r > 0.95 || r < -0.95 ? Math.tanh(r) : r;
    }
    return { L, R };
  };

  /** 16-bit WAV bytes from Float32 channels. */
  DS.wav = function (chs, sr = SR) {
    const n = chs[0].length, c = chs.length;
    const buf = new ArrayBuffer(44 + n * c * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * c * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true); v.setUint32(24, sr, true);
    v.setUint32(28, sr * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * c * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) { const s = Math.max(-1, Math.min(1, chs[k][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
    return buf;
  };

  /** Linear resample (used to make 16 kHz audio for speech recognition). */
  DS.resample = function (x, from, to) {
    if (from === to) return x;
    const n = Math.floor((x.length * to) / from), y = new Float32Array(n), r = from / to;
    for (let i = 0; i < n; i++) { const f = i * r, j = f | 0, t = f - j; y[i] = (x[j] || 0) * (1 - t) + (x[j + 1] || 0) * t; }
    return y;
  };

  /**
   * Split long audio into pieces of at most maxSec, cutting at the quietest
   * moment near each limit. Returns [[startSample, endSample]].
   */
  DS.splitAtQuiet = function (x, sr, maxSec) {
    const out = [];
    const max = Math.round(maxSec * sr), look = Math.round(Math.min(maxSec * 0.25, 5) * sr), win = Math.round(sr * 0.05);
    let a = 0;
    while (x.length - a > max) {
      let best = a + max, bestE = Infinity;
      for (let c = a + max - look; c + win <= a + max; c += win) {
        let e = 0;
        for (let i = 0; i < win; i++) e += x[c + i] * x[c + i];
        if (e < bestE) { bestE = e; best = c + (win >> 1); }
      }
      out.push([a, best]);
      a = best;
    }
    out.push([a, x.length]);
    return out;
  };

  /** Subtitle chunks for one line: short pieces timed by length. */
  DS.captionChunks = function (text, t0, t1, maxWords = 7) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const n = Math.ceil(words.length / maxWords), per = Math.ceil(words.length / n);
    const parts = [];
    for (let i = 0; i < words.length; i += per) parts.push(words.slice(i, i + per).join(' '));
    const total = parts.reduce((a, p) => a + p.length, 0) || 1;
    let t = t0;
    return parts.map((p) => { const d = ((t1 - t0) * p.length) / total; const c = { text: p, start: t, end: t + d }; t += d; return c; });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = DS;
})(typeof window !== 'undefined' ? window : globalThis);
