/*
 * captions.js — burned-in subtitles. Each panel's narration is cut into short
 * chunks (a few words) and timed over the part of the panel where the voice
 * speaks: exactly the clip for AI / recorded voices, the panel's span otherwise.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  /** Split text into chunks of at most maxChars, preferring breaks after punctuation. */
  function chunkText(text, maxChars) {
    const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const out = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? cur + ' ' + w : w;
      if (next.length > maxChars && cur) {
        out.push(cur);
        cur = w;
      } else {
        cur = next;
        if (cur.length >= maxChars * 0.55 && /[,.!?।;:…]["'”’)]*$/.test(w)) { out.push(cur); cur = ''; }
      }
    }
    if (cur) out.push(cur);
    // avoid a lonely one-word last chunk
    if (out.length > 1 && out[out.length - 1].split(' ').length === 1 && (out[out.length - 2] + ' ' + out[out.length - 1]).length <= maxChars * 1.25) {
      out[out.length - 2] += ' ' + out.pop();
    }
    return out;
  }
  MS.chunkText = chunkText;

  /**
   * Build the caption list for the whole video.
   * o: { voiceKind: 'clips' | 'track' | null, portrait }
   * Returns [{ t0, t1, text }] sorted by time.
   */
  MS.buildCaptions = function (panels, o) {
    const sr = MS.SAMPLE_RATE;
    const maxChars = o.portrait ? 26 : 42;
    const caps = [];
    for (const p of panels) {
      if (!p.narration) continue;
      let t0, t1;
      const clip = p.clip && p.clipText === p.narration ? p.clip : null;
      if (o.voiceKind === 'clips' && clip) {
        t0 = p.start + 0.12;
        t1 = t0 + clip.length / sr;
      } else if (o.voiceKind === 'track') {
        t0 = p.start + 0.05;
        t1 = p.start + p.dur - 0.15;
      } else {
        t0 = p.start + 0.25;
        t1 = p.start + p.dur - 0.35;
      }
      if (t1 - t0 < 0.4) t1 = Math.min(p.start + p.dur, t0 + 0.4);
      const chunks = chunkText(p.narration, maxChars);
      const total = chunks.reduce((a, c) => a + c.length + 4, 0);
      let t = t0;
      for (const c of chunks) {
        const d = ((t1 - t0) * (c.length + 4)) / total;
        caps.push({ t0: t, t1: t + d, text: c });
        t += d;
      }
    }
    return caps;
  };

  function find(caps, t) {
    let lo = 0, hi = caps.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (caps[mid].t1 <= t) lo = mid + 1;
      else if (caps[mid].t0 > t) hi = mid - 1;
      else return caps[mid];
    }
    return null;
  }

  function wrap(ctx, text, maxW) {
    const words = text.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? cur + ' ' + w : w;
      if (ctx.measureText(next).width > maxW && cur) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines.slice(0, 3);
  }

  /** Draw the caption for time t (if any). */
  MS.drawCaption = function (ctx, W, H, proj, t) {
    const st = proj.style.subtitles;
    if (!st || !st.on || !proj.captions || !proj.captions.length) return;
    const c = find(proj.captions, t);
    if (!c) return;
    const portrait = H > W;
    const scale = { s: 0.8, m: 1, l: 1.25 }[st.size] || 1;
    const fs = Math.round((portrait ? W * 0.062 : H * 0.052) * scale);
    ctx.save();
    ctx.font = `800 ${fs}px "Segoe UI", system-ui, "Noto Sans Devanagari", "Nirmala UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrap(ctx, c.text, W * (portrait ? 0.86 : 0.8));
    const lh = fs * 1.22;
    const baseY = portrait ? H * 0.74 : H * 0.88;
    const y0 = baseY - ((lines.length - 1) * lh) / 2;
    // quick pop-in
    const age = t - c.t0;
    const a = Math.min(1, age / 0.08, (c.t1 - t) / 0.06 + 0.4);
    ctx.globalAlpha = Math.max(0, Math.min(1, a));
    if (st.style === 'box') {
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + fs * 0.9;
      const h = lines.length * lh + fs * 0.35;
      ctx.fillStyle = 'rgba(0,0,0,0.62)';
      const x = W / 2 - w / 2, y = y0 - lh / 2 - fs * 0.18, r = fs * 0.3;
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      lines.forEach((l, i) => ctx.fillText(l, W / 2, y0 + i * lh));
    } else {
      ctx.lineJoin = 'round';
      ctx.lineWidth = fs * 0.2;
      ctx.strokeStyle = '#000';
      ctx.fillStyle = st.style === 'white' ? '#ffffff' : '#ffe14d';
      lines.forEach((l, i) => {
        ctx.strokeText(l, W / 2, y0 + i * lh);
        ctx.fillText(l, W / 2, y0 + i * lh);
      });
    }
    ctx.restore();
  };
})();
