/*
 * timeline.js — waveform + panel blocks. Drag a boundary between two panels to
 * fine-tune sync; click anywhere else to seek.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.Timeline = class {
    constructor(scroller, canvas, { onSeek, onBoundaryChange, canDrag, onDragRefused }) {
      this.scroller = scroller;
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.pps = 24; // pixels per second
      this.onSeek = onSeek;
      this.onBoundaryChange = onBoundaryChange;
      this.canDrag = canDrag || (() => true);
      this.onDragRefused = onDragRefused || (() => {});
      this.panels = [];
      this.va = null;
      this.pauses = [];
      this.time = 0;
      this.drag = null;
      canvas.addEventListener('pointerdown', (e) => this.down(e));
      canvas.addEventListener('pointermove', (e) => this.move(e));
      window.addEventListener('pointerup', () => this.up());
    }

    setData(panels, va, pauses) {
      this.panels = panels;
      this.va = va;
      this.pauses = pauses || [];
      this.resize();
    }

    total() {
      const P = this.panels;
      const pt = P.length ? P[P.length - 1].start + P[P.length - 1].dur : 0;
      return Math.max(pt, this.va ? this.va.duration : 0);
    }

    setZoom(pps) {
      this.pps = pps;
      this.resize();
    }

    resize() {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.min(30000, Math.max(this.scroller.clientWidth - 2, Math.ceil(this.total() * this.pps) + 20));
      this.cssW = w;
      this.cssH = 110;
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = this.cssH + 'px';
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(this.cssH * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.draw();
    }

    scale() {
      const tot = this.total();
      return tot > 0 ? (this.cssW - 20) / tot : this.pps;
    }
    xOf(t) {
      return 10 + t * this.scale();
    }
    tOf(x) {
      return Math.max(0, (x - 10) / this.scale());
    }

    setTime(t, follow) {
      this.time = t;
      this.draw();
      if (follow) {
        const x = this.xOf(t);
        const sl = this.scroller.scrollLeft, sw = this.scroller.clientWidth;
        if (x < sl + 40 || x > sl + sw - 40) this.scroller.scrollLeft = x - sw * 0.3;
      }
    }

    draw() {
      const ctx = this.ctx, W = this.cssW, H = this.cssH;
      const css = getComputedStyle(document.documentElement);
      const c = (n) => css.getPropertyValue(n).trim();
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = c('--tl-bg');
      ctx.fillRect(0, 0, W, H);

      // panel blocks
      const P = this.panels;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      P.forEach((p, i) => {
        const x0 = this.xOf(p.start), x1 = this.xOf(p.start + p.dur);
        ctx.fillStyle = i % 2 ? c('--tl-block-a') : c('--tl-block-b');
        ctx.fillRect(x0, 4, Math.max(1, x1 - x0 - 1), 30);
        if (x1 - x0 > 22) {
          ctx.fillStyle = c('--tl-text');
          ctx.fillText(String(i + 1), x0 + 5, 19);
        }
      });

      // waveform
      if (this.va) {
        const mid = 72, amp = 30;
        ctx.fillStyle = c('--tl-wave');
        const fr = this.va.frames, step = MS.FRAME;
        const x0 = Math.max(0, Math.floor(this.tOf(this.scroller.scrollLeft - 50) / step));
        const x1 = Math.min(fr, Math.ceil(this.tOf(this.scroller.scrollLeft + this.scroller.clientWidth + 50) / step));
        let lastX = -1, maxV = 0;
        for (let f = x0; f < x1; f++) {
          const x = Math.floor(this.xOf(f * step));
          maxV = Math.max(maxV, this.va.peak[f]);
          if (x !== lastX) {
            const h = Math.max(0.5, maxV * amp);
            ctx.fillRect(x, mid - h, 1, h * 2);
            lastX = x;
            maxV = 0;
          }
        }
        // pauses
        ctx.fillStyle = c('--tl-pause');
        for (const pz of this.pauses) {
          const a = this.xOf(pz.start), b = this.xOf(pz.end);
          ctx.fillRect(a, 40, Math.max(1, b - a), 64);
        }
      }

      // boundaries
      ctx.fillStyle = c('--tl-edge');
      for (let i = 1; i < P.length; i++) ctx.fillRect(this.xOf(P[i].start) - 1, 0, 2, H);

      // playhead
      ctx.fillStyle = c('--accent');
      ctx.fillRect(this.xOf(this.time) - 1, 0, 2, H);
    }

    hitBoundary(x) {
      const P = this.panels;
      for (let i = 1; i < P.length; i++) if (Math.abs(this.xOf(P[i].start) - x) <= 5) return i;
      return -1;
    }

    down(e) {
      const x = e.offsetX;
      const b = this.hitBoundary(x);
      if (b > 0 && !this.canDrag()) {
        this.onDragRefused();
        this.onSeek(this.tOf(x));
      } else if (b > 0) {
        this.drag = b;
        this.canvas.setPointerCapture(e.pointerId);
      } else {
        this.onSeek(this.tOf(x));
      }
    }

    move(e) {
      const x = e.offsetX;
      if (this.drag == null) {
        this.canvas.style.cursor = this.hitBoundary(x) > 0 && this.canDrag() ? 'ew-resize' : 'pointer';
        return;
      }
      const i = this.drag;
      const a = this.panels[i - 1], b = this.panels[i];
      const lo = a.start + 0.3, hi = b.start + b.dur - 0.3;
      let t = this.tOf(x);
      // snap to a nearby pause in the voiceover
      for (const pz of this.pauses) {
        if (Math.abs(this.xOf(pz.mid) - x) <= 8) { t = pz.mid; break; }
      }
      t = Math.max(lo, Math.min(hi, t));
      const end = b.start + b.dur;
      a.dur = t - a.start;
      b.start = t;
      b.dur = end - t;
      this.draw();
      this.onBoundaryChange(i);
    }

    up() {
      this.drag = null;
    }
  };
})();
