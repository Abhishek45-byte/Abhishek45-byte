/*
 * strip.js — loads chapter images as one virtual vertical strip, detects panels
 * by finding horizontal gutters, and draws/caches panel crops.
 *
 * Coordinates: every image is scaled to a common width W ("norm" units), and the
 * images are stacked top to bottom. A panel is {y0, y1, x0, x1} in norm units,
 * so a panel can span two source images (very common in webtoon chapters).
 */
(function () {
  const MS = (window.MS = window.MS || {});

  const naturalCompare = (a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

  const isImageFile = (f) =>
    (f.type && f.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);

  MS.loadStrip = async function (fileList, onProgress) {
    const files = [...fileList].filter(isImageFile).sort((a, b) => naturalCompare(a.name, b.name));
    const images = [];
    for (let i = 0; i < files.length; i++) {
      try {
        const bmp = await createImageBitmap(files[i]);
        images.push({ name: files[i].name, bmp, w: bmp.width, h: bmp.height });
      } catch (e) {
        console.warn('Could not decode', files[i].name, e);
      }
      if (onProgress) onProgress(i + 1, files.length);
    }
    if (!images.length) throw new Error('No readable images found.');
    const widths = images.map((im) => im.w).sort((a, b) => a - b);
    const W = widths[Math.floor(widths.length / 2)];
    let y = 0;
    for (const im of images) {
      im.k = im.w / W; // source px per norm unit
      im.nh = im.h / im.k; // height in norm units
      im.y = y;
      y += im.nh;
    }
    return { images, W, H: y };
  };

  /* ---------- analysis buffer (low-res copy of the whole strip) ---------- */

  MS.buildAnalysis = function (strip, AW = 240) {
    const s = AW / strip.W;
    const rows = Math.max(1, Math.round(strip.H * s));
    const data = new Uint8ClampedArray(AW * rows * 4);
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    for (const im of strip.images) {
      const r0 = Math.round(im.y * s);
      const r1 = Math.min(rows, Math.round((im.y + im.nh) * s));
      const n = r1 - r0;
      if (n <= 0) continue;
      // draw in chunks to stay under canvas height limits
      const CH = 8000;
      for (let off = 0; off < n; off += CH) {
        const h = Math.min(CH, n - off);
        cv.width = AW;
        cv.height = h;
        const sy = (off / n) * im.h;
        const sh = (h / n) * im.h;
        ctx.drawImage(im.bmp, 0, sy, im.w, sh, 0, 0, AW, h);
        data.set(ctx.getImageData(0, 0, AW, h).data, (r0 + off) * AW * 4);
      }
    }
    return { data, AW, rows, s };
  };

  /** Per-row stats: busy = fraction of pixels that differ from the row mean; mean colour. */
  function rowStats(an, tol) {
    const { data, AW, rows } = an;
    const busy = new Float32Array(rows);
    const mean = new Float32Array(rows * 3);
    const x0 = Math.floor(AW * 0.015);
    const x1 = AW - x0;
    const n = x1 - x0;
    for (let r = 0; r < rows; r++) {
      const base = r * AW * 4;
      let sr = 0, sg = 0, sb = 0;
      for (let x = x0; x < x1; x++) {
        const i = base + x * 4;
        sr += data[i]; sg += data[i + 1]; sb += data[i + 2];
      }
      sr /= n; sg /= n; sb /= n;
      let c = 0;
      for (let x = x0; x < x1; x++) {
        const i = base + x * 4;
        const d = Math.max(Math.abs(data[i] - sr), Math.abs(data[i + 1] - sg), Math.abs(data[i + 2] - sb));
        if (d > tol) c++;
      }
      busy[r] = c / n;
      mean[r * 3] = sr; mean[r * 3 + 1] = sg; mean[r * 3 + 2] = sb;
    }
    return { busy, mean };
  }

  /** Dominant gutter colours: the most common colours among flat rows. */
  function dominantColors(flat, mean) {
    const hist = new Map();
    let total = 0;
    for (let r = 0; r < flat.length; r++) {
      if (!flat[r]) continue;
      const key = ((mean[r * 3] >> 4) << 8) | ((mean[r * 3 + 1] >> 4) << 4) | (mean[r * 3 + 2] >> 4);
      hist.set(key, (hist.get(key) || 0) + 1);
      total++;
    }
    return [...hist.entries()]
      .sort((a, b) => b[1] - a[1])
      .filter(([, c]) => c >= total * 0.12)
      .slice(0, 3)
      .map(([k]) => [((k >> 8) & 15) * 16 + 8, ((k >> 4) & 15) * 16 + 8, (k & 15) * 16 + 8]);
  }

  /**
   * Detect panels.
   * opts: tol (colour tolerance), minGap / minPanel (fractions of width),
   *       maxRatio (panels taller than maxRatio * width get split).
   */
  MS.detectPanels = function (strip, an, opts = {}) {
    const tol = opts.tol ?? 14;
    const W = strip.W;
    const s = an.s;
    const minGapRows = Math.max(1, Math.round((opts.minGap ?? 0.012) * W * s));
    const minPanelRows = Math.max(3, Math.round((opts.minPanel ?? 0.08) * W * s));
    const longGapRows = Math.round(0.3 * W * s);
    const maxRatio = opts.maxRatio ?? 3.2;

    const { busy, mean } = rowStats(an, tol);
    const rows = an.rows;
    const flat = new Uint8Array(rows);
    for (let r = 0; r < rows; r++) flat[r] = busy[r] <= 0.012 ? 1 : 0;

    // A flat row is a gutter if it matches a dominant gutter colour, or belongs to a long flat run.
    const dom = dominantColors(flat, mean);
    const gutter = new Uint8Array(rows);
    for (let r = 0; r < rows; r++) {
      if (!flat[r]) continue;
      const c = [mean[r * 3], mean[r * 3 + 1], mean[r * 3 + 2]];
      if (dom.some((d) => Math.max(Math.abs(d[0] - c[0]), Math.abs(d[1] - c[1]), Math.abs(d[2] - c[2])) <= 40))
        gutter[r] = 1;
    }
    for (let r = 0; r < rows; ) {
      if (!flat[r]) { r++; continue; }
      let e = r;
      while (e < rows && flat[e]) e++;
      if (e - r >= longGapRows) for (let k = r; k < e; k++) gutter[k] = 1;
      r = e;
    }

    // content runs
    let runs = [];
    let start = -1;
    for (let r = 0; r <= rows; r++) {
      const content = r < rows && !gutter[r];
      if (content && start < 0) start = r;
      if (!content && start >= 0) { runs.push([start, r]); start = -1; }
    }
    // merge runs separated by tiny gaps
    const merged = [];
    for (const run of runs) {
      const prev = merged[merged.length - 1];
      if (prev && run[0] - prev[1] < minGapRows) prev[1] = run[1];
      else merged.push([run[0], run[1]]);
    }
    runs = merged.filter(([a, b]) => b - a >= minPanelRows);

    // smoothed busyness for choosing split points in very tall panels
    const smooth = new Float32Array(rows);
    const K = 3;
    for (let r = 0; r < rows; r++) {
      let acc = 0, n = 0;
      for (let k = -K; k <= K; k++) {
        const j = r + k;
        if (j >= 0 && j < rows) { acc += busy[j]; n++; }
      }
      smooth[r] = acc / n;
    }

    const panels = [];
    for (const [a, b] of runs) {
      const [c0, c1] = horizontalBounds(an, a, b, mean, tol);
      const widthRows = c1 - c0; // analysis columns == analysis rows scale
      const h = b - a;
      const parts = Math.max(1, Math.ceil(h / (maxRatio * Math.max(widthRows, an.AW * 0.3))));
      const cuts = [a];
      for (let i = 1; i < parts; i++) {
        const ideal = a + (h * i) / parts;
        const win = (h / parts) * 0.22;
        let best = Math.round(ideal), bestV = Infinity;
        for (let r = Math.round(ideal - win); r <= Math.round(ideal + win); r++) {
          const v = smooth[r] + Math.abs(r - ideal) / (h * 4);
          if (v < bestV) { bestV = v; best = r; }
        }
        cuts.push(best);
      }
      cuts.push(b);
      for (let i = 0; i < cuts.length - 1; i++) {
        const pa = Math.max(0, cuts[i] - (i === 0 ? 2 : 0));
        const pb = Math.min(rows, cuts[i + 1] + (i === cuts.length - 2 ? 2 : 0));
        panels.push({
          y0: pa / s,
          y1: pb / s,
          x0: Math.max(0, (c0 - 1) / s),
          x1: Math.min(W, (c1 + 1) / s),
        });
      }
    }
    return panels;
  };

  function horizontalBounds(an, a, b, mean, tol) {
    const { data, AW } = an;
    // background = colour of the row just above (or below) the run, else white
    let bg = [255, 255, 255];
    const ref = a > 0 ? a - 1 : b < an.rows ? b : -1;
    if (ref >= 0) bg = [mean[ref * 3], mean[ref * 3 + 1], mean[ref * 3 + 2]];
    const counts = new Uint32Array(AW);
    for (let r = a; r < b; r++) {
      const base = r * AW * 4;
      for (let x = 0; x < AW; x++) {
        const i = base + x * 4;
        const d = Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2]));
        if (d > tol * 1.5) counts[x]++;
      }
    }
    const need = Math.max(1, (b - a) * 0.02);
    let c0 = 0, c1 = AW;
    while (c0 < AW && counts[c0] < need) c0++;
    while (c1 > c0 && counts[c1 - 1] < need) c1--;
    if (c1 - c0 < AW * 0.15) return [0, AW];
    return [c0, c1];
  }

  /** Split a panel in two at the calmest row near the middle. */
  MS.splitPanel = function (strip, an, p) {
    const s = an.s;
    const a = Math.round(p.y0 * s), b = Math.round(p.y1 * s);
    const { busy } = rowStats(an, 14);
    const mid = (a + b) / 2, win = (b - a) * 0.3;
    let best = Math.round(mid), bestV = Infinity;
    for (let r = Math.round(mid - win); r <= Math.round(mid + win); r++) {
      const v = busy[r] + Math.abs(r - mid) / ((b - a) * 3);
      if (v < bestV) { bestV = v; best = r; }
    }
    const y = best / s;
    return [{ ...p, y1: y }, { ...p, y0: y }];
  };

  /* ---------- drawing ---------- */

  MS.drawRegion = function (ctx, strip, r, dx, dy, dw, dh) {
    const rh = r.y1 - r.y0;
    for (const im of strip.images) {
      const oy0 = Math.max(r.y0, im.y);
      const oy1 = Math.min(r.y1, im.y + im.nh);
      if (oy1 <= oy0) continue;
      const sx = r.x0 * im.k, sw = (r.x1 - r.x0) * im.k;
      const sy = (oy0 - im.y) * im.k, sh = (oy1 - oy0) * im.k;
      const ty = dy + ((oy0 - r.y0) / rh) * dh;
      const th = ((oy1 - oy0) / rh) * dh;
      // +0.5px overlap hides seams between stacked images
      ctx.drawImage(im.bmp, sx, sy, sw, sh, dx, ty, dw, th + (oy1 < r.y1 ? 0.5 : 0));
    }
  };

  const cache = new Map();
  let MAX_CACHE = 14;
  let maxPanelW = 1600;
  MS.clearPanelCache = () => cache.clear();
  /** Bigger crops for 2K/4K export (fewer kept in memory). */
  MS.setPanelQuality = function (outputHeight) {
    const w = outputHeight >= 2160 ? 3000 : outputHeight >= 1440 ? 2200 : 1600;
    if (w === maxPanelW) return;
    maxPanelW = w;
    MAX_CACHE = w >= 3000 ? 6 : w >= 2200 ? 10 : 14;
    cache.clear();
  };

  /** Full-resolution crop of a panel (LRU cached). */
  MS.getPanelCanvas = function (strip, p) {
    const key = `${p.x0}|${p.x1}|${p.y0}|${p.y1}`;
    if (cache.has(key)) {
      const c = cache.get(key);
      cache.delete(key);
      cache.set(key, c);
      return c;
    }
    const pw = p.x1 - p.x0, ph = p.y1 - p.y0;
    const f = Math.min(maxPanelW / 1000, maxPanelW / pw, (maxPanelW * 4.5) / ph);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(pw * f));
    cv.height = Math.max(1, Math.round(ph * f));
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    MS.drawRegion(ctx, strip, p, 0, 0, cv.width, cv.height);
    cache.set(key, cv);
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    return cv;
  };

  const HAS_FILTER = typeof CanvasRenderingContext2D !== 'undefined' &&
    'filter' in CanvasRenderingContext2D.prototype;

  /** Small images per panel: thumbnail, blurred background, glow source. */
  MS.buildPanelSmalls = function (strip, p) {
    const pw = p.x1 - p.x0, ph = p.y1 - p.y0;
    // thumbnail (max 220 wide / 300 tall)
    const tf = Math.min(220 / pw, 300 / ph);
    const th = document.createElement('canvas');
    th.width = Math.max(1, Math.round(pw * tf));
    th.height = Math.max(1, Math.round(ph * tf));
    const tctx = th.getContext('2d');
    tctx.imageSmoothingQuality = 'high';
    MS.drawRegion(tctx, strip, p, 0, 0, th.width, th.height);
    // blurred background (cover crop of the panel centre)
    const bg = document.createElement('canvas');
    bg.width = 192; bg.height = 192;
    const bctx = bg.getContext('2d');
    const cs = Math.max(bg.width / th.width, bg.height / th.height) * 1.15;
    if (HAS_FILTER) bctx.filter = 'blur(7px)';
    bctx.drawImage(th, (bg.width - th.width * cs) / 2, (bg.height - th.height * cs) / 2, th.width * cs, th.height * cs);
    // glow source (very small, blurs when scaled up)
    const gl = document.createElement('canvas');
    gl.width = Math.max(1, Math.round(th.width / 6));
    gl.height = Math.max(1, Math.round(th.height / 6));
    gl.getContext('2d').drawImage(th, 0, 0, gl.width, gl.height);
    p.thumb = th; p.bg = bg; p.glow = gl;
  };
})();
