/*
 * audio.js — decodes the voiceover, finds the pauses between sentences, and
 * places every panel change on a pause so each panel stays up while its part
 * of the narration plays. Also mixes background music with ducking.
 *
 * Memory: the voiceover is kept as 16-bit mono (≈345 MB per hour) and may be
 * uploaded in several parts, which are joined in file-name order.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  MS.SAMPLE_RATE = 48000;
  const FRAME = 0.01; // 10 ms analysis frames
  MS.FRAME = FRAME;

  let decodeCtx = null;
  async function decodeFile(file) {
    if (!decodeCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      decodeCtx = new AC({ sampleRate: MS.SAMPLE_RATE });
    }
    let buf = await file.arrayBuffer();
    try {
      return await decodeCtx.decodeAudioData(buf);
    } catch (e) {
      const big = buf.byteLength > 150e6;
      throw new Error(
        big
          ? `Could not decode ${file.name} (file too large for the browser). Split it into parts of up to ~1 hour and upload them together.`
          : `Could not decode ${file.name}.`
      );
    } finally {
      buf = null;
    }
  }

  const toI16 = (v) => (v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767));

  const naturalCompare = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

  /**
   * Decode one or more voiceover files into a single mono 16-bit track.
   * Returns { data: Int16Array, sampleRate, length, duration, parts: [{name, file, offset, duration}] }
   */
  MS.decodeVoiceFiles = async function (fileList, onProgress) {
    const files = [...fileList].sort(naturalCompare);
    const chunks = [];
    const parts = [];
    let length = 0;
    for (let i = 0; i < files.length; i++) {
      if (onProgress) onProgress(i, files.length, files[i].name);
      const ab = await decodeFile(files[i]);
      const n = ab.length, ch = ab.numberOfChannels;
      const out = new Int16Array(n);
      const c0 = ab.getChannelData(0);
      const c1 = ch > 1 ? ab.getChannelData(1) : null;
      if (c1) for (let k = 0; k < n; k++) out[k] = toI16((c0[k] + c1[k]) * 0.5);
      else for (let k = 0; k < n; k++) out[k] = toI16(c0[k]);
      parts.push({ name: files[i].name, file: files[i], offset: length / MS.SAMPLE_RATE, duration: n / MS.SAMPLE_RATE });
      chunks.push(out);
      length += n;
    }
    let data;
    if (chunks.length === 1) data = chunks[0];
    else {
      data = new Int16Array(length);
      let off = 0;
      for (let i = 0; i < chunks.length; i++) { data.set(chunks[i], off); off += chunks[i].length; chunks[i] = null; }
    }
    return { data, sampleRate: MS.SAMPLE_RATE, length, duration: length / MS.SAMPLE_RATE, parts };
  };

  /** Background music as 16-bit stereo. */
  MS.decodeMusic = async function (file) {
    const ab = await decodeFile(file);
    const n = ab.length;
    const c0 = ab.getChannelData(0), c1 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : c0;
    const L = new Int16Array(n), R = new Int16Array(n);
    for (let k = 0; k < n; k++) { L[k] = toI16(c0[k]); R[k] = toI16(c1[k]); }
    return { type: 'file', L, R, length: n, duration: n / MS.SAMPLE_RATE };
  };

  /** RMS energy (dB) per 10 ms frame, plus peaks for the waveform. */
  MS.analyzeVoice = function (voice) {
    const hop = Math.round(voice.sampleRate * FRAME);
    const d = voice.data;
    const frames = Math.ceil(voice.length / hop);
    const db = new Float32Array(frames);
    const peak = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const a = f * hop, b = Math.min(voice.length, a + hop);
      let sum = 0, pk = 0;
      for (let i = a; i < b; i++) {
        const v = d[i] / 32768;
        sum += v * v;
        const av = v < 0 ? -v : v;
        if (av > pk) pk = av;
      }
      db[f] = 10 * Math.log10(sum / Math.max(1, b - a) + 1e-10);
      peak[f] = pk;
    }
    return { db, peak, frames, duration: voice.duration };
  };

  const pct = (arr, q) => {
    const a = Float32Array.from(arr).sort();
    return a[Math.min(a.length - 1, Math.floor(q * a.length))];
  };

  /**
   * Find pauses. sensitivity 0..1 (higher = more pauses found).
   * Returns { pauses:[{start,end,mid,len}], speech: Uint8Array per frame, speechStart, speechEnd }
   */
  MS.findPauses = function (va, sensitivity = 0.5, minPause = 0.16) {
    const floor = pct(va.db, 0.08);
    const loud = pct(va.db, 0.92);
    const thr = floor + (loud - floor) * (0.18 + 0.3 * sensitivity);
    const speech = new Uint8Array(va.frames);
    for (let f = 0; f < va.frames; f++) speech[f] = va.db[f] > thr ? 1 : 0;
    // close tiny speech gaps (< 60 ms) and drop tiny blips (< 40 ms)
    fillRuns(speech, 0, 6, 1);
    fillRuns(speech, 1, 4, 0);
    const pauses = [];
    let speechStart = -1, speechEnd = 0;
    for (let f = 0; f < va.frames; ) {
      if (speech[f]) {
        if (speechStart < 0) speechStart = f;
        speechEnd = f + 1;
        f++;
        continue;
      }
      let e = f;
      while (e < va.frames && !speech[e]) e++;
      const len = (e - f) * FRAME;
      if (len >= minPause && f > 0 && e < va.frames)
        pauses.push({ start: f * FRAME, end: e * FRAME, mid: ((f + e) / 2) * FRAME, len });
      f = e;
    }
    return {
      pauses,
      speech,
      speechStart: Math.max(0, speechStart) * FRAME,
      speechEnd: speechEnd * FRAME,
    };
  };

  function fillRuns(arr, value, maxLen, replace) {
    for (let i = 0; i < arr.length; ) {
      if (arr[i] !== value) { i++; continue; }
      let e = i;
      while (e < arr.length && arr[e] === value) e++;
      if (e - i <= maxLen && i > 0 && e < arr.length) for (let k = i; k < e; k++) arr[k] = replace;
      i = e;
    }
  }

  /**
   * Choose N-1 cut times for N panels so that
   *  - each panel's share of time follows its weight, and
   *  - cuts land on pauses (longer pause = better).
   * Banded dynamic programming over candidate cut points: each cut only looks
   * at candidates near its target, so memory stays small even for hours.
   * opts.pausePriority 0..1, opts.minDur seconds, opts.endPad seconds.
   * Returns durations array.
   */
  MS.syncToVoice = function (weights, total, pa, opts = {}) {
    const N = weights.length;
    if (N === 0) return [];
    const endPad = opts.endPad ?? 0.8;
    const end = total + endPad;
    if (N === 1) return [end];
    const lambda = 0.15 + 2.2 * (opts.pausePriority ?? 0.6);
    const avg = total / N;
    const minDur = Math.min(opts.minDur ?? 1.0, avg * 0.45);

    // candidates: pause midpoints (score by length) + a fine grid (score 0)
    const cands = [];
    for (const p of pa.pauses) cands.push({ t: p.mid, score: Math.min(1, p.len / 0.6) });
    const grid = Math.max(0.1, Math.min(0.5, avg / 6));
    for (let t = grid; t < total; t += grid) cands.push({ t, score: 0 });
    cands.sort((a, b) => a.t - b.t);
    const C = cands.length;

    // Targets. Either given (e.g. from speech recognition), or from the
    // cumulative weights measured in SPEAKING time, not clock time: the k-th
    // panel change falls where the narrator has spoken the first k panels'
    // share of all speech (pauses don't count), i.e. at the pause after it.
    const s0 = Math.min(pa.speechStart, total * 0.2), s1 = Math.max(pa.speechEnd, total * 0.8);
    const wsum = weights.reduce((a, b) => a + b, 0);
    const targets = new Float64Array(N - 1);
    if (opts.targets && opts.targets.length === N - 1) {
      for (let k = 0; k < N - 1; k++) targets[k] = opts.targets[k];
    } else if (pa.speech && pa.speech.length) {
      const sp = pa.speech;
      let totalSpeech = 0;
      for (let f = 0; f < sp.length; f++) totalSpeech += sp[f];
      let acc = 0, f = 0, spoken = 0;
      for (let k = 0; k < N - 1; k++) {
        acc += weights[k];
        const want = (totalSpeech * acc) / wsum;
        while (f < sp.length && spoken + sp[f] <= want) { spoken += sp[f]; f++; }
        // f is the frame where the share is reached; move to the end of that word / into the pause
        targets[k] = Math.min(total, f * FRAME);
      }
    } else {
      let acc = 0;
      for (let k = 0; k < N - 1; k++) {
        acc += weights[k];
        targets[k] = s0 + (s1 - s0) * (acc / wsum);
      }
    }

    // candidate window [lo, hi) for each cut
    const band = Math.max(avg * 5, 12);
    const lo = new Int32Array(N - 1), hi = new Int32Array(N - 1);
    for (let k = 0, a = 0, b = 0; k < N - 1; k++) {
      while (a < C && cands[a].t < targets[k] - band) a++;
      if (b < a) b = a;
      while (b < C && cands[b].t <= targets[k] + band) b++;
      lo[k] = a; hi[k] = b;
    }

    const INF = 1e18;
    const cost = (k, j) => {
      const d = (cands[j].t - targets[k]) / avg;
      return d * d + lambda * (1 - cands[j].score);
    };
    const backs = new Array(N - 1);
    let dp = new Float64Array(hi[0] - lo[0]);
    for (let j = lo[0]; j < hi[0]; j++) dp[j - lo[0]] = cands[j].t >= minDur ? cost(0, j) : INF;
    for (let k = 1; k < N - 1; k++) {
      const nd = new Float64Array(hi[k] - lo[k]).fill(INF);
      const bk = new Int32Array(hi[k] - lo[k]).fill(-1);
      let ptr = lo[k - 1], bestV = INF, bestJ = -1;
      for (let j = lo[k]; j < hi[k]; j++) {
        while (ptr < hi[k - 1] && cands[ptr].t <= cands[j].t - minDur) {
          const v = dp[ptr - lo[k - 1]];
          if (v < bestV) { bestV = v; bestJ = ptr; }
          ptr++;
        }
        if (bestJ >= 0 && bestV < INF) {
          nd[j - lo[k]] = bestV + cost(k, j);
          bk[j - lo[k]] = bestJ;
        }
      }
      backs[k] = bk;
      dp = nd;
    }
    const K = N - 2;
    let bestJ = -1, bestV = INF;
    for (let j = lo[K]; j < hi[K]; j++) {
      const v = dp[j - lo[K]];
      if (v < bestV && end - cands[j].t >= minDur) { bestV = v; bestJ = j; }
    }

    let cuts;
    if (bestJ < 0) {
      // not enough room: plain proportional split
      cuts = Array.from(targets, (t) => (t * end) / Math.max(end, s1));
    } else {
      cuts = new Array(N - 1);
      let j = bestJ;
      for (let k = K; k >= 0; k--) {
        cuts[k] = cands[j].t;
        if (k > 0) j = backs[k][j - lo[k]];
      }
    }
    const durs = [];
    let prev = 0;
    for (const c of cuts) { durs.push(c - prev); prev = c; }
    durs.push(end - prev);
    return durs;
  };

  /** Durations without voiceover: base seconds scaled by weight. */
  MS.durationsFromWeights = function (weights, base) {
    const mean = weights.reduce((a, b) => a + b, 0) / Math.max(1, weights.length);
    return weights.map((w) => Math.max(0.8, (base * w) / mean));
  };

  /** Music gain per 10 ms frame, ducked while the narrator speaks. */
  MS.duckEnvelope = function (pa, frames, volume, duckTo = 0.3) {
    const env = new Float32Array(frames);
    let g = volume;
    const atk = 1 - Math.exp(-FRAME / 0.06), rel = 1 - Math.exp(-FRAME / 0.4);
    // look ahead a little so music dips just before the voice starts
    const ahead = 8;
    for (let f = 0; f < frames; f++) {
      let talking = 0;
      if (pa && pa.speech) for (let k = 0; k <= ahead && f + k < pa.speech.length; k++) talking |= pa.speech[f + k];
      const target = talking ? volume * duckTo : volume;
      g += (target - g) * (target < g ? atk : rel);
      env[f] = g;
    }
    return env;
  };

  /**
   * Generator: yields [left, right, offsetSamples] of the final mix:
   * voice + ducked music (uploaded file or automatic soundtrack).
   */
  MS.mixChunks = function* ({ voice, music, envelope, sfx, totalSec, chunk = 48000 }) {
    const sr = MS.SAMPLE_RATE;
    const total = Math.ceil(totalSec * sr);
    const V = voice ? voice.data : null;
    const X = sfx ? sfx.data : null; // sound effects, mono
    const hop = Math.round(sr * FRAME);
    const k = 1 / 32768;
    const auto = music && music.type === 'auto' && music.sections.length ? music : null;
    const file = music && !auto && music.L ? music : null;
    const autoState = { k: 0 };
    for (let off = 0; off < total; off += chunk) {
      const n = Math.min(chunk, total - off);
      const L = new Float32Array(n), R = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const s = off + i;
        let l = 0, r = 0;
        if (V && s < V.length) l = r = V[s] * k;
        if (X && s < X.length) { l += X[s] * k; r += X[s] * k; }
        if (file || auto) {
          const g = envelope ? envelope[Math.min(envelope.length - 1, Math.floor(s / hop))] : 0.3;
          if (file) {
            const ms = s % file.length;
            l += file.L[ms] * k * g;
            r += file.R[ms] * k * g;
          } else {
            const [ml, mr] = MS.autoMusicSample(auto, s, autoState);
            l += ml * k * g;
            r += mr * k * g;
          }
        }
        L[i] = l;
        R[i] = r;
      }
      for (let i = 0; i < n; i++) {
        L[i] = L[i] > 1 ? 1 : L[i] < -1 ? -1 : L[i];
        R[i] = R[i] > 1 ? 1 : R[i] < -1 ? -1 : R[i];
      }
      yield [L, R, off];
    }
  };
})();
