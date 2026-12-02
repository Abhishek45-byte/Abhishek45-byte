/*
 * audio.js — decodes the voiceover, finds the pauses between sentences, and
 * places every panel change on a pause so each panel stays up while its part
 * of the narration plays. Also mixes background music with ducking.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  MS.SAMPLE_RATE = 48000;

  let decodeCtx = null;
  MS.decodeAudio = async function (file) {
    if (!decodeCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      decodeCtx = new AC({ sampleRate: MS.SAMPLE_RATE });
    }
    const buf = await file.arrayBuffer();
    return await decodeCtx.decodeAudioData(buf);
  };

  const FRAME = 0.01; // 10 ms analysis frames

  /** RMS energy (dB) per 10 ms frame, plus peaks for the waveform. */
  MS.analyzeVoice = function (buffer) {
    const sr = buffer.sampleRate;
    const hop = Math.round(sr * FRAME);
    const frames = Math.ceil(buffer.length / hop);
    const chans = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
    const db = new Float32Array(frames);
    const peak = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const a = f * hop, b = Math.min(buffer.length, a + hop);
      let sum = 0, pk = 0;
      for (let i = a; i < b; i++) {
        let v = 0;
        for (const ch of chans) v += ch[i];
        v /= chans.length;
        sum += v * v;
        const av = Math.abs(v);
        if (av > pk) pk = av;
      }
      db[f] = 10 * Math.log10(sum / Math.max(1, b - a) + 1e-10);
      peak[f] = pk;
    }
    return { db, peak, frames, duration: buffer.duration };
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
   * Dynamic programming over candidate cut points.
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

    // targets from cumulative weights over the speech region
    const s0 = Math.min(pa.speechStart, total * 0.2), s1 = Math.max(pa.speechEnd, total * 0.8);
    const wsum = weights.reduce((a, b) => a + b, 0);
    const targets = [];
    let acc = 0;
    for (let k = 0; k < N - 1; k++) {
      acc += weights[k];
      targets.push(s0 + (s1 - s0) * (acc / wsum));
    }

    const INF = 1e18;
    let dp = new Float64Array(C).fill(INF);
    const back = new Int32Array((N - 1) * C).fill(-1);
    const cost = (k, j) => {
      const d = (cands[j].t - targets[k]) / avg;
      return d * d + lambda * (1 - cands[j].score);
    };
    for (let j = 0; j < C; j++) if (cands[j].t >= minDur) dp[j] = cost(0, j);
    for (let k = 1; k < N - 1; k++) {
      const nd = new Float64Array(C).fill(INF);
      let ptr = 0, bestV = INF, bestJ = -1;
      for (let j = 0; j < C; j++) {
        while (ptr < j && cands[ptr].t <= cands[j].t - minDur) {
          if (dp[ptr] < bestV) { bestV = dp[ptr]; bestJ = ptr; }
          ptr++;
        }
        if (bestJ >= 0) {
          nd[j] = bestV + cost(k, j);
          back[k * C + j] = bestJ;
        }
      }
      dp = nd;
    }
    let bestJ = -1, bestV = INF;
    for (let j = 0; j < C; j++)
      if (dp[j] < bestV && end - cands[j].t >= minDur) { bestV = dp[j]; bestJ = j; }

    let cuts;
    if (bestJ < 0) {
      // not enough room: plain proportional split
      cuts = targets.map((t, k) => (t * end) / Math.max(end, s1));
    } else {
      cuts = new Array(N - 1);
      let j = bestJ;
      for (let k = N - 2; k >= 0; k--) {
        cuts[k] = cands[j].t;
        j = back[k * C + j];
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
  MS.FRAME = FRAME;

  /**
   * Mix voice + looping music into stereo Float32 chunks.
   * Calls onChunk(left, right, offsetSamples). Memory-friendly for long videos.
   */
  MS.mixAudio = function (opts, onChunk) {
    for (const [L, R, off] of MS.mixChunks(opts)) onChunk(L, R, off);
  };

  /** Generator version: yields [left, right, offsetSamples]. */
  MS.mixChunks = function* ({ voice, music, envelope, totalSec, chunk = 48000 }) {
    const sr = MS.SAMPLE_RATE;
    const total = Math.ceil(totalSec * sr);
    const vL = voice ? voice.getChannelData(0) : null;
    const vR = voice ? voice.getChannelData(voice.numberOfChannels > 1 ? 1 : 0) : null;
    const mL = music ? music.getChannelData(0) : null;
    const mR = music ? music.getChannelData(music.numberOfChannels > 1 ? 1 : 0) : null;
    const hop = Math.round(sr * FRAME);
    for (let off = 0; off < total; off += chunk) {
      const n = Math.min(chunk, total - off);
      const L = new Float32Array(n), R = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const s = off + i;
        let l = 0, r = 0;
        if (vL && s < vL.length) { l += vL[s]; r += vR[s]; }
        if (mL) {
          const ms = s % mL.length;
          const f = Math.floor(s / hop);
          const g = envelope ? envelope[Math.min(envelope.length - 1, f)] : 0.3;
          l += mL[ms] * g; r += mR[ms] * g;
        }
        L[i] = Math.max(-1, Math.min(1, l));
        R[i] = Math.max(-1, Math.min(1, r));
      }
      yield [L, R, off];
    }
  };
})();
