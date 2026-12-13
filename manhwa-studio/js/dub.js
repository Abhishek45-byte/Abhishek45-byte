/*
 * dub.js — dub a long English video (3 hours and more) into Hindi / Hinglish
 * with your Bunty voice (Mirli), in the browser.
 *
 *   1. English text: a subtitles file, free Whisper in this browser, or Gemini.
 *   2. Translation: the free AI from the Script step (Gemini or GLM key).
 *   3. Voice: every line spoken by Bunty, squeezed (pitch kept) to fit its time.
 *   4. Export: the original video picture (not re-encoded) + the dub (+ a little
 *      of the original sound), written straight to disk.
 *
 * Nothing holds the whole video in memory: the MP4 is read in 8 MB pieces, and
 * every step saves its progress (IndexedDB), so a closed tab carries on later.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const D = (MS.dub = {});
  const CLIP_RATE = 24000; // voice clips are stored at 24 kHz mono
  const CHUNK = 8 << 20;
  D.CLIP_RATE = CLIP_RATE;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const abortErr = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });
  const check = (signal) => { if (signal && signal.aborted) throw abortErr(); };

  /* ======================= storage (IndexedDB) ======================= */
  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open('ms-dub', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('proj'); r.result.createObjectStore('clips'); };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    return dbp;
  }
  async function idb(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req ? req.result : undefined);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('Could not save (is the disk full?).'));
    });
  }
  D.get = (store, key) => idb(store, 'readonly', (s) => s.get(key));
  D.put = (store, key, val) => idb(store, 'readwrite', (s) => s.put(val, key));
  D.delPrefix = (store, prefix) => idb(store, 'readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, prefix + '￿')));
  D.fingerprint = (f) => `${f.name}|${f.size}|${f.lastModified}`;
  D.clipKey = (fp, i) => `${fp}|${i}`;

  /* ======================= subtitles ======================= */
  const tc = (s) => {
    const m = String(s || '').trim().replace(',', '.').match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)/);
    return m ? (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : NaN;
  };
  const cleanLine = (l) => l
    .replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();

  /** Raw cues of an .srt / .vtt file: [{s, e, lines: [text]}]. */
  function rawCues(text) {
    const cues = [];
    for (const b of String(text).replace(/\r/g, '').replace(/^﻿/, '').split(/\n\s*\n/)) {
      const ls = b.split('\n');
      const k = ls.findIndex((l) => l.includes('-->'));
      if (k < 0) continue;
      const [a, z] = ls[k].split('-->');
      const s = tc(a), e = tc((z || '').trim().split(/\s+/)[0]);
      const lines = ls.slice(k + 1).map(cleanLine).filter(Boolean);
      if (!isFinite(s) || !isFinite(e) || !lines.length) continue;
      cues.push({ s, e: Math.max(e, s + 0.2), lines });
    }
    return cues.sort((x, y) => x.s - y.s);
  }

  /** English lines from a subtitles file, cleaned up and joined into sentences. */
  D.parseSubs = function (text) {
    const out = [];
    let prev = [];
    for (const c of rawCues(text)) {
      // YouTube's automatic captions repeat the previous line in the next cue
      const fresh = c.lines.filter((l) => !prev.includes(l));
      prev = c.lines;
      const t = fresh.join(' ').replace(/\[[^\]]*\]|\([^)]*\)|♪+/g, ' ').replace(/^\s*[-–]\s*/, '').replace(/\s+/g, ' ').trim();
      if (t && /[a-z0-9]/i.test(t)) out.push({ s: c.s, e: c.e, en: t });
    }
    for (let i = 0; i < out.length - 1; i++) if (out[i].e > out[i + 1].s) out[i].e = Math.max(out[i].s + 0.2, out[i + 1].s);
    return D.mergeLines(out);
  };

  /** Join pieces of one sentence (short gap, no full stop) into one line of at most ~9 s. */
  D.mergeLines = function (L, maxSec = 9, maxChars = 170) {
    const out = [];
    for (const l of L) {
      const p = out[out.length - 1];
      if (p && l.s - p.e < 0.35 && !/[.!?…"”]$/.test(p.en) && l.e - p.s <= maxSec && p.en.length + l.en.length < maxChars) {
        p.en += ' ' + l.en;
        p.e = l.e;
      } else out.push({ s: l.s, e: l.e, en: l.en });
    }
    return out;
  };

  const ts = (t) => {
    const ms = Math.max(0, Math.round(t * 1000));
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  D.toSrt = (L, key) => L.map((l, i) => `${i + 1}\n${ts(l.s)} --> ${ts(l.e)}\n${(l[key] || '').trim()}\n`).join('\n');

  /** Put an edited translation (.srt) back on the lines: by number if the counts match, else by time. */
  D.applySrt = function (lines, text, key) {
    const cues = rawCues(text);
    if (!cues.length) return 0;
    if (cues.length === lines.length) { cues.forEach((c, i) => (lines[i][key] = c.lines.join(' '))); return cues.length; }
    let n = 0;
    for (const l of lines) {
      let best = null, bo = 0;
      for (const c of cues) {
        const o = Math.min(l.e, c.e) - Math.max(l.s, c.s);
        if (o > bo) { bo = o; best = c; }
      }
      if (best) { l[key] = best.lines.join(' '); n++; }
    }
    return n;
  };

  /* ======================= MP4 reading ======================= */
  class Mp4Source {
    constructor(file) {
      this.file = file;
      this.pos = 0;
      this.info = null;
      this.err = null;
      this.flushed = false;
      this.handlers = {};
      this.mp = MP4Box.createFile();
      this.mp.onError = (e) => { this.err = new Error('This MP4 file could not be read: ' + e); };
      this.mp.onReady = (info) => { this.info = info; };
      this.mp.onSamples = (id, user, samples) => {
        const h = this.handlers[id];
        if (h) h(samples);
        // free the memory of these samples (and of the file pieces they came from)
        this.mp.releaseUsedSamples(id, samples[samples.length - 1].number + 1);
      };
    }
    async readChunk() {
      const start = this.pos, end = Math.min(this.file.size, start + CHUNK);
      const buf = await this.file.slice(start, end).arrayBuffer();
      buf.fileStart = start;
      const next = this.mp.appendBuffer(buf);
      if (this.err) throw this.err;
      this.pos = Number.isFinite(next) && next > start ? next : end;
    }
    async open() {
      if (typeof MP4Box === 'undefined') throw new Error('The MP4 reader did not load. Reload the page.');
      while (!this.info) {
        if (this.pos >= this.file.size) throw new Error('This is not an MP4 file the app can read. Convert it to MP4 (H.264 + AAC) first, e.g. with HandBrake.');
        await this.readChunk();
      }
      this.video = this.info.videoTracks[0] || null;
      this.audio = this.info.audioTracks[0] || null;
      this.duration = this.info.duration / this.info.timescale;
      return this;
    }
    /** Start reading samples from the start of the file. handlers: {trackId: fn(samples)} */
    start(handlers) {
      for (const id of Object.keys(handlers)) {
        this.handlers[id] = handlers[id];
        this.mp.setExtractionOptions(+id, null, { nbSamples: 100 });
      }
      // seek first, then start: start() hands out the samples already read, and a later seek would hand them out again
      const s = this.mp.seek(0, true);
      this.pos = s && Number.isFinite(s.offset) ? s.offset : 0;
      this.mp.start();
    }
    /** Read the next piece; false when the whole file has been read. */
    async pump() {
      if (this.pos >= this.file.size) {
        if (!this.flushed) { this.flushed = true; this.mp.flush(); }
        return false;
      }
      await this.readChunk();
      return true;
    }
    audioConfig() {
      const t = this.audio;
      const entry = this.mp.getTrackById(t.id).mdia.minf.stbl.stsd.entries[0];
      let codec = t.codec, description;
      if (/^mp4a/.test(codec)) {
        if (codec === 'mp4a') codec = 'mp4a.40.2';
        try {
          const dcd = entry.esds.esd.descs[0];
          const dsi = dcd && dcd.descs && dcd.descs[0];
          if (dsi && dsi.data) description = dsi.data;
        } catch (e) { /* no esds */ }
      } else if (/^opus/i.test(codec)) codec = 'opus';
      const cfg = { codec, sampleRate: t.audio.sample_rate, numberOfChannels: t.audio.channel_count };
      if (description) cfg.description = description;
      return cfg;
    }
    videoMeta() {
      const t = this.video;
      const entry = this.mp.getTrackById(t.id).mdia.minf.stbl.stsd.entries[0];
      const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
      let description;
      if (box) {
        const s = new DataStream(undefined, 0, DataStream.BIG_ENDIAN);
        box.write(s);
        description = new Uint8Array(s.buffer, 8); // without the box header
      }
      const c = t.codec;
      const kind = /^avc/.test(c) ? 'avc' : /^(hvc|hev)/.test(c) ? 'hevc' : /^vp09/.test(c) ? 'vp9' : /^av01/.test(c) ? 'av1' : null;
      return { kind, width: t.video.width, height: t.video.height, decoderConfig: { codec: c, codedWidth: t.video.width, codedHeight: t.video.height, description } };
    }
  }
  D.Mp4Source = Mp4Source;

  /** Quick look at a video file: {mp4, duration, video, audio, why}. */
  D.probe = async function (file) {
    try {
      const src = await new Mp4Source(file).open();
      const vm = src.video ? src.videoMeta() : null;
      let audioOk = false, why = '';
      if (src.audio && window.AudioDecoder) {
        const sup = await AudioDecoder.isConfigSupported(src.audioConfig()).catch(() => ({ supported: false }));
        audioOk = !!sup.supported;
        if (!audioOk) why = `this browser cannot read its sound (${src.audio.codec})`;
      } else if (!window.AudioDecoder) why = 'this browser has no WebCodecs (use Chrome or Edge)';
      else why = 'it has no sound track';
      return {
        mp4: true, duration: src.duration, width: vm && vm.width, height: vm && vm.height,
        videoCodec: src.video && src.video.codec, videoOk: !!(vm && vm.kind), audioCodec: src.audio && src.audio.codec, audioOk, why,
      };
    } catch (e) {
      // not MP4 (WebM, MKV…): only the length, from the browser
      const duration = await new Promise((res) => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.onloadedmetadata = () => { res(v.duration); URL.revokeObjectURL(v.src); };
        v.onerror = () => res(0);
        v.src = URL.createObjectURL(file);
      });
      return { mp4: false, duration: isFinite(duration) ? duration : 0, videoOk: false, audioOk: false, why: e.message };
    }
  };

  /* ======================= audio helpers ======================= */
  /** Streaming linear resampler for planar Float32 audio. */
  class Resampler {
    constructor(inRate, outRate, ch) { this.r = inRate / outRate; this.same = inRate === outRate; this.ch = ch; this.pos = 0; this.last = new Float32Array(ch); }
    push(planes) {
      if (this.same) return planes;
      const n = planes[0].length;
      if (!n) return planes.map(() => new Float32Array(0));
      const cnt = n - 1 - this.pos >= 0 ? Math.floor((n - 1 - this.pos) / this.r) + 1 : 0;
      const out = [];
      for (let c = 0; c < this.ch; c++) {
        const x = planes[c] || planes[0], o = new Float32Array(cnt), prev = this.last[c];
        let p = this.pos;
        for (let k = 0; k < cnt; k++, p += this.r) {
          const i = Math.floor(p), f = p - i;
          const a = i < 0 ? prev : x[i], b = i + 1 < n ? x[i + 1] : x[n - 1];
          o[k] = a + (b - a) * f;
        }
        out.push(o);
        this.last[c] = x[n - 1];
      }
      this.pos = this.pos + cnt * this.r - n;
      return out;
    }
  }
  D.Resampler = Resampler;

  function planesOf(ad) {
    const n = ad.numberOfFrames, ch = ad.numberOfChannels, out = [];
    for (let c = 0; c < ch; c++) {
      const a = new Float32Array(n);
      ad.copyTo(a, { planeIndex: c, format: 'f32-planar' });
      out.push(a);
    }
    ad.close();
    return out;
  }
  const concat = (parts, total) => {
    const o = new Float32Array(total);
    let k = 0;
    for (const p of parts) { o.set(p, k); k += p.length; }
    return o;
  };

  /**
   * The video's sound as mono pieces of about winSec seconds, cut at quiet moments:
   * yields {start, end, samples} at `rate`. Used to get the English text.
   */
  D.audioWindows = async function* (file, { rate = 16000, winSec = 240, signal } = {}) {
    const src = await new Mp4Source(file).open();
    if (!src.audio) throw new Error('This video has no sound track.');
    const cfg = src.audioConfig();
    const sup = await AudioDecoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
    if (!sup.supported) throw new Error(`This browser cannot read the video's sound (${cfg.codec}). Use Chrome or Edge.`);
    const rs = new Resampler(cfg.sampleRate, rate, 1);
    let parts = [], have = 0, startSec = 0, err = null;
    const dec = new AudioDecoder({
      output: (ad) => {
        const pl = planesOf(ad);
        const mono = new Float32Array(pl[0].length);
        for (const p of pl) for (let i = 0; i < mono.length; i++) mono[i] += p[i] / pl.length;
        const o = rs.push([mono])[0];
        if (o.length) { parts.push(o); have += o.length; }
      },
      error: (e) => { err = e; },
    });
    dec.configure(cfg);
    const queue = [];
    const handlers = { [src.audio.id]: (ss) => { for (const s of ss) queue.push(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((s.cts / s.timescale) * 1e6), duration: Math.round((s.duration / s.timescale) * 1e6), data: s.data })); } };
    // read (and drop) the picture too, so its part of the file is freed
    if (src.video) handlers[src.video.id] = () => {};
    src.start(handlers);
    const want = (winSec + 15) * rate;
    const cutAt = (buf) => {
      // the quietest 0.3 s within ±15 s of winSec
      const w = Math.round(0.3 * rate), step = Math.round(0.1 * rate);
      let best = winSec * rate, bestE = Infinity;
      for (let a = (winSec - 15) * rate; a + w < Math.min(buf.length, (winSec + 15) * rate); a += step) {
        let e = 0;
        for (let i = a; i < a + w; i += 4) e += buf[i] * buf[i];
        if (e < bestE) { bestE = e; best = a + (w >> 1); }
      }
      return best;
    };
    let more = true;
    while (true) {
      check(signal);
      if (err) throw new Error('Could not read the video sound: ' + err.message);
      while (queue.length && dec.decodeQueueSize < 64) dec.decode(queue.shift());
      if (have >= want) {
        const buf = concat(parts, have);
        const cut = cutAt(buf);
        const samples = buf.slice(0, cut);
        const rest = buf.slice(cut);
        parts = [rest]; have = rest.length;
        yield { start: startSec, end: startSec + samples.length / rate, samples };
        startSec += samples.length / rate;
        continue;
      }
      if (!queue.length) {
        if (more) more = await src.pump();
        else {
          await dec.flush();
          while (queue.length) { dec.decode(queue.shift()); await dec.flush(); }
          break;
        }
      } else await sleep(0);
    }
    dec.close();
    if (have > rate * 0.2) {
      const samples = concat(parts, have);
      yield { start: startSec, end: startSec + samples.length / rate, samples };
    }
  };

  /** 16-bit PCM WAV (mono). */
  function wavOf(samples, rate) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 32768 : s * 32767, true); }
    return new Blob([buf], { type: 'audio/wav' });
  }
  D.wavOf = wavOf;
  const b64 = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });

  /* ======================= 1. English text ======================= */
  /** Free speech-to-text in this browser (Whisper, runs in a worker). */
  const WHISPER_WORKER = `
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
env.allowLocalModels = false;
let asr = null;
async function load(model, device) {
  return pipeline('automatic-speech-recognition', model, {
    device,
    dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: (p) => { if (p.status === 'progress') self.postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total }); },
  });
}
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      let device = 'wasm';
      // use the graphics card only if there really is one (some browsers have navigator.gpu but no adapter, and loading then hangs)
      let adapter = null;
      try { adapter = navigator.gpu ? await Promise.race([navigator.gpu.requestAdapter(), new Promise((r) => setTimeout(() => r(null), 5000))]) : null; } catch (err) { adapter = null; }
      if (adapter) { try { asr = await load(m.model, 'webgpu'); device = 'webgpu'; } catch (err) { asr = null; } }
      if (!asr) asr = await load(m.model, 'wasm');
      self.postMessage({ type: 'ready', device });
    } else if (m.type === 'run') {
      const r = await asr(m.audio, { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 });
      self.postMessage({ type: 'done', id: m.id, chunks: r.chunks || [], text: r.text || '' });
    }
  } catch (err) { self.postMessage({ type: 'error', id: m.id, message: String((err && err.message) || err) }); }
};`;
  D.WHISPER_MODELS = { base: 'onnx-community/whisper-base.en', small: 'onnx-community/whisper-small.en' };
  let whisper = null; // { worker, model, device }
  async function whisperWorker(model, onStatus) {
    if (whisper && whisper.model === model) return whisper;
    if (whisper) whisper.worker.terminate();
    const url = URL.createObjectURL(new Blob([WHISPER_WORKER], { type: 'text/javascript' }));
    const worker = new Worker(url, { type: 'module' });
    const w = { worker, model, device: '', seq: 0, wait: {} };
    await new Promise((res, rej) => {
      const files = {};
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') {
          files[m.file] = [m.loaded || 0, m.total || 0];
          const [a, b] = Object.values(files).reduce((s, [x, y]) => [s[0] + x, s[1] + y], [0, 0]);
          onStatus && onStatus(`Downloading the free speech-to-text model (once, kept for next time): ${Math.round(a / 1e6)} of ${Math.round(b / 1e6) || '?'} MB…`);
        } else if (m.type === 'ready') { w.device = m.device; res(); }
        else if (m.type === 'error') rej(new Error('Speech-to-text could not start: ' + m.message));
        else if (w.wait[m.id]) { w.wait[m.id](m); delete w.wait[m.id]; }
      };
      worker.onerror = (e) => rej(new Error('Speech-to-text could not start: ' + (e.message || 'worker error') + '. Check your internet connection.'));
      worker.postMessage({ type: 'load', model });
    });
    worker.onmessage = (e) => { const m = e.data; if (w.wait[m.id]) { w.wait[m.id](m); delete w.wait[m.id]; } };
    whisper = w;
    return w;
  }
  async function whisperRun(w, samples, signal) {
    const id = ++w.seq;
    const m = await new Promise((res, rej) => {
      w.wait[id] = res;
      if (signal) signal.addEventListener('abort', () => { delete w.wait[id]; w.worker.terminate(); whisper = null; rej(abortErr()); }, { once: true });
      w.worker.postMessage({ type: 'run', id, audio: samples }, [samples.buffer]);
    });
    if (m.type === 'error') throw new Error('Speech-to-text failed: ' + m.message);
    return m.chunks;
  }
  // Whisper makes these up over music / silence
  const JUNK = /^(thank you\.?|thanks for watching!?|you|bye\.?|\.+|subtitles by.*|♪+)$/i;

  /** Ask Gemini to write down the English of one sound piece. */
  async function geminiListen(cfg, samples, rate, signal) {
    const dur = samples.length / rate;
    const prompt = `Transcribe all spoken English in this audio clip. The clip is ${dur.toFixed(1)} seconds long.
Return ONLY a JSON array, no other text: [{"s": start_seconds, "e": end_seconds, "t": "what was said"}]
- One item per sentence or short phrase, each at most 8 seconds long.
- Times are seconds from the start of THIS clip.
- Skip music, sound effects and silence. No speech at all: return [].`;
    const audio = await b64(wavOf(samples, rate));
    const text = await withRetry(() => MS.compatChat(cfg, prompt, [{ audio, format: 'wav' }], signal), signal);
    const arr = jsonArray(text);
    return arr.map((x) => ({ s: +x.s, e: +x.e, t: String(x.t || x.text || '').trim() })).filter((x) => isFinite(x.s) && isFinite(x.e) && x.t);
  }

  /**
   * English lines for the whole video. Resumes: proj.lines (so far) and proj.heardUntil.
   * o: { method: 'whisper'|'gemini', model, cfg, onProgress(frac, msg), save(), signal }
   */
  D.transcribe = async function (file, proj, o) {
    const rate = 16000;
    const winSec = o.method === 'gemini' ? 240 : 300;
    proj.lines = proj.lines || [];
    proj.heardUntil = proj.heardUntil || 0;
    const total = proj.duration || 1;
    let w = null;
    if (o.method === 'whisper') w = await whisperWorker(o.model || D.WHISPER_MODELS.base, (m) => o.onProgress(proj.heardUntil / total, m));
    const t0 = performance.now(); let heardNow = 0;
    for await (const win of D.audioWindows(file, { rate, winSec, signal: o.signal })) {
      check(o.signal);
      if (win.end <= proj.heardUntil + 0.5) { o.onProgress(win.end / total, `Skipping the part already done (${fmt(win.end)})…`); continue; }
      const left = total - win.start, speed = heardNow ? heardNow / ((performance.now() - t0) / 1000) : 0;
      o.onProgress(win.start / total, `Listening ${fmt(win.start)}–${fmt(win.end)} of ${fmt(total)}${speed ? ` · about ${fmt(left / speed)} left` : ''}${w ? ` (${w.device === 'webgpu' ? 'graphics card' : 'processor'})` : ''}…`);
      const snap = snapper(win.samples, rate); // before the sound is handed to the worker
      let got = [];
      if (w) {
        const chunks = await whisperRun(w, win.samples, o.signal);
        got = chunks.map((c) => ({ s: c.timestamp[0], e: c.timestamp[1] == null ? win.end - win.start : c.timestamp[1], t: String(c.text || '').trim() }));
      } else got = await geminiListen(o.cfg, win.samples, rate, o.signal);
      const lines = got
        .filter((x) => x.t && !JUNK.test(x.t) && /[a-z0-9]/i.test(x.t))
        .map((x) => {
          const [a, z] = snap(Math.max(0, x.s), Math.max(x.s + 0.3, x.e));
          return { s: win.start + a, e: win.start + z, en: x.t.replace(/\s+/g, ' ') };
        });
      for (const l of lines) {
        const p = proj.lines[proj.lines.length - 1];
        if (p && p.en === l.en && l.s - p.e < 2) continue; // repeated
        if (p && l.s < p.e) l.s = p.e; // no overlap
        if (l.e > l.s + 0.2) proj.lines.push(l);
      }
      proj.heardUntil = win.end;
      heardNow += win.end - win.start;
      await o.save();
    }
    proj.lines = D.mergeLines(proj.lines);
    proj.heardUntil = total;
    proj.heardAll = true;
    await o.save();
    return proj.lines;
  };

  /**
   * Speech-to-text times are rough (Whisper often starts a line at 0 when the talking starts later):
   * move each start to where the sound really begins, and each end to where it stops.
   */
  function snapper(x, rate) {
    const F = Math.round(rate * 0.02), n = Math.floor(x.length / F), rms = new Float32Array(n);
    for (let f = 0; f < n; f++) { let e = 0; for (let i = f * F; i < (f + 1) * F; i++) e += x[i] * x[i]; rms[f] = Math.sqrt(e / F); }
    const sorted = Array.from(rms).sort((a, b) => a - b);
    const loud = sorted[Math.floor(n * 0.95)] || 0;
    const thr = Math.max(0.004, loud * 0.12);
    return (a, z) => {
      const fa = Math.floor(a / 0.02), fz = Math.min(n, Math.ceil(z / 0.02));
      let s = fa; while (s < Math.min(fz, fa + 200) && rms[s] < thr) s++; // look up to 4 s ahead
      let e = fz - 1; while (e > s && e > fz - 150 && rms[e] < thr) e--; // and up to 3 s back
      if (s >= fz || e <= s) return [a, z];
      return [Math.max(a, s * 0.02 - 0.08), Math.min(z, (e + 1) * 0.02 + 0.12)];
    };
  }

  const fmt = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(x).padStart(2, '0')}`;
  };
  D.fmt = fmt;

  function jsonArray(text) {
    const t = String(text || '').replace(/```(?:json)?/gi, '');
    const a = t.indexOf('['), b = t.lastIndexOf(']');
    if (a < 0 || b <= a) return [];
    try { const j = JSON.parse(t.slice(a, b + 1)); return Array.isArray(j) ? j : []; } catch (e) { return []; }
  }

  /** Free AI services limit requests per minute: wait and try again. */
  async function withRetry(fn, signal, tries = 6) {
    for (let k = 0; ; k++) {
      try { return await fn(); } catch (e) {
        if (e.name === 'AbortError' || k >= tries - 1 || !/rate limit|429|busy|overload|503|502|500|timeout|try again|network/i.test(e.message)) throw e;
        for (let s = 0; s < 20 * (k + 1); s++) { check(signal); await sleep(1000); }
      }
    }
  }

  /* ======================= 2. translation ======================= */
  const LANGS = {
    hindi: 'Hindi written in Devanagari script (simple, everyday spoken Hindi; common English words like phone or boss may stay)',
    hinglish: 'Hinglish: everyday spoken Hindi written in Roman (English) letters, mixing English words the way young Indians talk',
  };
  /**
   * Translate every line without a translation. o: { cfg, lang, onProgress(frac,msg), save(), signal }
   */
  D.translate = async function (lines, o) {
    const B = 40;
    const lang = LANGS[o.lang] || LANGS.hindi;
    for (let b = 0; b < lines.length; b += B) {
      check(o.signal);
      const ids = [];
      for (let i = b; i < Math.min(lines.length, b + B); i++) if (!lines[i].hi) ids.push(i);
      if (!ids.length) continue;
      o.onProgress(b / lines.length, `Translating lines ${b + 1}–${Math.min(lines.length, b + B)} of ${lines.length}…`);
      for (let attempt = 0; attempt < 2 && ids.some((i) => !lines[i].hi); attempt++) {
        const todo = ids.filter((i) => !lines[i].hi);
        const before = lines.slice(Math.max(0, todo[0] - 4), todo[0]).map((l) => l.en).join(' ');
        const items = todo.map((i) => {
          const sec = Math.max(0.6, (lines[i + 1] ? Math.min(lines[i + 1].s, lines[i].e + 1.5) : lines[i].e + 1.5) - lines[i].s);
          return { i, sec: +sec.toFixed(1), max_words: Math.max(2, Math.round(sec * 2.6)), en: lines[i].en };
        });
        const prompt = `You translate an English video for a Hindi voice-over (dubbing). Write ${lang}.
Each line is spoken by one voice actor in the time "sec", so keep it natural, short and spoken (at most "max_words" words; shorter than the English is fine). Keep the meaning, names and numbers. No notes, no quotes around lines.
${before ? `Just before these lines: "${before}"\n` : ''}Lines:
${JSON.stringify(items)}
Answer with ONLY a JSON array, one item for every line: [{"i": <same i>, "t": "<translation>"}]`;
        const text = await withRetry(() => MS.compatChat(o.cfg, prompt, null, o.signal), o.signal);
        for (const x of jsonArray(text)) {
          const i = +x.i;
          if (todo.includes(i) && x.t && String(x.t).trim()) lines[i].hi = String(x.t).replace(/\s+/g, ' ').trim();
        }
      }
      await o.save();
    }
    const missing = lines.filter((l) => !l.hi).length;
    if (missing) throw new Error(`${missing} line(s) were not translated. Press Translate again to finish them.`);
  };

  /* ======================= 3. voice ======================= */
  async function decodeClip(ab) {
    const ctx = new OfflineAudioContext(1, 1, CLIP_RATE);
    const buf = await ctx.decodeAudioData(ab);
    const ch = [];
    for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
    const out = new Float32Array(buf.length);
    for (const c of ch) for (let i = 0; i < out.length; i++) out[i] += c[i] / ch.length;
    // trim quiet start / end (keep 30 ms)
    let s = 0, e = out.length;
    while (s < e && Math.abs(out[s]) < 0.012) s++;
    while (e > s && Math.abs(out[e - 1]) < 0.012) e--;
    return out.slice(Math.max(0, s - 720), Math.min(out.length, e + 720));
  }

  /** Make speech faster without changing its pitch (WSOLA). rate > 1 = shorter. */
  D.stretch = function (x, rate) {
    const N = 768, H = N / 2, tol = 192;
    if (rate <= 1.001 || x.length < N * 2) return x;
    const outLen = Math.floor(x.length / rate);
    const y = new Float32Array(outLen + N);
    const w = new Float32Array(N);
    for (let k = 0; k < N; k++) w[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / N);
    let prev = -1;
    for (let o = 0; o < outLen; o += H) {
      const nominal = Math.round(o * rate);
      let best = nominal;
      if (prev >= 0 && prev + H + H <= x.length) {
        const nat = prev + H;
        let bestC = -Infinity;
        for (let d = -tol; d <= tol; d += 3) {
          const c0 = nominal + d;
          if (c0 < 0 || c0 + N > x.length) continue;
          let c = 0;
          for (let k = 0; k < H; k += 3) c += x[nat + k] * x[c0 + k];
          if (c > bestC) { bestC = c; best = c0; }
        }
      }
      best = Math.max(0, Math.min(x.length - N, best));
      for (let k = 0; k < N; k++) y[o + k] += x[best + k] * w[k];
      prev = best;
    }
    return y.subarray(0, outLen);
  };

  /** Seconds a line may last: until the next line starts (or 1.5 s after its own end). */
  D.slotOf = (lines, i) => {
    const l = lines[i], n = lines[i + 1];
    return Math.max(l.e - l.s, (n ? n.s : l.e + 1.5) - l.s - 0.06);
  };
  const MAX_SQUEEZE = 1.35;

  /**
   * Bunty speaks every translated line not yet spoken. Clips go to IndexedDB;
   * line.vtext / line.vlen remember what was spoken. o: { tcfg, onProgress, save, signal }
   */
  D.voiceAll = async function (fp, lines, o) {
    let made = 0, failed = 0, firstErr = null;
    const todo = lines.map((l, i) => i).filter((i) => lines[i].hi && lines[i].vtext !== lines[i].hi);
    const t0 = performance.now();
    for (let k = 0; k < todo.length; k++) {
      check(o.signal);
      const i = todo[k], l = lines[i], text = l.hi.trim();
      const per = made ? (performance.now() - t0) / 1000 / made : 0;
      o.onProgress(k / todo.length, `Bunty is speaking line ${k + 1} of ${todo.length}${per ? ` · about ${fmt(per * (todo.length - k))} left` : ''}…`);
      try {
        const ab = await MS.synth(o.tcfg, text, lines[i - 1] && lines[i - 1].hi, lines[i + 1] && lines[i + 1].hi, o.signal);
        let pcm = await decodeClip(ab);
        const len = pcm.length / CLIP_RATE, slot = D.slotOf(lines, i);
        if (len > slot) pcm = D.stretch(pcm, Math.min(MAX_SQUEEZE, len / slot));
        const i16 = new Int16Array(pcm.length);
        for (let j = 0; j < pcm.length; j++) { const v = Math.max(-1, Math.min(1, pcm[j])); i16[j] = v < 0 ? v * 32768 : v * 32767; }
        await D.put('clips', D.clipKey(fp, i), i16);
        l.vtext = l.hi;
        l.vlen = i16.length / CLIP_RATE;
        delete l.verr;
        made++;
        if (made % 10 === 0) await o.save();
      } catch (e) {
        if (e.name === 'AbortError') { await o.save(); throw e; }
        failed++;
        l.verr = e.message;
        firstErr = firstErr || e;
        // Mirli is closed / refuses: stop at once instead of failing every line
        if ((made === 0 && failed >= 2) || /Could not reach Mirli|refused this page|access token/i.test(e.message)) { await o.save(); throw e; }
      }
    }
    await o.save();
    return { made, failed, firstErr };
  };
  D.voicedCount = (lines) => lines.filter((l) => l.hi && l.vtext === l.hi).length;

  /* ======================= 4. export ======================= */
  /** When each spoken line plays (a line that is still too long pushes the next one a little). */
  D.schedule = function (lines) {
    const out = [];
    let end = 0;
    lines.forEach((l, i) => {
      if (!l.hi || l.vtext !== l.hi || !l.vlen) return;
      const s = Math.max(l.s, end + 0.08);
      out.push({ i, s, e: s + l.vlen });
      end = s + l.vlen;
    });
    return out;
  };

  async function pickAudioEncoder(R) {
    const tries = [
      { mux: 'aac', cfg: { codec: 'mp4a.40.2', sampleRate: R, numberOfChannels: 2, bitrate: 160000 } },
      { mux: 'opus', cfg: { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 } },
    ];
    for (const t of tries) {
      const s = await AudioEncoder.isConfigSupported(t.cfg).catch(() => ({ supported: false }));
      if (s.supported) return t;
    }
    throw new Error('This browser cannot make audio for a video file. Use Chrome or Edge on a computer.');
  }

  /** Original sound, decoded on demand at rate R (stereo planes), kept only as far as needed. */
  class OrigSound {
    constructor(src, R) {
      this.cfg = src.audioConfig();
      this.R = R;
      this.queue = [];
      this.parts = [[], []];
      this.have = 0; // samples decoded (at R) from the start
      this.base = 0; // sample index of the first kept sample
      this.ended = false;
      this.err = null;
      this.rs = new Resampler(this.cfg.sampleRate, R, 2);
      this.dec = new AudioDecoder({
        output: (ad) => {
          const pl = planesOf(ad);
          const st = this.rs.push([pl[0], pl[1] || pl[0]]);
          if (st[0].length) { this.parts[0].push(st[0]); this.parts[1].push(st[1]); this.have += st[0].length; }
          if (this.wake) this.wake();
        },
        error: (e) => { this.err = e; },
      });
      this.dec.configure(this.cfg);
    }
    onSamples(ss) { for (const s of ss) this.queue.push(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((s.cts / s.timescale) * 1e6), duration: Math.round((s.duration / s.timescale) * 1e6), data: s.data })); }
    /** Make sure samples up to `upTo` are decoded. pump() reads more of the file. */
    async fill(upTo, pump, srcDone) {
      let flushed = false;
      while (this.have < upTo && !this.ended) {
        if (this.err) throw new Error('Could not read the original sound: ' + this.err.message);
        if (this.queue.length && this.dec.decodeQueueSize < 32) { while (this.queue.length && this.dec.decodeQueueSize < 32) this.dec.decode(this.queue.shift()); continue; }
        if (!this.queue.length && !srcDone()) { await pump(); continue; }
        if (!this.queue.length && srcDone()) {
          if (!flushed) { await this.dec.flush(); flushed = true; continue; }
          this.ended = true;
          break;
        }
        await new Promise((r) => { this.wake = r; setTimeout(r, 30); });
        this.wake = null;
      }
    }
    /** Copy samples [a, b) into L / R arrays (adds, times gain), then forget what is before b. */
    mixInto(a, b, L, Rt, gain) {
      let idx = this.base, p = 0;
      const P0 = this.parts[0], P1 = this.parts[1];
      while (p < P0.length && idx + P0[p].length <= a) { idx += P0[p].length; p++; }
      for (let q = p; q < P0.length && idx < b; q++) {
        const x0 = P0[q], x1 = P1[q];
        const from = Math.max(a, idx), to = Math.min(b, idx + x0.length);
        for (let t = from; t < to; t++) { L[t - a] += x0[t - idx] * gain; Rt[t - a] += x1[t - idx] * gain; }
        idx += x0.length;
      }
      // drop parts that are fully before b
      while (P0.length && this.base + P0[0].length <= b) { this.base += P0[0].length; P0.shift(); P1.shift(); }
    }
    close() { try { this.dec.close(); } catch (e) { /* closed */ } }
  }

  /**
   * Write the dubbed video (or only the dubbed sound).
   * o: { file, fp, lines, duration, origVol (0..1), video (bool), writable (FileSystemWritableFileStream or null), onProgress, signal }
   * Returns a Blob when there is no writable.
   */
  D.exportDub = async function (o) {
    if (!window.AudioEncoder) throw new Error('This browser cannot make video files. Use Chrome or Edge on a computer.');
    let src = null;
    try { src = await new Mp4Source(o.file).open(); } catch (e) { if (o.video) throw e; }
    const wantVideo = !!(o.video && src && src.video);
    if (o.video && !wantVideo) throw new Error('This video has no picture track the app can copy.');
    const vm = wantVideo ? src.videoMeta() : null;
    if (wantVideo && !vm.kind) throw new Error(`The video's picture format (${src.video.codec}) cannot be copied. Convert it to MP4 (H.264) first.`);
    let useOrig = !!(src && src.audio && o.origVol > 0);
    if (useOrig) {
      const sup = await AudioDecoder.isConfigSupported(src.audioConfig()).catch(() => ({ supported: false }));
      if (!sup.supported) useOrig = false;
    }
    const enc0 = await pickAudioEncoder(48000);
    const R = enc0.cfg.sampleRate;
    // write to the chosen file ourselves, so a full disk stops the work at once with a clear message
    let writeErr = null, pending = Promise.resolve(), queued = 0;
    const target = o.writable
      ? new Mp4Muxer.StreamTarget({
        chunked: true,
        chunkSize: 16 << 20,
        onData: (data, position) => {
          const copy = data.slice();
          queued += copy.byteLength;
          pending = pending.then(() => (writeErr ? null : o.writable.write({ type: 'write', data: copy, position })))
            .catch((e) => { writeErr = writeErr || e; })
            .finally(() => { queued -= copy.byteLength; });
        },
      })
      : new Mp4Muxer.ArrayBufferTarget();
    const writeProblem = () => new Error(/quota|space|full/i.test(writeErr.message)
      ? 'Not enough free disk space to save the video (it needs about as much space as the original). Free some space and press Save again; the Bunty lines are kept.'
      : 'Could not write the video file: ' + writeErr.message);
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: wantVideo ? { codec: vm.kind, width: vm.width, height: vm.height } : undefined,
      audio: { codec: enc0.mux, sampleRate: R, numberOfChannels: 2 },
      fastStart: o.writable ? false : 'in-memory',
      firstTimestampBehavior: 'cross-track-offset',
    });
    let encErr = null;
    const enc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { encErr = e; } });
    enc.configure(enc0.cfg);

    const orig = useOrig ? new OrigSound(src, R) : null;
    let firstVideo = true, srcDone = !src || (!wantVideo && !orig);
    if (!srcDone) {
      const h = {};
      if (src.video) {
        h[src.video.id] = wantVideo
          ? (ss) => {
            for (const s of ss) {
              const pts = (s.cts / s.timescale) * 1e6, cto = ((s.cts - s.dts) / s.timescale) * 1e6;
              muxer.addVideoChunkRaw(s.data, s.is_sync ? 'key' : 'delta', pts, (s.duration / s.timescale) * 1e6, firstVideo ? { decoderConfig: vm.decoderConfig } : undefined, cto);
              firstVideo = false;
            }
          }
          : () => {};
      }
      if (src.audio) h[src.audio.id] = orig ? (ss) => orig.onSamples(ss) : () => {};
      src.start(h);
    }
    const pump = async () => { if (!srcDone) srcDone = !(await src.pump()); };

    const sched = D.schedule(o.lines);
    const total = Math.max(o.duration || 0, src ? src.duration : 0, sched.length ? sched[sched.length - 1].e : 0);
    const T = Math.ceil(total * R);
    const BLOCK = R; // 1 s
    const cache = new Map(); // line index → Float32Array at R
    let next = 0; // first schedule item not yet finished
    const up = R / CLIP_RATE;
    async function clipAt(it) {
      if (cache.has(it.i)) return cache.get(it.i);
      const i16 = await D.get('clips', D.clipKey(o.fp, it.i));
      if (!i16) { cache.set(it.i, null); return null; }
      const n = Math.floor(i16.length * up), f = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const p = k / up, j = Math.floor(p), fr = p - j;
        const a = i16[j] / 32768, b = (j + 1 < i16.length ? i16[j + 1] : i16[j]) / 32768;
        f[k] = a + (b - a) * fr;
      }
      cache.set(it.i, f);
      return f;
    }
    const gainO = o.origVol || 0;
    for (let b0 = 0; b0 < T; b0 += BLOCK) {
      check(o.signal);
      if (encErr) throw new Error('Audio encoding failed: ' + encErr.message);
      if (writeErr) throw writeProblem();
      if (queued > 64 << 20) await pending; // the disk is slower than us: wait for it
      const b1 = Math.min(T, b0 + BLOCK), n = b1 - b0;
      const t1 = b1 / R;
      // copy the picture up to here (keeps reading the file in order)
      if (wantVideo) while (!srcDone && pendingVideoBehind(src, t1)) await pump();
      const L = new Float32Array(n), Rt = new Float32Array(n);
      if (orig) { await orig.fill(b1, pump, () => srcDone); orig.mixInto(b0, b1, L, Rt, gainO); }
      // the dub
      while (next < sched.length && sched[next].e * R <= b0) { cache.delete(sched[next].i); next++; }
      for (let k = next; k < sched.length && sched[k].s * R < b1; k++) {
        const it = sched[k], f = await clipAt(it);
        if (!f) continue;
        const s0 = Math.round(it.s * R);
        const from = Math.max(b0, s0), to = Math.min(b1, s0 + f.length);
        for (let t = from; t < to; t++) { const v = f[t - s0]; L[t - b0] += v; Rt[t - b0] += v; }
      }
      for (let t = 0; t < n; t++) { L[t] = Math.max(-1, Math.min(1, L[t])); Rt[t] = Math.max(-1, Math.min(1, Rt[t])); }
      const data = new Float32Array(n * 2);
      data.set(L, 0); data.set(Rt, n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: R, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((b0 / R) * 1e6), data });
      enc.encode(ad);
      ad.close();
      while (enc.encodeQueueSize > 6) await sleep(5);
      if ((b0 / BLOCK) % 5 === 0) {
        o.onProgress(b0 / T, `Making the dubbed ${wantVideo ? 'video' : 'sound'}: ${fmt(b0 / R)} of ${fmt(total)}…`);
        await sleep(0);
      }
    }
    // the rest of the picture
    while (!srcDone) {
      check(o.signal);
      if (writeErr) throw writeProblem();
      if (queued > 64 << 20) await pending;
      await pump();
    }
    await enc.flush();
    enc.close();
    if (orig) orig.close();
    if (encErr) throw new Error('Audio encoding failed: ' + encErr.message);
    muxer.finalize();
    o.onProgress(1, 'Saving…');
    if (o.writable) {
      await pending;
      if (writeErr) throw writeProblem();
      await o.writable.close();
      return null;
    }
    return new Blob([target.buffer], { type: wantVideo ? 'video/mp4' : 'audio/mp4' });
  };
  /** True while the picture copied so far is behind time t (seconds). */
  function pendingVideoBehind(src, t) {
    const trak = src.mp.getTrackById(src.video.id);
    const n = trak.nextSample || 0;
    if (n >= trak.samples.length) return false;
    const s = trak.samples[n];
    return s.dts / s.timescale < t + 1;
  }
})();
