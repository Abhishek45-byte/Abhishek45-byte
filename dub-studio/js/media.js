/*
 * media.js — reading the video and writing the new one.
 *  - decodeAudio: the video's sound as Float32 at 48 kHz
 *  - openFrames:  frames in order, fast (WebCodecs + mp4box for MP4 / MOV),
 *                 or by seeking a <video> element (any other format, slower)
 *  - drawFrame:   one frame of the new video (format, zoom, subtitles)
 *  - exportMp4:   WebCodecs encoder + mp4-muxer
 */
(function () {
  const DS = (window.DS = window.DS || {});
  const SR = DS.SR;
  const tick = () => new Promise((r) => setTimeout(r, 0));

  /* ---------------- audio ---------------- */
  let actx = null;
  DS.audioCtx = () => (actx = actx || new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SR }));

  DS.decodeAudio = async function (file) {
    const ab = await file.arrayBuffer();
    let buf;
    try {
      buf = await DS.audioCtx().decodeAudioData(ab);
    } catch (e) {
      return null; // no sound track, or a sound format this browser cannot read
    }
    const L = buf.getChannelData(0);
    const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    let mono = L;
    if (R !== L) {
      mono = new Float32Array(L.length);
      for (let i = 0; i < L.length; i++) mono[i] = (L[i] + R[i]) * 0.5;
    }
    return { L, R, mono, duration: buf.duration };
  };

  /** Bytes of any audio file -> mono Float32 at 48 kHz. */
  DS.decodeClip = async function (ab) {
    const buf = await DS.audioCtx().decodeAudioData(ab.slice ? ab.slice(0) : ab);
    const n = buf.length, out = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
    }
    return out;
  };

  /* ---------------- frames: MP4 / MOV with WebCodecs ---------------- */
  function description(file, track) {
    const trak = file.getTrackById(track.id);
    for (const entry of trak.mdia.minf.stbl.stsd.entries) {
      const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
      if (box) {
        const s = new DataStream(undefined, 0, DataStream.BIG_ENDIAN);
        box.write(s);
        return new Uint8Array(s.buffer, 8);
      }
    }
    return undefined;
  }
  function rotationOf(track) {
    const m = track.matrix;
    if (!m) return 0;
    const a = m[0] | 0, b = m[1] | 0;
    const deg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
    return ((deg % 360) + 360) % 360;
  }

  async function demux(file) {
    if (typeof MP4Box === 'undefined' || typeof VideoDecoder === 'undefined') return null;
    if (!/mp4|quicktime|m4v|3gp/i.test(file.type) && !/\.(mp4|mov|m4v|3gp)$/i.test(file.name)) return null;
    const ab = await file.arrayBuffer();
    return new Promise((resolve) => {
      const mp4 = MP4Box.createFile();
      const samples = [];
      let track = null;
      mp4.onError = () => resolve(null);
      mp4.onReady = (info) => {
        track = info.videoTracks[0];
        if (!track) return resolve(null);
        mp4.setExtractionOptions(track.id, null, { nbSamples: 1000 });
        mp4.start();
      };
      mp4.onSamples = (id, user, s) => { for (const x of s) samples.push(x); };
      ab.fileStart = 0;
      try {
        mp4.appendBuffer(ab);
        mp4.flush();
      } catch (e) {
        return resolve(null);
      }
      if (!track) return resolve(null);
      resolve({ mp4, track, samples });
    });
  }

  async function mp4Frames(file) {
    const d = await demux(file);
    if (!d || !d.samples.length) return null;
    const { mp4, track, samples } = d;
    const config = {
      codec: track.codec.startsWith('vp08') ? 'vp8' : track.codec,
      codedWidth: track.video.width,
      codedHeight: track.video.height,
      description: description(mp4, track),
    };
    try {
      const s = await VideoDecoder.isConfigSupported(config);
      if (!s.supported) return null;
    } catch (e) {
      return null;
    }
    const queue = [];
    let wake = null, err = null;
    const dec = new VideoDecoder({
      output: (f) => { queue.push(f); if (wake) { wake(); wake = null; } },
      error: (e) => { err = e; if (wake) { wake(); wake = null; } },
    });
    dec.configure(config);
    let next = 0, flushed = false, cur = null;
    const feed = async () => {
      if (next >= samples.length) {
        if (!flushed) { flushed = true; await dec.flush().catch(() => {}); }
        return false;
      }
      const end = Math.min(samples.length, next + 8);
      for (; next < end; next++) {
        const s = samples[next];
        dec.decode(new EncodedVideoChunk({
          type: s.is_sync ? 'key' : 'delta',
          timestamp: Math.round((s.cts * 1e6) / s.timescale),
          duration: Math.round((s.duration * 1e6) / s.timescale),
          data: s.data,
        }));
        s.data = null; // free memory as we go
      }
      return true;
    };
    const secs = track.duration && track.timescale ? track.duration / track.timescale : 0;
    const fps = secs ? track.nb_samples / secs : 30;
    const rot = rotationOf(track);
    const w = track.video.width, h = track.video.height;
    return {
      kind: 'fast',
      width: rot % 180 ? h : w,
      height: rot % 180 ? w : h,
      rotation: rot,
      fps: Math.min(60, Math.max(10, fps || 30)),
      /** The frame showing at time t (seconds). Times must not go backwards. */
      async frameAt(t) {
        const us = t * 1e6;
        for (;;) {
          if (err) throw err;
          while (queue.length && queue[0].timestamp <= us + 500) {
            if (cur) cur.close();
            cur = queue.shift();
          }
          if (queue.length || flushed) return cur || queue[0] || null;
          if (dec.decodeQueueSize > 12) {
            await new Promise((r) => { wake = r; setTimeout(r, 50); });
            continue;
          }
          const more = await feed();
          if (more && !queue.length) await new Promise((r) => { wake = r; setTimeout(r, 30); });
        }
      },
      close() {
        if (cur) cur.close();
        for (const f of queue) f.close();
        try { dec.close(); } catch (e) { /* closed */ }
      },
    };
  }

  /* ---------------- frames: any format, by seeking ---------------- */
  async function elementFrames(url) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    await new Promise((ok, fail) => { v.onloadeddata = ok; v.onerror = () => fail(new Error('This browser cannot play this video file.')); });
    let last = -1;
    return {
      kind: 'seek',
      width: v.videoWidth,
      height: v.videoHeight,
      rotation: 0,
      fps: 30,
      async frameAt(t) {
        t = Math.min(t, v.duration - 0.001);
        if (Math.abs(t - last) > 0.001) {
          await new Promise((r) => {
            const done = () => { v.removeEventListener('seeked', done); r(); };
            v.addEventListener('seeked', done);
            v.currentTime = t;
          });
          last = t;
        }
        return v;
      },
      close() { v.removeAttribute('src'); v.load(); },
    };
  }

  DS.openFrames = async function (file, url, { allowFast = true } = {}) {
    if (allowFast) {
      try {
        const f = await mp4Frames(file);
        if (f) return f;
      } catch (e) { console.warn('fast decode failed, seeking instead', e); }
    }
    return elementFrames(url);
  };

  /* ---------------- drawing ---------------- */
  const blurCv = document.createElement('canvas');
  /**
   * o: { W, H, fit: 'blur'|'crop'|'fit', zoom, caption, capStyle, capSize }
   * img: VideoFrame or <video>; iw/ih: its shown size; rot: degrees
   */
  DS.drawFrame = function (ctx, img, iw, ih, rot, o) {
    const { W, H } = o;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (img) {
      const draw = (x, y, w, h) => {
        if (!rot) return ctx.drawImage(img, x, y, w, h);
        ctx.save();
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate((rot * Math.PI) / 180);
        if (rot % 180) ctx.drawImage(img, -h / 2, -w / 2, h, w);
        else ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
      };
      const cover = Math.max(W / iw, H / ih), contain = Math.min(W / iw, H / ih);
      const same = Math.abs(W / H - iw / ih) < 0.02;
      if (o.fit === 'blur' && !same) {
        // cheap blur: draw small, then stretch back up
        const bw = 48, bh = Math.max(1, Math.round((48 * H) / W));
        blurCv.width = bw; blurCv.height = bh;
        const b = blurCv.getContext('2d');
        const bs = Math.max(bw / iw, bh / ih);
        if (!rot) b.drawImage(img, (bw - iw * bs) / 2, (bh - ih * bs) / 2, iw * bs, ih * bs);
        else {
          b.save(); b.translate(bw / 2, bh / 2); b.rotate((rot * Math.PI) / 180);
          if (rot % 180) b.drawImage(img, (-ih * bs) / 2, (-iw * bs) / 2, ih * bs, iw * bs);
          else b.drawImage(img, (-iw * bs) / 2, (-ih * bs) / 2, iw * bs, ih * bs);
          b.restore();
        }
        ctx.save();
        ctx.imageSmoothingQuality = 'high';
        ctx.globalAlpha = 0.55;
        ctx.drawImage(blurCv, 0, 0, W, H);
        ctx.restore();
      }
      const s = (o.fit === 'crop' ? cover : contain) * (o.zoom || 1);
      const w = iw * s, h = ih * s;
      // zoom toward a point a little above the middle (faces)
      const cy = o.zoom > 1 ? 0.45 : 0.5;
      draw((W - w) / 2, (H - h) * cy, w, h);
    }
    if (o.caption) drawCaption(ctx, o.caption, W, H, o);
  };

  function wrap(ctx, text, maxW) {
    const words = text.split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }
  function drawCaption(ctx, text, W, H, o) {
    const portrait = H > W;
    const size = Math.round((portrait ? W * 0.062 : H * 0.052) * (o.capSize || 1));
    ctx.save();
    ctx.font = `800 ${size}px "Noto Sans", "Noto Sans Devanagari", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const lines = wrap(ctx, text, W * 0.86).slice(0, 3);
    const lh = size * 1.25;
    const y0 = H * (portrait ? 0.72 : 0.86) - ((lines.length - 1) * lh) / 2;
    lines.forEach((l, i) => {
      const y = y0 + i * lh;
      if (o.capStyle === 'box') {
        const tw = ctx.measureText(l).width + size * 0.6;
        ctx.fillStyle = 'rgba(0,0,0,.65)';
        ctx.fillRect(W / 2 - tw / 2, y - lh / 2, tw, lh);
        ctx.fillStyle = '#fff';
        ctx.fillText(l, W / 2, y);
      } else {
        ctx.strokeStyle = '#000';
        ctx.lineWidth = size * 0.18;
        ctx.strokeText(l, W / 2, y);
        ctx.fillStyle = o.capStyle === 'yellow' ? '#ffd60a' : '#fff';
        ctx.fillText(l, W / 2, y);
      }
    });
    ctx.restore();
  }

  /* ---------------- export ---------------- */
  async function pickVideoCodec(W, H, fps, bitrate) {
    const LEVELS = [['28', 8192, 245760], ['2a', 8704, 522240], ['32', 22080, 589824], ['33', 36864, 983040], ['34', 36864, 2073600]];
    const fs = Math.ceil(W / 16) * Math.ceil(H / 16);
    const lv = LEVELS.filter(([, a, b]) => fs <= a && fs * fps <= b).map(([x]) => x);
    const list = [];
    for (const prof of ['6400', '4d00', '4200']) for (const l of lv) list.push({ codec: `avc1.${prof}${l}`, mux: 'avc' });
    list.push({ codec: 'vp09.00.41.08', mux: 'vp9' }, { codec: 'av01.0.09M.08', mux: 'av1' });
    for (const c of list) {
      const cfg = { codec: c.codec, width: W, height: H, bitrate, framerate: fps };
      if (c.mux === 'avc') cfg.avc = { format: 'avc' };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return { cfg, mux: c.mux }; } catch (e) { /* next */ }
    }
    return null;
  }
  async function pickAudioCodec() {
    const base = { sampleRate: SR, numberOfChannels: 2, bitrate: 160000 };
    for (const [codec, mux] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      try { if ((await AudioEncoder.isConfigSupported({ ...base, codec })).supported) return { cfg: { ...base, codec }, mux }; } catch (e) { /* next */ }
    }
    return null;
  }

  DS.canExport = () => typeof VideoEncoder !== 'undefined' && typeof Mp4Muxer !== 'undefined';

  /**
   * opts: { frames (from openFrames), plan, audio {L,R}, W, H, fps, look(t, srcT, piece) -> draw options,
   *         fileHandle, onProgress, signal }
   */
  DS.exportMp4 = async function (opts) {
    const { frames, plan, audio, W, H, fps, onProgress, signal } = opts;
    const bitrate = Math.round(Math.min(20e6, Math.max(2.5e6, W * H * fps * 0.12)));
    const vc = await pickVideoCodec(W, H, fps, bitrate);
    if (!vc) throw new Error('This browser cannot make MP4 video. Use Chrome or Edge on a computer.');
    const ac = audio && typeof AudioEncoder !== 'undefined' ? await pickAudioCodec() : null;
    let stream = null, target;
    if (opts.fileHandle) {
      stream = await opts.fileHandle.createWritable();
      target = new Mp4Muxer.FileSystemWritableFileStreamTarget(stream);
    } else target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: vc.mux, width: W, height: H, frameRate: fps },
      audio: ac ? { codec: ac.mux, numberOfChannels: 2, sampleRate: SR } : undefined,
      fastStart: stream ? false : 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    let encErr = null;
    const stop = async () => {
      if (stream) await stream.abort().catch(() => {});
      throw new DOMException('Cancelled', 'AbortError');
    };

    if (ac) {
      onProgress && onProgress(0, 'Encoding the sound…');
      const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => (encErr = e) });
      aenc.configure(ac.cfg);
      const N = audio.L.length, step = 9600;
      for (let off = 0, k = 0; off < N; off += step, k++) {
        const n = Math.min(step, N - off);
        const data = new Float32Array(n * 2);
        data.set(audio.L.subarray(off, off + n), 0);
        data.set(audio.R.subarray(off, off + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((off / SR) * 1e6), data });
        aenc.encode(ad);
        ad.close();
        if (k % 50 === 0) {
          while (aenc.encodeQueueSize > 20) await new Promise((r) => setTimeout(r, 2));
          if (signal && signal.aborted) await stop();
        }
      }
      await aenc.flush();
      aenc.close();
      if (encErr) throw encErr;
    }

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { alpha: false });
    const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => (encErr = e) });
    venc.configure(vc.cfg);
    const total = Math.ceil(plan.total * fps);
    const hint = { k: 0 };
    const t0 = performance.now();
    for (let i = 0; i < total; i++) {
      if (signal && signal.aborted) { try { venc.close(); } catch (e) {} await stop(); }
      if (encErr) throw encErr;
      const t = i / fps;
      const { src, piece } = DS.srcTime(plan.pieces, t, hint);
      const img = await frames.frameAt(src);
      const iw = img ? (img.displayWidth || img.videoWidth) : 1, ih = img ? (img.displayHeight || img.videoHeight) : 1;
      const rot = frames.rotation;
      DS.drawFrame(ctx, img, rot % 180 ? ih : iw, rot % 180 ? iw : ih, rot, opts.look(t, src, piece));
      const vf = new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      venc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
      vf.close();
      while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 1));
      if (i % 10 === 0) {
        const el = (performance.now() - t0) / 1000, eta = (el / (i + 1)) * (total - i - 1);
        onProgress && onProgress((i + 1) / total, `Frame ${i + 1} of ${total} · about ${eta >= 60 ? Math.ceil(eta / 60) + ' min' : Math.ceil(eta) + ' s'} left`);
        await tick();
      }
    }
    await venc.flush();
    venc.close();
    if (encErr) throw encErr;
    muxer.finalize();
    if (stream) { await stream.close(); return null; }
    return new Blob([target.buffer], { type: 'video/mp4' });
  };
})();
