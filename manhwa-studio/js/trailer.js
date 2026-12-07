/*
 * trailer.js — a short trailer at the start of the video: the best moments
 * (action, epic, funny, tense panels) with their own voice lines, cut fast,
 * then the full video plays from the beginning.
 * It is built at export time, so editing the main video is not affected.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const SCORE = { epic: 3, action: 3, funny: 2.6, tense: 2.2, mystery: 1.8, dark: 1.8, romantic: 1.2, sad: 1.2, calm: 0.6 };
  const MAX_CLIP = 4.5; // seconds per trailer shot
  const GAP = 0.12;
  const OUTRO = 0.9; // short breath before the full video starts
  const TRANS = ['flash', 'zoom', 'flash', 'slide'];

  /**
   * Choose the trailer shots. Returns { shots: [{ i, len }], seconds }.
   * Pure planning: no audio, cheap enough to call for the chapter list.
   */
  MS.planTrailer = function (panels, seconds) {
    const P = panels;
    if (!seconds || P.length < 6) return { shots: [], seconds: 0 };
    const last = P.length - 2; // keep the very ending for the real video
    const cand = [];
    for (let i = 0; i < last; i++) {
      const p = P[i];
      if (!p || p.dur < 1.2) continue;
      const len = Math.min(p.dur, MAX_CLIP);
      let s = SCORE[p.mood] != null ? SCORE[p.mood] : 1;
      s += Math.min(1, (+p.weight || 1) - 1) * 0.3; // busy, big panels look better
      if (p.narration && /[!?]/.test(p.narration)) s += 0.4; // shouts and questions make good hooks
      if (p.dur > MAX_CLIP + 1.5) s -= 0.5; // a long line gets cut mid-sentence
      cand.push({ i, len, s });
    }
    cand.sort((a, b) => b.s - a.s || a.i - b.i);
    const spacing = Math.max(2, Math.floor(P.length / 14));
    const shots = [];
    let total = 0;
    for (const c of cand) {
      if (total >= seconds - 1.2) break;
      if (shots.some((x) => Math.abs(x.i - c.i) < spacing)) continue;
      const len = Math.min(c.len, seconds - total);
      if (len < 1.2) continue;
      shots.push({ i: c.i, len });
      total += len + GAP;
    }
    shots.sort((a, b) => a.i - b.i);
    return { shots, seconds: shots.length >= 3 ? total + OUTRO : 0 };
  };

  /**
   * The export project with the trailer in front.
   * voice: the voice object ({ data: Int16Array, sampleRate, length, duration }) or null.
   * Returns { proj, voice, total, trailer } (trailer = its length in seconds).
   */
  MS.withTrailer = function (proj, voice, seconds) {
    const P = proj.panels;
    const plan = MS.planTrailer(P, seconds);
    const mainTotal = P.length ? P[P.length - 1].start + P[P.length - 1].dur : 0;
    if (!plan.shots.length || !plan.seconds) return { proj, voice, total: mainTotal, trailer: 0 };
    const sr = MS.SAMPLE_RATE;
    const T = plan.seconds;
    const panels = [];
    let at = 0;
    plan.shots.forEach((sh, k) => {
      const p = P[sh.i];
      panels.push({ ...p, start: at, dur: sh.len + GAP, transition: k ? TRANS[k % TRANS.length] : 'fade', trailer: true });
      at += sh.len + GAP;
    });
    // the gap before the real start stays on the last shot
    panels[panels.length - 1].dur += T - at;
    P.forEach((p, k) => panels.push({ ...p, start: p.start + T, transition: k ? p.transition : 'flash' }));

    // voice: each shot's own words, cut with short fades, then the whole voiceover
    let v2 = voice;
    if (voice && voice.data) {
      const head = Math.round(T * sr);
      const data = new Int16Array(head + voice.length);
      const fade = Math.round(0.06 * sr), tail = Math.round(0.25 * sr);
      let pos = 0;
      for (const sh of plan.shots) {
        const p = P[sh.i];
        const a = Math.round(p.start * sr), n = Math.round(sh.len * sr);
        const cut = n < Math.round(p.dur * sr) - 1; // ends before the line does
        for (let j = 0; j < n && a + j < voice.length; j++) {
          let g = 1;
          if (j < fade) g = j / fade;
          if (cut && n - j < tail) g *= (n - j) / tail;
          data[pos + j] = voice.data[a + j] * g;
        }
        pos += Math.round((sh.len + GAP) * sr);
      }
      data.set(voice.data, head);
      v2 = { ...voice, data, length: data.length, duration: data.length / sr };
    }
    const shift = (c) => ({ ...c, t0: c.t0 + T, t1: c.t1 + T });
    const proj2 = { ...proj, panels, captions: (proj.captions || []).map(shift), trailerEnd: T };
    return { proj: proj2, voice: v2, total: mainTotal + T, trailer: T };
  };
})();
