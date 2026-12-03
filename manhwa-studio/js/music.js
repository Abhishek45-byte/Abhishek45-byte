/*
 * music.js — automatic background music. The video is split into sections by
 * mood (calm, sad, mystery, tense, epic), and each section gets a loop that is
 * synthesised right here in the browser, so there is nothing to license and no
 * Content ID claims. Sections crossfade into each other.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.MUSIC_MOODS = { calm: 'Calm', sad: 'Sad', mystery: 'Mystery', tense: 'Tense', epic: 'Epic' };

  /** Music mood for a panel, from the AI mood or (without AI) from its effects. */
  MS.musicMoodOf = function (p) {
    if (p.mood) {
      return { calm: 'calm', funny: 'calm', romantic: 'calm', sad: 'sad', dark: 'mystery', mystery: 'mystery', tense: 'tense', action: 'epic', epic: 'epic' }[p.mood] || 'calm';
    }
    if (p.motion === 'impact' || p.filter === 'glow') return 'epic';
    if (p.filter === 'rage' || p.motion === 'shake') return 'tense';
    if (p.filter === 'dramatic' || p.filter === 'cold') return 'mystery';
    if (p.filter === 'flashback') return 'sad';
    return (MS.stylePrefs && MS.stylePrefs.musicMood) || 'calm';
  };

  /** Group panels into mood sections of at least minLen seconds. */
  MS.musicSections = function (panels, minLen = 35) {
    if (!panels.length) return [];
    let secs = [];
    for (const p of panels) {
      const mood = MS.musicMoodOf(p);
      const last = secs[secs.length - 1];
      const w = {}; // time per mood inside the section
      if (last && last.mood === mood) { last.end = p.start + p.dur; last.w[mood] = (last.w[mood] || 0) + p.dur; }
      else { w[mood] = p.dur; secs.push({ start: p.start, end: p.start + p.dur, mood, w }); }
    }
    // merge short sections into a neighbour until all are long enough
    for (let guard = 0; guard < 10000; guard++) {
      let idx = -1, shortest = Infinity;
      secs.forEach((s, i) => { const d = s.end - s.start; if (d < minLen && d < shortest) { shortest = d; idx = i; } });
      if (idx < 0 || secs.length === 1) break;
      const s = secs[idx];
      const prev = secs[idx - 1], next = secs[idx + 1];
      const into = !prev ? next : !next ? prev : (prev.end - prev.start >= next.end - next.start ? prev : next);
      into.start = Math.min(into.start, s.start);
      into.end = Math.max(into.end, s.end);
      for (const k in s.w) into.w[k] = (into.w[k] || 0) + s.w[k];
      into.mood = Object.entries(into.w).sort((a, b) => b[1] - a[1])[0][0];
      secs.splice(idx, 1);
      // neighbours that now share a mood become one section
      const merged = [];
      for (const x of secs) {
        const l = merged[merged.length - 1];
        if (l && l.mood === x.mood) { l.end = x.end; for (const k in x.w) l.w[k] = (l.w[k] || 0) + x.w[k]; }
        else merged.push(x);
      }
      secs = merged;
    }
    return secs.map(({ start, end, mood }) => ({ start, end, mood }));
  };

  /* ---------------- synthesis ---------------- */
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const chord = (root, minor) => [root, root + (minor ? 3 : 4), root + 7];

  const STYLES = {
    calm: { bpm: 80, bars: 8, prog: [[48, 0], [55, 0], [57, 1], [53, 0]], cutoff: 1600 },
    sad: { bpm: 68, bars: 8, prog: [[57, 1], [53, 0], [48, 0], [55, 0]], cutoff: 1300 },
    mystery: { bpm: 72, bars: 8, prog: [[50, 1], [46, 0], [55, 1], [57, 0]], cutoff: 750 },
    tense: { bpm: 100, bars: 8, prog: [[48, 1], [48, 1], [44, 0], [43, 0]], cutoff: 900 },
    epic: { bpm: 116, bars: 8, prog: [[57, 1], [53, 0], [48, 0], [55, 0]], cutoff: 2200 },
  };

  function noiseBuffer(ctx, sec) {
    const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * sec), ctx.sampleRate);
    const d = b.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; d[i] = (s / 2147483647) * 2 - 1; }
    return b;
  }

  function reverb(ctx, sec = 2.6) {
    const len = Math.round(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let s = 999 + c * 77;
      for (let i = 0; i < len; i++) { s = (s * 16807) % 2147483647; d[i] = ((s / 2147483647) * 2 - 1) * Math.pow(1 - i / len, 2.4); }
    }
    const cv = ctx.createConvolver();
    cv.buffer = b;
    return cv;
  }

  function env(g, t0, a, peak, hold, r) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + a);
    g.gain.setValueAtTime(peak, t0 + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + hold + r);
  }

  function pad(ctx, out, notes, t0, dur, cutoff, gain) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = 0.4;
    const g = ctx.createGain();
    env(g, t0, Math.min(1.2, dur * 0.3), gain, Math.max(0, dur - 1.2), 1.4);
    f.connect(g).connect(out);
    for (const m of notes) for (const det of [-8, 7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det;
      o.connect(f); o.start(t0); o.stop(t0 + dur + 1.5);
    }
  }

  function tone(ctx, out, m, t0, { type = 'sine', gain = 0.2, a = 0.005, hold = 0, r = 0.6, pan = 0, harm = 0 }) {
    const g = ctx.createGain();
    env(g, t0, a, gain, hold, r);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    g.connect(p).connect(out);
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = mtof(m);
    o.connect(g); o.start(t0); o.stop(t0 + a + hold + r + 0.05);
    if (harm) {
      const o2 = ctx.createOscillator(); o2.frequency.value = mtof(m) * harm;
      const g2 = ctx.createGain(); g2.gain.value = 0.3; o2.connect(g2).connect(g);
      o2.start(t0); o2.stop(t0 + a + hold + r + 0.05);
    }
  }

  function kick(ctx, out, t0, gain = 0.9) {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.setValueAtTime(130, t0); o.frequency.exponentialRampToValueAtTime(42, t0 + 0.18);
    env(g, t0, 0.003, gain, 0.02, 0.35);
    o.connect(g).connect(out); o.start(t0); o.stop(t0 + 0.45);
  }

  function tom(ctx, out, t0, noise, gain = 0.7) {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.setValueAtTime(95, t0); o.frequency.exponentialRampToValueAtTime(55, t0 + 0.5);
    env(g, t0, 0.004, gain, 0.03, 0.7);
    o.connect(g).connect(out); o.start(t0); o.stop(t0 + 0.8);
    const n = ctx.createBufferSource(); n.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    const gn = ctx.createGain(); env(gn, t0, 0.002, gain * 0.35, 0, 0.25);
    n.connect(f).connect(gn).connect(out); n.start(t0); n.stop(t0 + 0.3);
  }

  function hat(ctx, out, t0, noise, gain = 0.08) {
    const n = ctx.createBufferSource(); n.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500;
    const g = ctx.createGain(); env(g, t0, 0.001, gain, 0, 0.05);
    n.connect(f).connect(g).connect(out); n.start(t0); n.stop(t0 + 0.08);
  }

  function bass(ctx, out, m, t0, dur, cutoff = 420, gain = 0.28) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff;
    const g = ctx.createGain(); env(g, t0, 0.01, gain, Math.max(0, dur - 0.08), 0.06);
    o.connect(f).connect(g).connect(out); o.start(t0); o.stop(t0 + dur + 0.1);
  }

  /** Schedule one pass of the loop starting at time T. */
  function schedule(ctx, mood, T, bus, wet, noise) {
    const st = STYLES[mood];
    const beat = 60 / st.bpm, bar = beat * 4;
    const chordBars = st.bars / st.prog.length;
    st.prog.forEach(([root, minor], ci) => {
      const t0 = T + ci * chordBars * bar;
      const notes = chord(root, minor);
      const dur = chordBars * bar;
      pad(ctx, wet, notes.map((n) => n + 12), t0, dur, st.cutoff, mood === 'epic' ? 0.05 : 0.04);
      for (let b = 0; b < chordBars; b++) {
        const tb = t0 + b * bar;
        switch (mood) {
          case 'calm':
            for (let k = 0; k < 8; k++) tone(ctx, wet, notes[k % 3] + 24 + (k >= 4 ? 12 : 0), tb + k * beat / 2, { type: 'triangle', gain: 0.07, r: 0.5, pan: k % 2 ? 0.3 : -0.3 });
            tone(ctx, bus, root - 12, tb, { type: 'sine', gain: 0.18, a: 0.05, hold: bar * 0.7, r: 0.4 });
            break;
          case 'sad':
            tone(ctx, wet, notes[(b + ci) % 3] + 24, tb, { gain: 0.12, r: 1.8, harm: 2 });
            tone(ctx, wet, notes[(b + ci + 1) % 3] + 24, tb + beat * 2, { gain: 0.09, r: 1.6, harm: 2 });
            tone(ctx, bus, root - 12, tb, { gain: 0.16, a: 0.1, hold: bar * 0.8, r: 0.5 });
            break;
          case 'mystery':
            tone(ctx, bus, 38, tb, { gain: 0.12, a: 0.6, hold: bar - 0.6, r: 0.6 });
            if ((b + ci) % 2 === 0) tone(ctx, wet, notes[(ci * 2 + b) % 3] + 36, tb + beat * ((ci + b) % 3), { gain: 0.07, r: 3, harm: 2.76, pan: (b % 2 ? 0.5 : -0.5) });
            break;
          case 'tense':
            for (let k = 0; k < 16; k++) bass(ctx, bus, root - 12, tb + k * beat / 4, beat / 4 * 0.8, 380 + (k % 4 === 0 ? 300 : 0), k % 4 === 0 ? 0.26 : 0.17);
            for (let k = 0; k < 8; k++) hat(ctx, bus, tb + k * beat / 2, noise, k % 2 ? 0.05 : 0.08);
            kick(ctx, bus, tb, 0.7); kick(ctx, bus, tb + beat * 0.5, 0.45);
            break;
          case 'epic':
            for (let k = 0; k < 8; k++) bass(ctx, bus, root - 12, tb + k * beat / 2, beat / 2 * 0.85, 600, 0.22);
            kick(ctx, bus, tb, 0.85); kick(ctx, bus, tb + beat * 2, 0.85);
            tom(ctx, bus, tb + beat * 1.5, noise, 0.5); tom(ctx, bus, tb + beat * 3, noise, 0.6); tom(ctx, bus, tb + beat * 3.5, noise, 0.5);
            for (let k = 0; k < 8; k++) hat(ctx, bus, tb + k * beat / 2, noise, 0.06);
            if (b % 2 === 1) tone(ctx, wet, notes[2] + 24, tb, { type: 'sawtooth', gain: 0.03, a: 0.3, hold: bar * 0.6, r: 0.8 });
            break;
        }
      }
    });
    return st.bars * bar;
  }

  const loopCache = new Map();

  /** Render (and cache) one seamless loop for a mood: {L, R, length} as Int16. */
  MS.renderMoodLoop = async function (mood) {
    if (loopCache.has(mood)) return loopCache.get(mood);
    const st = STYLES[mood] || STYLES.calm;
    const sr = MS.SAMPLE_RATE;
    const loopSec = (st.bars * 4 * 60) / st.bpm;
    const n = Math.round(loopSec * sr);
    const ctx = new OfflineAudioContext(2, n * 2, sr);
    const master = ctx.createGain(); master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    const bus = ctx.createGain(); bus.connect(master);
    const wet = ctx.createGain(); wet.connect(master);
    const rv = reverb(ctx); const rg = ctx.createGain(); rg.gain.value = 0.45;
    wet.connect(rv).connect(rg).connect(master);
    const noise = noiseBuffer(ctx, 1);
    schedule(ctx, mood, 0, bus, wet, noise);
    schedule(ctx, mood, loopSec, bus, wet, noise);
    const buf = await ctx.startRendering();
    // second pass = seamless loop (its start already contains the first pass's tails)
    const a = buf.getChannelData(0).subarray(n, 2 * n), b = buf.getChannelData(1).subarray(n, 2 * n);
    let peak = 1e-6;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(a[i]), Math.abs(b[i]));
    const k = (0.8 / peak) * 32767;
    const L = new Int16Array(n), R = new Int16Array(n);
    for (let i = 0; i < n; i++) { L[i] = Math.round(a[i] * k); R[i] = Math.round(b[i] * k); }
    const loop = { L, R, length: n, duration: n / sr };
    loopCache.set(mood, loop);
    return loop;
  };

  /** Build the automatic soundtrack for the current panels. */
  MS.buildAutoMusic = async function (panels) {
    const sections = MS.musicSections(panels);
    const loops = {};
    for (const s of sections) if (!loops[s.mood]) loops[s.mood] = await MS.renderMoodLoop(s.mood);
    return { type: 'auto', sections, loops, duration: sections.length ? sections[sections.length - 1].end : 0 };
  };

  /** Sample of an automatic soundtrack at sample index s (with 2 s crossfades). */
  MS.autoMusicSample = function (music, s, state) {
    const sr = MS.SAMPLE_RATE;
    const secs = music.sections;
    const t = s / sr;
    while (state.k < secs.length - 1 && t >= secs[state.k].end) state.k++;
    while (state.k > 0 && t < secs[state.k].start) state.k--;
    const cur = music.loops[secs[state.k].mood];
    const i = s % cur.length;
    let l = cur.L[i], r = cur.R[i];
    const nx = secs[state.k + 1];
    const xf = 2;
    if (nx && t > secs[state.k].end - xf) {
      const w = (t - (secs[state.k].end - xf)) / xf;
      const lp = music.loops[nx.mood];
      const j = s % lp.length;
      l = l * (1 - w) + lp.L[j] * w;
      r = r * (1 - w) + lp.R[j] * w;
    }
    return [l, r];
  };

  /* ---------------- live preview player ---------------- */
  MS.AutoMusicPlayer = class {
    constructor() { this.ctx = null; this.cur = null; this.mood = null; }
    buffer(loop) {
      if (loop._buf) return loop._buf;
      const b = this.ctx.createBuffer(2, loop.length, MS.SAMPLE_RATE);
      const L = b.getChannelData(0), R = b.getChannelData(1);
      for (let i = 0; i < loop.length; i++) { L[i] = loop.L[i] / 32768; R[i] = loop.R[i] / 32768; }
      loop._buf = b;
      return b;
    }
    update(music, t, volume) {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE });
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const sec = music.sections.find((s) => t >= s.start && t < s.end) || music.sections[music.sections.length - 1];
      if (!sec) return;
      if (sec.mood !== this.mood) {
        this.stopCurrent(1.2);
        const loop = music.loops[sec.mood];
        const buf = this.buffer(loop);
        const src = this.ctx.createBufferSource();
        src.buffer = buf; src.loop = true;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, this.ctx.currentTime);
        g.gain.linearRampToValueAtTime(volume, this.ctx.currentTime + 1);
        src.connect(g).connect(this.ctx.destination);
        src.start(0, t % loop.duration);
        this.cur = { src, g };
        this.mood = sec.mood;
      } else if (this.cur) {
        this.cur.g.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.05);
      }
    }
    stopCurrent(fade = 0.05) {
      if (!this.cur) return;
      const { src, g } = this.cur;
      const now = this.ctx.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0.0001, now + fade);
      src.stop(now + fade + 0.05);
      this.cur = null;
      this.mood = null;
    }
    stop() { if (this.ctx) this.stopCurrent(0.05); }
  };
})();
