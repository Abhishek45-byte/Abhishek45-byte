/*
 * strip.js — loads chapter images as one virtual vertical strip, detects panels
 * by finding horizontal gutters, and draws/caches panel crops.
 *
 * Coordinates: every image is scaled to a common width W ("norm" units), and the
 * images are stacked top to bottom. A panel is {y0, y1, x0, x1} in norm units,
 * so a panel can span two source images (very common in webtoon chapters).
 *
 * Memory: full-size images are NOT kept. Loading keeps only a small analysis
 * copy (ANALYSIS_W px wide). Full images are decoded again on demand, with a
 * small LRU, so a project can hold many chapters (hours of video).
 */
(function () {
  const MS = (window.MS = window.MS || {});
  MS.ANALYSIS_W = 160;

  const naturalCompare = (a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

  const isImageFile = (f) =>
    (f.type && f.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);

  /** Sort by folder path then file name, so "ch1/001.jpg" comes before "ch2/001.jpg". */
  const fileKey = (f) => f.webkitRelativePath || f.name;

  /**
   * Decode every image once, keep a low-res copy for analysis, then release it.
   * Returns { strip, an }.
   */
  MS.loadStrip = async function (fileList, onProgress) {
    const files = [...fileList].filter(isImageFile).sort((a, b) => naturalCompare(fileKey(a), fileKey(b)));
    const AW = MS.ANALYSIS_W;
    const images = [];
    const parts = [];
    let rows = 0;
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    for (let i = 0; i < files.length; i++) {
      let bmp;
      try {
        bmp = await createImageBitmap(files[i]);
      } catch (e) {
        console.warn('Could not decode', files[i].name, e);
        if (onProgress) onProgress(i + 1, files.length);
        continue;
      }
      const w = bmp.width, h = bmp.height;
      const r = Math.max(1, Math.round((h * AW) / w));
      const data = new Uint8ClampedArray(AW * r * 4);
      const CH = 8000; // stay under canvas height limits
      for (let off = 0; off < r; off += CH) {
        const n = Math.min(CH, r - off);
        cv.width = AW;
        cv.height = n;
        ctx.drawImage(bmp, 0, (off / r) * h, w, (n / r) * h, 0, 0, AW, n);
        data.set(ctx.getImageData(0, 0, AW, n).data, off * AW * 4);
      }
      bmp.close();
      images.push({ name: fileKey(files[i]), file: files[i], w, h, r0: rows, rows: r, bmp: null });
      parts.push(data);
      rows += r;
      if (onProgress) onProgress(i + 1, files.length);
    }
    if (!images.length) throw new Error('No readable images found.');

    const data = new Uint8ClampedArray(AW * rows * 4);
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      data.set(parts[i], off);
      off += parts[i].length;
      parts[i] = null;
    }

    const widths = images.map((im) => im.w).sort((a, b) => a - b);
    const W = widths[Math.floor(widths.length / 2)];
    const s = AW / W;
    for (const im of images) {
      im.y = im.r0 / s; // norm units, gap-free stacking
      im.nh = im.rows / s;
      im.kx = im.w / W; // source px per norm unit
      im.ky = im.h / im.nh;
    }
    cv.width = cv.height = 0;
    return { strip: { images, W, H: rows / s }, an: { data, AW, rows, s } };
  };

  /** Per-row stats for rows [r0, r1): busy = fraction of pixels that differ from the row mean. */
  function rowStats(an, tol, r0 = 0, r1 = an.rows) {
    const { data, AW } = an;
    const n0 = r1 - r0;
    const busy = new Float32Array(n0);
    const mean = new Float32Array(n0 * 3);
    const x0 = Math.floor(AW * 0.015);
    const x1 = AW - x0;
    const n = x1 - x0;
    for (let k = 0; k < n0; k++) {
      const base = (r0 + k) * AW * 4;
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
      busy[k] = c / n;
      mean[k * 3] = sr; mean[k * 3 + 1] = sg; mean[k * 3 + 2] = sb;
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
      const c0 = mean[r * 3], c1 = mean[r * 3 + 1], c2 = mean[r * 3 + 2];
      if (dom.some((d) => Math.max(Math.abs(d[0] - c0), Math.abs(d[1] - c1), Math.abs(d[2] - c2)) <= 40))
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

    const panels = [];
    for (const [a, b] of runs) {
      const [c0, c1] = horizontalBounds(an, a, b, mean, tol);
      const widthRows = c1 - c0;
      const h = b - a;
      const parts = Math.max(1, Math.ceil(h / (maxRatio * Math.max(widthRows, an.AW * 0.3))));
      const cuts = [a];
      for (let i = 1; i < parts; i++) cuts.push(calmestRow(busy, a + (h * i) / parts, (h / parts) * 0.22, h));
      cuts.push(b);
      for (let i = 0; i < cuts.length - 1; i++) {
        const pa = Math.max(0, cuts[i] - (i === 0 ? 1 : 0));
        const pb = Math.min(rows, cuts[i + 1] + (i === cuts.length - 2 ? 1 : 0));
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

  /** Row near `ideal` (±win) with the least detail, preferring the centre. busy is indexed from `base`. */
  function calmestRow(busy, ideal, win, span, base = 0) {
    let best = Math.round(ideal), bestV = Infinity;
    for (let r = Math.round(ideal - win); r <= Math.round(ideal + win); r++) {
      const k = r - base;
      if (k < 0 || k >= busy.length) continue;
      let acc = 0, n = 0;
      for (let d = -3; d <= 3; d++) {
        const j = k + d;
        if (j >= 0 && j < busy.length) { acc += busy[j]; n++; }
      }
      const v = acc / n + Math.abs(r - ideal) / (span * 4);
      if (v < bestV) { bestV = v; best = r; }
    }
    return best;
  }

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
    const a = Math.max(0, Math.round(p.y0 * s)), b = Math.min(an.rows, Math.round(p.y1 * s));
    const { busy } = rowStats(an, 14, a, b);
    const best = calmestRow(busy, (a + b) / 2, (b - a) * 0.3, (b - a) * 0.75, a);
    const y = best / s;
    return [{ ...p, y1: y }, { ...p, y0: y }];
  };

  /* ---------- on-demand image decoding (LRU) ---------- */

  const decoded = new Set(); // images whose bmp is live, oldest first
  const pending = new Map();
  const inUse = new Map(); // image -> number of preparePanel calls still waiting to draw it
  let decodedBytes = 0;
  const MAX_DECODED_BYTES = 450e6;

  function touch(im) {
    decoded.delete(im);
    decoded.add(im);
  }

  function evict(keep) {
    for (const im of decoded) {
      if (decodedBytes <= MAX_DECODED_BYTES || decoded.size <= 3) break;
      if ((keep && keep.includes(im)) || inUse.get(im)) continue;
      im.bmp.close();
      im.bmp = null;
      decoded.delete(im);
      decodedBytes -= im.w * im.h * 4;
    }
  }

  MS.ensureImage = function (im) {
    if (im.bmp) { touch(im); return Promise.resolve(im.bmp); }
    if (pending.has(im)) return pending.get(im);
    const pr = createImageBitmap(im.file).then((bmp) => {
      pending.delete(im);
      im.bmp = bmp;
      decoded.add(im);
      decodedBytes += im.w * im.h * 4;
      return bmp;
    });
    pending.set(im, pr);
    return pr;
  };

  function imagesFor(strip, r) {
    // binary search for the first image ending after r.y0
    const imgs = strip.images;
    let lo = 0, hi = imgs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (imgs[mid].y + imgs[mid].nh <= r.y0) lo = mid + 1; else hi = mid;
    }
    const out = [];
    for (let i = lo; i < imgs.length && imgs[i].y < r.y1; i++) out.push(imgs[i]);
    return out;
  }

  /* ---------- drawing ---------- */

  /** Draw a strip region. All overlapping images must already be decoded. */
  MS.drawRegion = function (ctx, strip, r, dx, dy, dw, dh) {
    const rh = r.y1 - r.y0;
    for (const im of imagesFor(strip, r)) {
      const oy0 = Math.max(r.y0, im.y);
      const oy1 = Math.min(r.y1, im.y + im.nh);
      if (oy1 <= oy0 || !im.bmp) continue;
      const sx = r.x0 * im.kx, sw = (r.x1 - r.x0) * im.kx;
      const sy = (oy0 - im.y) * im.ky, sh = Math.min(im.h - (oy0 - im.y) * im.ky, (oy1 - oy0) * im.ky);
      const ty = dy + ((oy0 - r.y0) / rh) * dh;
      const th = ((oy1 - oy0) / rh) * dh;
      // +0.5px overlap hides seams between stacked images
      ctx.drawImage(im.bmp, sx, sy, sw, sh, dx, ty, dw, th + (oy1 < r.y1 ? 0.5 : 0));
    }
  };

  const HAS_FILTER = typeof CanvasRenderingContext2D !== 'undefined' &&
    'filter' in CanvasRenderingContext2D.prototype;

  /** Blurred background tile from any panel image. */
  function makeBg(src) {
    const bg = document.createElement('canvas');
    bg.width = 96; bg.height = 96;
    const c = bg.getContext('2d');
    const cs = Math.max(bg.width / src.width, bg.height / src.height) * 1.15;
    if (HAS_FILTER) c.filter = 'blur(4px)';
    c.drawImage(src, (bg.width - src.width * cs) / 2, (bg.height - src.height * cs) / 2, src.width * cs, src.height * cs);
    return bg;
  }

  /** Lazily made tiny copy used for the glow filter. */
  MS.getGlow = function (entry) {
    if (!entry.glow) {
      const src = entry.canvas;
      const gl = document.createElement('canvas');
      gl.width = Math.max(1, Math.round(src.width / 8));
      gl.height = Math.max(1, Math.round(src.height / 8));
      gl.getContext('2d').drawImage(src, 0, 0, gl.width, gl.height);
      entry.glow = gl;
    }
    return entry.glow;
  };

  const cache = new Map();
  let MAX_CACHE = 14;
  let maxPanelW = 1600;
  const keyOf = (p) => `${p.x0}|${p.x1}|${p.y0}|${p.y1}`;
  MS.clearPanelCache = () => { cache.clear(); lowCache.clear(); };

  /** Bigger crops for 2K/4K export (fewer kept in memory). */
  MS.setPanelQuality = function (outputHeight) {
    const w = outputHeight >= 2160 ? 3000 : outputHeight >= 1440 ? 2200 : 1600;
    if (w === maxPanelW) return;
    maxPanelW = w;
    MAX_CACHE = w >= 3000 ? 6 : w >= 2200 ? 10 : 14;
    cache.clear();
  };

  function buildEntry(strip, p) {
    const pw = p.x1 - p.x0, ph = p.y1 - p.y0;
    const f = Math.min(maxPanelW / 1000, maxPanelW / pw, (maxPanelW * 4.5) / ph);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(pw * f));
    cv.height = Math.max(1, Math.round(ph * f));
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    MS.drawRegion(ctx, strip, p, 0, 0, cv.width, cv.height);
    const entry = { canvas: cv, bg: makeBg(cv), glow: null };
    cache.set(keyOf(p), entry);
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    return entry;
  }

  /** Decode what a panel needs and build its full-resolution crop. */
  MS.preparePanel = async function (strip, p) {
    const key = keyOf(p);
    if (cache.has(key)) return cache.get(key);
    const imgs = imagesFor(strip, p);
    // hold the images so another panel's eviction cannot close them before we draw
    imgs.forEach((im) => inUse.set(im, (inUse.get(im) || 0) + 1));
    let entry;
    try {
      await Promise.all(imgs.map(MS.ensureImage));
      imgs.forEach(touch);
      entry = cache.get(key) || buildEntry(strip, p);
    } finally {
      imgs.forEach((im) => {
        const n = (inUse.get(im) || 1) - 1;
        if (n > 0) inUse.set(im, n); else inUse.delete(im);
      });
    }
    evict(imgs);
    return entry;
  };

  /**
   * Full-resolution crop of a panel, if ready. If not, starts loading it,
   * calls MS.onPanelReady(p) when done, and returns null.
   */
  MS.getPanelEntry = function (strip, p) {
    const key = keyOf(p);
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const imgs = imagesFor(strip, p);
    if (imgs.every((im) => im.bmp)) {
      imgs.forEach(touch);
      return buildEntry(strip, p);
    }
    MS.preparePanel(strip, p).then(() => MS.onPanelReady && MS.onPanelReady(p)).catch(console.error);
    return null;
  };

  /** Low-res crop made from the analysis copy (instant; used while the real one loads). */
  const lowCache = new Map();
  MS.getLowResEntry = function (an, p) {
    const key = keyOf(p);
    let e = lowCache.get(key);
    if (e) return e;
    const cv = MS.makeThumb(an, p, 10000, 10000);
    e = { canvas: cv, bg: makeBg(cv), glow: null };
    lowCache.set(key, e);
    while (lowCache.size > 40) lowCache.delete(lowCache.keys().next().value);
    return e;
  };

  /** Thumbnail from the analysis copy. */
  MS.makeThumb = function (an, p, maxW = 220, maxH = 170) {
    const { data, AW, s } = an;
    const r0 = Math.max(0, Math.floor(p.y0 * s)), r1 = Math.min(an.rows, Math.ceil(p.y1 * s));
    const c0 = Math.max(0, Math.floor(p.x0 * s)), c1 = Math.min(AW, Math.ceil(p.x1 * s));
    const w = Math.max(1, c1 - c0), h = Math.max(1, r1 - r0);
    const id = new ImageData(w, h);
    for (let r = 0; r < h; r++) {
      const src = ((r0 + r) * AW + c0) * 4;
      id.data.set(data.subarray(src, src + w * 4), r * w * 4);
    }
    const raw = document.createElement('canvas');
    raw.width = w; raw.height = h;
    raw.getContext('2d').putImageData(id, 0, 0);
    const f = Math.min(maxW / w, maxH / h, 2);
    if (f >= 0.999 && f <= 1.001) return raw;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(w * f));
    out.height = Math.max(1, Math.round(h * f));
    const c = out.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(raw, 0, 0, out.width, out.height);
    return out;
  };
})();
