/*
 * analyze.js — measures each panel (brightness, colour, contrast, detail/action
 * lines, shape) and picks a camera motion, a colour filter and a transition that
 * suit it.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.MOTIONS = {
    'zoom-in': 'Slow zoom in',
    'zoom-out': 'Slow zoom out',
    drift: 'Drift (Ken Burns)',
    'pan-right': 'Pan right (wide panel)',
    'pan-left': 'Pan left',
    impact: 'Impact punch + shake',
    shake: 'Tension shake',
    static: 'Static',
  };
  MS.FILTERS = {
    none: 'None',
    dramatic: 'Dramatic (dark vignette)',
    rage: 'Rage (red pulse)',
    cold: 'Cold / mystery (blue)',
    glow: 'Glow / power',
    flashback: 'Flashback (sepia + grain)',
    bw: 'Black & white',
  };
  MS.TRANSITIONS = {
    fade: 'Crossfade',
    flash: 'White flash',
    slide: 'Slide',
    zoom: 'Zoom through',
    cut: 'Hard cut',
  };

  /** Features from the low-res analysis buffer. */
  MS.panelFeatures = function (an, p) {
    const { data, AW, s } = an;
    const r0 = Math.max(0, Math.floor(p.y0 * s)), r1 = Math.min(an.rows, Math.ceil(p.y1 * s));
    const c0 = Math.max(0, Math.floor(p.x0 * s)), c1 = Math.min(AW, Math.ceil(p.x1 * s));
    let n = 0, sumL = 0, sumL2 = 0, sumS = 0, red = 0, blue = 0, dark = 0, white = 0, edges = 0;
    const step = Math.max(1, Math.floor((r1 - r0) / 400));
    for (let r = r0; r < r1 - 1; r += step) {
      for (let x = c0; x < c1 - 1; x++) {
        const i = (r * AW + x) * 4;
        const R = data[i], G = data[i + 1], B = data[i + 2];
        const L = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
        const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
        const S = mx === 0 ? 0 : (mx - mn) / mx;
        sumL += L; sumL2 += L * L; sumS += S; n++;
        if (R > G + 45 && R > B + 45 && S > 0.35) red++;
        if (B > R + 25 && B >= G && L < 0.55) blue++;
        if (L < 0.18) dark++;
        if (L > 0.92 && S < 0.1) white++;
        const j = i + 4, k = i + AW * 4;
        const Lr = (0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) / 255;
        const Ld = (0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]) / 255;
        if (Math.abs(L - Lr) + Math.abs(L - Ld) > 0.18) edges++;
      }
    }
    n = Math.max(1, n);
    const meanL = sumL / n;
    return {
      bright: meanL,
      contrast: Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL)),
      sat: sumS / n,
      red: red / n,
      blue: blue / n,
      dark: dark / n,
      white: white / n,
      edge: edges / n,
      aspect: (p.y1 - p.y0) / (p.x1 - p.x0),
    };
  };

  const pct = (arr, q) => {
    if (!arr.length) return 0;
    const a = [...arr].sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(q * a.length))];
  };

  /** Assign motion / filter / transition / time weight to every panel. */
  MS.autoAssign = function (panels, portrait, onlyAuto = false) {
    const edges = panels.map((p) => p.feats.edge);
    const edgeHi = pct(edges, 0.8);
    const edgeLo = pct(edges, 0.2);
    const satMed = pct(panels.map((p) => p.feats.sat), 0.5);
    let zoomToggle = false;
    let prev = null;
    panels.forEach((p, i) => {
      const f = p.feats;
      let motion, filter, transition;

      // ---- motion (camera) ----
      // tall panels: no up/down scrolling, just a slow zoom on the whole panel
      if (f.aspect > (portrait ? 2.1 : 1.6)) motion = 'zoom-in';
      else if (portrait && f.aspect < 0.62) motion = i % 2 ? 'pan-left' : 'pan-right';
      else if (f.edge >= edgeHi && f.contrast > 0.2) motion = prev && prev.motion === 'impact' ? 'shake' : 'impact';
      else if (f.red > 0.1 && f.edge > edgeLo) motion = 'shake';
      else if (f.bright < 0.3) motion = 'zoom-in';
      else {
        zoomToggle = !zoomToggle;
        motion = i % 5 === 4 ? 'drift' : zoomToggle ? 'zoom-in' : 'zoom-out';
      }

      // ---- filter (mood) ----
      if (f.red > 0.1 && f.sat > 0.25) filter = 'rage';
      else if (f.bright < 0.32 && f.blue > f.red && f.blue > 0.05) filter = 'cold';
      else if (f.bright < 0.32 || f.dark > 0.45) filter = 'dramatic';
      else if (f.sat < 0.06 && satMed > 0.18 && motion !== 'impact' && motion !== 'shake') filter = 'flashback';
      else if (f.bright > 0.55 && f.sat > 0.38 && f.white < 0.3) filter = 'glow';
      else filter = 'none';

      // ---- transition into this panel ----
      if (motion === 'impact') transition = 'flash';
      else if (prev && prev.filter !== filter && (filter === 'dramatic' || filter === 'cold' || filter === 'flashback'))
        transition = 'fade';
      else if (i % 7 === 3) transition = 'slide';
      else if (i % 11 === 6) transition = 'zoom';
      else transition = 'fade';
      // style from a reference video can limit which transitions are used
      const allowed = MS.stylePrefs && MS.stylePrefs.transitions;
      if (allowed && allowed.length && !allowed.includes(transition)) {
        transition = allowed.includes('fade') ? 'fade' : allowed[i % allowed.length];
      }

      // ---- time weight (busy / tall panels stay on screen longer) ----
      const edgeN = edgeHi > edgeLo ? Math.min(1, Math.max(0, (f.edge - edgeLo) / (edgeHi - edgeLo))) : 0.5;
      const weight = 0.75 + 0.35 * edgeN + 0.35 * Math.min(3, Math.max(0, f.aspect - 0.8));

      p.auto = { motion, filter, transition, weight: Math.round(weight * 100) / 100 };
      if (!onlyAuto || !p.locked) {
        p.motion = motion; p.filter = filter; p.transition = transition; p.weight = p.auto.weight;
      }
      prev = p;
    });
  };
})();
