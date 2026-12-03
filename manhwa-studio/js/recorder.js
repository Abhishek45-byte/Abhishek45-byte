/*
 * recorder.js — free voiceover: a teleprompter that shows each panel and its
 * line, and records your voice one panel at a time with the microphone.
 * Every clip is stored on its panel (p.clip), so each panel stays on screen
 * exactly as long as you speak — the same timing the AI voice uses.
 *
 * Keys: Space = record / stop and go to the next panel, R = redo,
 *       ← / → = previous / next, Esc = close.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  let ctx = null;
  async function decodeToMono(ab) {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE });
    const buf = await ctx.decodeAudioData(ab);
    const c0 = buf.getChannelData(0), c1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
    const out = new Int16Array(buf.length);
    for (let i = 0; i < buf.length; i++) {
      const v = c1 ? (c0[i] + c1[i]) * 0.5 : c0[i];
      out[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
    }
    return trim(out);
  }

  /** Cut the silence before/after speaking (and the key-press click at the end). */
  function trim(a) {
    const sr = MS.SAMPLE_RATE;
    const win = Math.round(sr * 0.02);
    let peak = 1;
    for (let i = 0; i < a.length; i += 7) peak = Math.max(peak, Math.abs(a[i]));
    const thr = Math.max(300, peak * 0.06);
    const loud = (i) => { let m = 0; for (let k = i; k < Math.min(a.length, i + win); k++) m = Math.max(m, Math.abs(a[k])); return m > thr; };
    let s = 0;
    while (s < a.length && !loud(s)) s += win;
    let e = a.length - Math.round(sr * 0.12); // drop the last 120 ms (key click)
    while (e > s && !loud(e - win)) e -= win;
    s = Math.max(0, s - Math.round(sr * 0.06));
    e = Math.min(a.length, e + Math.round(sr * 0.12));
    if (e - s < sr * 0.15) return new Int16Array(0); // nothing said
    const out = a.slice(s, e);
    const fade = Math.min(Math.round(sr * 0.01), out.length >> 1); // tiny fades, no clicks
    for (let i = 0; i < fade; i++) { out[i] = (out[i] * i) / fade; out[out.length - 1 - i] = (out[out.length - 1 - i] * i) / fade; }
    return out;
  }

  MS.Recorder = class {
    /**
     * opts: { panels, an, strip, startIndex, onChange(p), onClose(recordedCount) }
     */
    constructor(opts) {
      this.o = opts;
      this.i = Math.max(0, Math.min(opts.panels.length - 1, opts.startIndex || 0));
      this.stream = null;
      this.rec = null;
      this.recording = false;
      this.count = 0;
      this.build();
    }

    build() {
      const el = document.createElement('div');
      el.className = 'rec-overlay';
      el.innerHTML = `
        <div class="rec-box" role="dialog" aria-label="Record your voice">
          <div class="rec-top">
            <strong>🎙 Record your voice</strong>
            <span class="rec-count"></span>
            <button type="button" class="link rec-close">Close</button>
          </div>
          <div class="rec-main">
            <div class="rec-img"></div>
            <div class="rec-side">
              <div class="rec-text"></div>
              <div class="rec-level"><div></div></div>
              <div class="rec-status"></div>
              <div class="rec-btns">
                <button type="button" class="btn" data-a="prev">◀ Prev</button>
                <button type="button" class="btn primary rec-go" data-a="go">● Record</button>
                <button type="button" class="btn" data-a="redo">↺ Redo</button>
                <button type="button" class="btn" data-a="play">▶ Listen</button>
                <button type="button" class="btn" data-a="next">Skip ▶</button>
              </div>
              <p class="rec-help">Space: record / stop &amp; next · R: redo · ←/→: move · Esc: close. Speak naturally; silence at the start and end is cut automatically.</p>
            </div>
          </div>
        </div>`;
      document.body.appendChild(el);
      this.el = el;
      el.querySelector('.rec-close').addEventListener('click', () => this.close());
      el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => this.action(b.dataset.a)));
      this.onKey = (e) => {
        if (/INPUT|TEXTAREA/.test(e.target.tagName)) return;
        if (e.code === 'Space') { e.preventDefault(); this.action('go'); }
        else if (e.key === 'r' || e.key === 'R') this.action('redo');
        else if (e.key === 'ArrowLeft') this.action('prev');
        else if (e.key === 'ArrowRight') this.action('next');
        else if (e.key === 'Escape') this.close();
      };
      document.addEventListener('keydown', this.onKey, true);
      this.show();
    }

    async mic() {
      if (this.stream) return this.stream;
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      // level meter
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE });
      if (ctx.state === 'suspended') await ctx.resume();
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      ctx.createMediaStreamSource(this.stream).connect(an);
      const data = new Float32Array(an.fftSize);
      const bar = this.el.querySelector('.rec-level div');
      const tick = () => {
        if (!this.el) return;
        an.getFloatTimeDomainData(data);
        let m = 0;
        for (const v of data) m = Math.max(m, Math.abs(v));
        bar.style.width = Math.min(100, m * 140) + '%';
        bar.classList.toggle('hot', this.recording);
        requestAnimationFrame(tick);
      };
      tick();
      return this.stream;
    }

    show() {
      const P = this.o.panels, p = P[this.i];
      const done = P.filter((x) => x.clip && x.clip.length && x.clipText === x.narration).length;
      this.el.querySelector('.rec-count').textContent = `Panel ${this.i + 1} / ${P.length} · ${done} recorded`;
      const img = this.el.querySelector('.rec-img');
      img.innerHTML = '';
      img.appendChild(MS.makeThumb(this.o.an, p, 520, 560));
      if (this.o.strip) {
        const want = this.i;
        MS.preparePanel(this.o.strip, p).then((entry) => {
          if (!this.el || this.i !== want) return;
          const src = entry.canvas;
          const f = Math.min(1, 1000 / src.width, 1400 / src.height);
          const cv = document.createElement('canvas');
          cv.width = Math.round(src.width * f);
          cv.height = Math.round(src.height * f);
          cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
          img.innerHTML = '';
          img.appendChild(cv);
        }).catch(() => {});
      }
      this.el.querySelector('.rec-text').textContent = p.narration || '(No line for this panel — say something, or press Skip)';
      const has = p.clip && p.clip.length && p.clipText === p.narration;
      this.status(has ? `Recorded (${(p.clip.length / MS.SAMPLE_RATE).toFixed(1)} s). Space = record again.` : 'Ready. Press Space or ● Record and read the line.');
      this.el.querySelector('.rec-go').textContent = this.recording ? '■ Stop & next' : '● Record';
    }

    status(t) { this.el.querySelector('.rec-status').textContent = t; }

    async action(a) {
      try {
        if (a === 'go') return this.recording ? this.stop(true) : this.start();
        if (a === 'redo') { if (this.recording) await this.stop(false); return this.start(); }
        if (this.recording) await this.stop(false);
        if (a === 'prev' && this.i > 0) { this.i--; this.show(); }
        else if (a === 'next' && this.i < this.o.panels.length - 1) { this.i++; this.show(); }
        else if (a === 'play') this.listen();
      } catch (e) {
        console.error(e);
        this.status(e.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in the address bar and try again.' : 'Error: ' + e.message);
      }
    }

    async start() {
      const stream = await this.mic();
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const parts = [];
      this.rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      this.rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      this.recDone = new Promise((r) => (this.rec.onstop = () => r(new Blob(parts, { type: this.rec.mimeType }))));
      this.rec.start();
      this.recording = true;
      this.recPanel = this.i;
      this.show();
      this.status('● Recording… press Space when you finish the line.');
    }

    async stop(advance) {
      if (!this.rec) return;
      this.recording = false;
      this.rec.stop();
      const blob = await this.recDone;
      this.rec = null;
      const p = this.o.panels[this.recPanel];
      this.status('Processing…');
      const clip = await decodeToMono(await blob.arrayBuffer());
      if (!clip.length) {
        this.show();
        this.status('Nothing was heard. Check the microphone and press Space to try again.');
        return;
      }
      p.clip = clip;
      p.clipText = p.narration;
      p.clipSource = 'mic';
      this.count++;
      this.o.onChange && this.o.onChange(p);
      if (advance && this.i < this.o.panels.length - 1 && this.i === this.recPanel) this.i++;
      this.show();
    }

    listen() {
      const p = this.o.panels[this.i];
      if (!p.clip || !p.clip.length) return this.status('Nothing recorded for this panel yet.');
      const b = ctx.createBuffer(1, p.clip.length, MS.SAMPLE_RATE);
      const d = b.getChannelData(0);
      for (let k = 0; k < p.clip.length; k++) d[k] = p.clip[k] / 32768;
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(ctx.destination);
      src.start();
    }

    async close() {
      if (this.recording) await this.stop(false);
      document.removeEventListener('keydown', this.onKey, true);
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      this.el.remove();
      this.el = null;
      this.o.onClose && this.o.onClose(this.count);
    }
  };
})();
