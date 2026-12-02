/*
 * memes.js — reaction "meme" moments: a sticker pops in over the panel with a
 * sound effect. Built-in stickers are drawn in code (emoji + caption), so they
 * carry no copyright. You can also add your own meme images; the file name is
 * the tag (shock.png, laugh-2.jpg, sus.webp …) and they are preferred.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.MEMES = {
    shock: { emoji: '😱', text: 'WHAT?!', color: '#ffd60a', sfx: 'boom' },
    laugh: { emoji: '😂', text: 'LOL', color: '#ffd60a', sfx: 'pop' },
    sus: { emoji: '🤨', text: 'SUS', color: '#ff8fab', sfx: 'ding' },
    facepalm: { emoji: '🤦', text: 'BRUH…', color: '#ffffff', sfx: 'thud' },
    fire: { emoji: '🔥', text: 'W', color: '#ff7b00', sfx: 'whoosh' },
    sad: { emoji: '😭', text: 'NOOO', color: '#9bd0ff', sfx: 'sad' },
    dead: { emoji: '💀', text: "I'M DEAD", color: '#ffffff', sfx: 'boom' },
    rage: { emoji: '😡', text: 'HOW DARE', color: '#ff4d4d', sfx: 'boom' },
    cool: { emoji: '😎', text: 'AURA +1000', color: '#7df9ff', sfx: 'whoosh' },
    bruh: { emoji: '😐', text: 'BRUH', color: '#ffffff', sfx: 'thud' },
    wow: { emoji: '🤩', text: 'WOW', color: '#ffd60a', sfx: 'ding' },
    love: { emoji: '😍', text: 'AWW', color: '#ff8fab', sfx: 'pop' },
  };
  MS.MEME_DUR = 1.7;

  /* ---------- your own meme images ---------- */
  const library = new Map(); // tag -> [{img, name}]
  MS.memeLibrary = library;

  MS.addMemeFiles = async function (files) {
    let n = 0;
    for (const f of files) {
      if (!/^image\//.test(f.type) && !/\.(png|jpe?g|webp|gif)$/i.test(f.name)) continue;
      const tag = f.name.toLowerCase().replace(/\.[^.]+$/, '').replace(/[\s_\-]*\d+$/, '').replace(/[\s_\-]+/g, ' ').trim();
      try {
        const img = await createImageBitmap(f);
        if (!library.has(tag)) library.set(tag, []);
        library.get(tag).push({ img, name: f.name });
        n++;
      } catch (e) {
        console.warn('Could not read meme', f.name, e);
      }
    }
    return n;
  };

  function userMeme(tag, seed) {
    const list = library.get(tag);
    return list && list.length ? list[seed % list.length].img : null;
  }

  /* ---------- automatic placement (when there is no AI script) ---------- */
  MS.autoMemes = function (panels, frequency = 0.5) {
    if (frequency <= 0) { panels.forEach((p) => { if (!p.memeLocked) p.meme = null; }); return; }
    const minGap = 60 - 45 * frequency; // seconds between memes
    let last = -1e9;
    panels.forEach((p, i) => {
      if (p.memeLocked) { if (p.meme) last = p.start; return; }
      p.meme = null;
      if (p.start - last < minGap) return;
      let tag = null;
      if (p.mood) tag = { funny: 'laugh', action: 'fire', tense: 'sus', sad: 'sad', epic: 'cool', romantic: 'love' }[p.mood] || null;
      if (!tag) {
        if (p.motion === 'impact') tag = i % 2 ? 'shock' : 'dead';
        else if (p.filter === 'rage') tag = 'rage';
        else if (p.filter === 'glow') tag = 'cool';
        else if (p.filter === 'flashback') tag = 'sad';
      }
      if (tag) { p.meme = { tag, caption: '' }; last = p.start; }
    });
  };

  /* ---------- drawing ---------- */
  const easeOutBack = (t) => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2);

  /** Draw the meme sticker for panel p at local time lt (seconds into the panel). */
  MS.drawMeme = function (ctx, W, H, p, lt, index) {
    if (!p.meme) return;
    const at = Math.min(0.6, p.dur * 0.25);
    const t = lt - at;
    if (t < 0 || t > MS.MEME_DUR) return;
    const def = MS.MEMES[p.meme.tag] || MS.MEMES.shock;
    const caption = (p.meme.caption || def.text).toUpperCase();
    const U = Math.min(W, H);
    const inT = Math.min(1, t / 0.22);
    const outT = Math.max(0, (t - (MS.MEME_DUR - 0.25)) / 0.25);
    const scale = easeOutBack(inT) * (1 - outT * 0.6);
    const alpha = 1 - outT;
    const right = index % 2 === 0;
    const size = U * 0.3;
    const cx = right ? W - size * 0.75 : size * 0.75;
    const cy = H - size * 0.78;
    const wob = Math.sin(t * 9) * 0.05 * (1 - inT * 0.5);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate((right ? -0.08 : 0.08) + wob);
    ctx.scale(scale, scale);

    const img = userMeme(p.meme.tag, p.id || index);
    if (img) {
      const f = Math.min(size * 1.2 / img.width, size / img.height);
      const w = img.width * f, h = img.height * f;
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = U * 0.02;
      roundRect(ctx, -w / 2 - U * 0.008, -h / 2 - U * 0.008, w + U * 0.016, h + U * 0.016, U * 0.012);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      if (p.meme.caption) drawCaption(ctx, caption, 0, h / 2 + U * 0.02, U * 0.055, def.color);
    } else {
      ctx.font = `${Math.round(size * 0.62)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = U * 0.025;
      ctx.fillText(def.emoji, 0, -size * 0.12);
      ctx.shadowBlur = 0;
      drawCaption(ctx, caption, 0, size * 0.32, U * 0.06, def.color);
    }
    ctx.restore();
  };

  function drawCaption(ctx, text, x, y, fs, color) {
    ctx.font = `900 ${Math.round(fs)}px Impact, "Arial Black", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = fs * 0.22;
    ctx.strokeStyle = '#000';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ---------- sound effects (synthesised, mono Float32 at 48 kHz) ---------- */
  const sfxCache = new Map();
  MS.getSfx = function (name) {
    if (sfxCache.has(name)) return sfxCache.get(name);
    const sr = MS.SAMPLE_RATE;
    const len = Math.round(sr * 1.2);
    const a = new Float32Array(len);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let v = 0;
      switch (name) {
        case 'boom': { // deep hit
          const f = 38 + 90 * Math.exp(-t * 18);
          v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 3.2) * 0.9 + rnd() * Math.exp(-t * 25) * 0.35;
          break;
        }
        case 'thud':
          v = Math.sin(2 * Math.PI * (60 + 60 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9) * 0.8;
          break;
        case 'pop':
          v = Math.sin(2 * Math.PI * (500 + 900 * Math.exp(-t * 40)) * t) * Math.exp(-t * 22) * 0.6;
          break;
        case 'ding':
          v = (Math.sin(2 * Math.PI * 1320 * t) + 0.4 * Math.sin(2 * Math.PI * 2640 * t)) * Math.exp(-t * 4) * 0.3;
          break;
        case 'whoosh': { // swept noise
          const env = Math.sin(Math.PI * Math.min(1, t / 0.6)) * (t < 0.6 ? 1 : 0);
          v = rnd() * env * 0.35;
          break;
        }
        case 'sad': { // two falling tones
          const f = t < 0.35 ? 392 : 330 - 60 * (t - 0.35);
          v = Math.sin(2 * Math.PI * f * t) * Math.exp(-((t % 0.35) * 2.5)) * 0.25 * (t < 1 ? 1 : 0);
          break;
        }
      }
      a[i] = v;
    }
    if (name === 'whoosh') { // crude low-pass sweep
      let y = 0;
      for (let i = 0; i < len; i++) {
        const k = 0.02 + 0.25 * Math.min(1, i / (sr * 0.5));
        y += (a[i] - y) * k;
        a[i] = y * 2.2;
      }
    }
    sfxCache.set(name, a);
    return a;
  };

  /** Sound-effect events for the whole video: [{time, name}] */
  MS.sfxEvents = function (panels) {
    const ev = [];
    for (const p of panels) {
      if (!p.meme) continue;
      const def = MS.MEMES[p.meme.tag] || MS.MEMES.shock;
      ev.push({ time: p.start + Math.min(0.6, p.dur * 0.25), name: def.sfx });
    }
    return ev;
  };
})();
