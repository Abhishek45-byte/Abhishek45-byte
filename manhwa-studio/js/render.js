/*
 * render.js — draws one video frame at time t. Used by both the live preview and
 * the exporter, so what you preview is exactly what you export.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const sineEase = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);

  MS.TRANSITION_DUR = { fade: 0.45, flash: 0.32, slide: 0.5, zoom: 0.45, cut: 0 };

  /** Recompute panel start times from durations. Returns total length. */
  MS.layoutTimes = function (panels) {
    let t = 0;
    for (const p of panels) { p.start = t; t += p.dur; }
    return t;
  };

  MS.findPanelIndex = function (panels, t) {
    let lo = 0, hi = panels.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (panels[mid].start <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  };

  // film grain tile
  let grain = null;
  function getGrain() {
    if (grain) return grain;
    grain = document.createElement('canvas');
    grain.width = grain.height = 256;
    const g = grain.getContext('2d');
    const id = g.createImageData(256, 256);
    for (let i = 0; i < id.data.length; i += 4) {
      const v = Math.random() * 255;
      id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
      id.data[i + 3] = 40;
    }
    g.putImageData(id, 0, 0);
    return grain;
  }

  // deterministic pseudo-noise for shake
  function noise(seed, t) {
    return (
      Math.sin(t * 37.1 + seed * 1.7) * 0.5 +
      Math.sin(t * 61.7 + seed * 3.1) * 0.3 +
      Math.sin(t * 89.3 + seed * 5.3) * 0.2
    );
  }

  /** Where the panel is drawn at local time lt. */
  /** m = motion strength (0 = still, 1 = normal, 2 = strong). */
  function panelRect(p, pw, ph, W, H, lt, d, m = 1) {
    const portrait = H > W;
    const margin = 0.92;
    const fit = Math.min((W * margin) / pw, (H * margin) / ph);
    const pr = clamp(lt / Math.max(0.01, d), 0, 1);
    const e = sineEase(pr);
    let s = fit, cx = W / 2, cy = H / 2, ox = 0, oy = 0;
    const seed = p.id || 1;
    const U = Math.min(W, H);

    switch (p.motion) {
      case 'pan-right':
      case 'pan-left': {
        s = Math.max(fit, (H * (portrait ? 0.62 : 0.92)) / ph);
        const dw = pw * s;
        if (dw > W * margin) {
          const left = W * 0.04 + dw / 2, right = W * 0.96 - dw / 2;
          cx = lerp(left, right, p.motion === 'pan-left' ? e : 1 - e);
        } else s *= lerp(1, 1.08, e);
        break;
      }
      case 'pan-down': // old projects: up/down scrolling was removed, use a gentle zoom
      case 'pan-up':
      case 'zoom-in': s = fit * (1 + 0.08 * m * e); break;
      case 'zoom-out': s = fit * (1 + 0.08 * m * (1 - e)); break;
      case 'drift':
        s = fit * (1 + 0.035 * m + 0.035 * m * e);
        cx += lerp(-1, 1, e) * W * 0.015 * m;
        cy += lerp(-1, 1, e) * H * 0.01 * m;
        break;
      case 'impact': {
        const k = Math.exp(-lt * 6.5);
        s = fit * (1 + (0.02 + 0.07 * e) * m + 0.28 * k * m);
        const amp = U * 0.022 * Math.exp(-lt * 4.5) * m;
        ox = noise(seed, lt) * amp;
        oy = noise(seed + 9, lt) * amp;
        break;
      }
      case 'shake': {
        s = fit * (1 + (0.02 + 0.05 * e) * m);
        const amp = U * 0.0045 * m;
        ox = noise(seed, lt * 0.8) * amp;
        oy = noise(seed + 4, lt * 0.8) * amp;
        break;
      }
      default:
        s = fit;
    }
    const w = pw * s, h = ph * s;
    return { x: cx - w / 2 + ox, y: cy - h / 2 + oy, w, h };
  }

  /**
   * Recap style: the panel fills the frame height, and every few seconds the
   * framing "punches in" to a new zoom (a jump cut on the same panel), with a
   * slow push-in in between. Keeps long narration on one panel from feeling static.
   */
  const PUNCH = [[1, 0], [1.14, -0.05], [1.06, 0.04], [1.2, 0.02]]; // [zoom, vertical shift]
  function recapRect(p, pw, ph, W, H, lt, d, m = 1) {
    let s = (H * 1.03) / ph;
    if (pw * s > W * 0.98) s = (W * 0.98) / pw; // a wide panel fits the width instead
    const seg = Math.max(2.6, Math.min(4, d / Math.max(1, Math.round(d / 3.2))));
    const k = Math.floor(lt / seg), f = (lt - k * seg) / seg;
    const [z, dy] = m > 0 ? PUNCH[(k + (p.id || 0)) % PUNCH.length] : [1, 0];
    const zoom = 1 + (z - 1) * Math.min(1, m) + 0.05 * Math.min(1, m) * sineEase(f);
    s *= zoom;
    const w = pw * s, h = ph * s;
    return { x: W / 2 - w / 2, y: H / 2 - h / 2 + dy * h * Math.min(1, m), w, h };
  }

  function vignette(ctx, W, H, strength, color = '0,0,0') {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) * 0.56);
    g.addColorStop(0, `rgba(${color},0)`);
    g.addColorStop(1, `rgba(${color},${strength})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function drawCover(ctx, img, W, H) {
    const s = Math.max(W / img.width, H / img.height);
    ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
  }

  /** One panel's full scene (background, panel, filter) at local time lt. */
  function drawScene(ctx, W, H, proj, p, lt, alpha) {
    if (alpha <= 0) return;
    const entry = MS.getPanelEntry(proj.strip, p) || MS.getLowResEntry(proj.an, p);
    const img = entry.canvas;
    const st = proj.style;
    ctx.save();
    ctx.globalAlpha = alpha;

    // background
    if (st.background === 'recap') {
      // the same panel, zoomed far in and darkened, fills the sides
      const z = 2.4, bs = Math.max(W / img.width, H / img.height) * z;
      ctx.drawImage(img, (W - img.width * bs) / 2, (H - img.height * bs) / 2, img.width * bs, img.height * bs);
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.fillRect(0, 0, W, H);
    } else if (st.background === 'blur') {
      drawCover(ctx, entry.bg, W, H);
      ctx.fillStyle = `rgba(0,0,0,${st.bgDim})`;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = st.background === 'white' ? '#f4f4f4' : '#000';
      ctx.fillRect(0, 0, W, H);
    }

    const recap = st.background === 'recap';
    const r = (recap ? recapRect : panelRect)(p, img.width, img.height, W, H, lt, p.dur, st.motion != null ? st.motion : 1);

    // drop shadow
    if (st.shadow && !recap) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = Math.min(W, H) * 0.03;
      ctx.fillStyle = '#000';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, r.x, r.y, r.w, r.h);

    // colour filter
    const pulse = 0.5 + 0.5 * Math.sin(lt * 5.5);
    switch (p.filter) {
      case 'dramatic':
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(0, 0, W, H);
        vignette(ctx, W, H, 0.78);
        break;
      case 'rage':
        ctx.globalCompositeOperation = 'overlay';
        ctx.fillStyle = `rgba(255,20,20,${0.22 + 0.14 * pulse})`;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
        vignette(ctx, W, H, 0.55 + 0.15 * pulse, '120,0,0');
        break;
      case 'cold':
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = 'rgba(40,100,220,0.55)';
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
        vignette(ctx, W, H, 0.6, '0,8,30');
        break;
      case 'glow':
        {
          const glow = MS.getGlow(entry);
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = alpha * (0.22 + 0.18 * pulse);
          const g = 1.04;
          ctx.drawImage(glow, r.x - (r.w * (g - 1)) / 2, r.y - (r.h * (g - 1)) / 2, r.w * g, r.h * g);
          ctx.globalAlpha = alpha;
          ctx.globalCompositeOperation = 'source-over';
        }
        vignette(ctx, W, H, 0.35);
        break;
      case 'flashback': {
        ctx.globalCompositeOperation = 'color';
        ctx.fillStyle = 'rgba(150,105,55,0.85)';
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'overlay';
        const pat = ctx.createPattern(getGrain(), 'repeat');
        ctx.save();
        ctx.translate((Math.random() * 256) | 0, (Math.random() * 256) | 0);
        ctx.fillStyle = pat;
        ctx.fillRect(-256, -256, W + 512, H + 512);
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
        vignette(ctx, W, H, 0.6, '40,20,0');
        break;
      }
      case 'bw':
        ctx.globalCompositeOperation = 'saturation';
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
        vignette(ctx, W, H, 0.5);
        break;
      default:
        if (st.vignette) vignette(ctx, W, H, 0.35);
    }

    // impact flash on entry
    if (p.motion === 'impact' && lt < 0.3) {
      ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - lt / 0.3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  /** Draw the whole frame for time t. */
  MS.renderFrame = function (ctx, W, H, t, proj) {
    const P = proj.panels;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (!P.length) return;
    const i = MS.findPanelIndex(P, t);
    const p = P[i];
    const lt = t - p.start;
    const trD = Math.min(MS.TRANSITION_DUR[p.transition] || 0, p.dur * 0.4);

    if (i > 0 && lt < trD) {
      const q = P[i - 1];
      const qlt = q.dur + lt;
      const a = lt / trD;
      switch (p.transition) {
        case 'flash':
          if (a < 0.5) drawScene(ctx, W, H, proj, q, qlt, 1);
          else drawScene(ctx, W, H, proj, p, lt, 1);
          ctx.fillStyle = `rgba(255,255,255,${0.95 * (1 - Math.abs(a - 0.5) * 2)})`;
          ctx.fillRect(0, 0, W, H);
          break;
        case 'slide': {
          const e = easeInOut(a);
          ctx.save();
          ctx.translate(-W * e, 0);
          drawScene(ctx, W, H, proj, q, qlt, 1);
          ctx.restore();
          ctx.save();
          ctx.translate(W * (1 - e), 0);
          drawScene(ctx, W, H, proj, p, lt, 1);
          ctx.restore();
          break;
        }
        case 'zoom': {
          const e = easeOut(a);
          ctx.save();
          const z = 1 + 0.35 * e;
          ctx.translate(W / 2, H / 2);
          ctx.scale(z, z);
          ctx.translate(-W / 2, -H / 2);
          drawScene(ctx, W, H, proj, q, qlt, 1);
          ctx.restore();
          drawScene(ctx, W, H, proj, p, lt, e);
          break;
        }
        default: // fade
          drawScene(ctx, W, H, proj, q, qlt, 1);
          drawScene(ctx, W, H, proj, p, lt, easeInOut(a));
      }
    } else {
      drawScene(ctx, W, H, proj, p, lt, 1);
    }

    const subsOn = !!(proj.style.subtitles && proj.style.subtitles.on && proj.captions && proj.captions.length);

    // subtitles
    if (subsOn && MS.drawCaption) MS.drawCaption(ctx, W, H, proj, t);

    // a small "HIGHLIGHTS" badge while the trailer plays
    if (proj.trailerEnd && t < proj.trailerEnd - 0.5) {
      const fs = Math.round(Math.min(W, H) * 0.032);
      ctx.save();
      ctx.font = `800 ${fs}px system-ui, sans-serif`;
      const label = '⚡ HIGHLIGHTS';
      const w = ctx.measureText(label).width + fs * 1.2, h = fs * 1.7;
      ctx.globalAlpha = Math.min(1, t / 0.4, (proj.trailerEnd - 0.5 - t) / 0.3);
      ctx.fillStyle = 'rgba(220, 30, 60, 0.9)';
      ctx.fillRect(fs, fs, w, h);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, fs * 1.6, fs + h / 2);
      ctx.restore();
    }

    // fade from / to black at the very start and end
    const total = P[P.length - 1].start + P[P.length - 1].dur;
    const edge = Math.min(t / 0.5, (total - t) / 0.8);
    if (edge < 1) {
      ctx.fillStyle = `rgba(0,0,0,${1 - clamp(edge, 0, 1)})`;
      ctx.fillRect(0, 0, W, H);
    }

    if (proj.style.watermark) {
      const fs = Math.round(Math.min(W, H) * 0.028);
      ctx.font = `600 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText(proj.style.watermark, W - fs, H - fs * 0.8);
    }
  };
})();
