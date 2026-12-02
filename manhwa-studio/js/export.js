/*
 * export.js — renders the whole video.
 *  Fast path: WebCodecs encoder + mp4-muxer -> .mp4 (faster than real time).
 *  Fallback:  MediaRecorder in real time -> .webm.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  const tick = () => new Promise((r) => setTimeout(r, 0));

  async function pickVideoCodec(W, H, fps, bitrate) {
    // H.264 levels: [hex, max frame size in macroblocks, max macroblocks per second]
    const LEVELS = [['28', 8192, 245760], ['2a', 8704, 522240], ['32', 22080, 589824], ['33', 36864, 983040], ['34', 36864, 2073600]];
    const fs = Math.ceil(W / 16) * Math.ceil(H / 16);
    const avcLevels = LEVELS.filter(([, maxFs, maxMbps]) => fs <= maxFs && fs * fps <= maxMbps).map(([lv]) => lv);
    const big = W * H > 2560 * 1440;
    const list = [];
    for (const prof of ['6400', '4d00', '4200']) for (const lv of avcLevels) list.push({ codec: `avc1.${prof}${lv}`, mux: 'avc' });
    list.push(
      { codec: big ? 'vp09.00.51.08' : 'vp09.00.41.08', mux: 'vp9' },
      { codec: big ? 'av01.0.12M.08' : 'av01.0.09M.08', mux: 'av1' }
    );
    for (const c of list) {
      const cfg = { codec: c.codec, width: W, height: H, bitrate, framerate: fps };
      if (c.mux === 'avc') cfg.avc = { format: 'avc' };
      try {
        const s = await VideoEncoder.isConfigSupported(cfg);
        if (s.supported) return { cfg, mux: c.mux };
      } catch (e) { /* try next */ }
    }
    return null;
  }

  async function pickAudioCodec() {
    const base = { sampleRate: MS.SAMPLE_RATE, numberOfChannels: 2, bitrate: 160000 };
    for (const [codec, mux] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      try {
        const s = await AudioEncoder.isConfigSupported({ ...base, codec });
        if (s.supported) return { cfg: { ...base, codec }, mux };
      } catch (e) { /* next */ }
    }
    return null;
  }

  MS.canFastExport = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

  /**
   * opts: { proj, W, H, fps, bitrate, audio: {voice, music, envelope}, total,
   *         fileHandle (optional, from showSaveFilePicker), onProgress, signal }
   * Returns a Blob (or null if written straight to a file handle).
   */
  MS.exportMp4 = async function (opts) {
    const { proj, W, H, fps, bitrate, audio, total, onProgress, signal } = opts;
    const vc = await pickVideoCodec(W, H, fps, bitrate);
    if (!vc) throw new Error('This browser cannot encode video. Use Chrome or Edge.');
    const hasAudio = !!(audio && (audio.voice || audio.music));
    const ac = hasAudio && typeof AudioEncoder !== 'undefined' ? await pickAudioCodec() : null;

    let stream = null, target;
    if (opts.fileHandle) {
      stream = await opts.fileHandle.createWritable();
      target = new Mp4Muxer.FileSystemWritableFileStreamTarget(stream);
    } else {
      target = new Mp4Muxer.ArrayBufferTarget();
    }
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: vc.mux, width: W, height: H, frameRate: fps },
      audio: ac ? { codec: ac.mux, numberOfChannels: 2, sampleRate: MS.SAMPLE_RATE } : undefined,
      fastStart: stream ? false : 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let encError = null;
    // ---- audio first (fast) ----
    if (ac) {
      onProgress && onProgress(0, 'Encoding audio…');
      const aenc = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => (encError = e),
      });
      aenc.configure(ac.cfg);
      let n = 0;
      for (const [L, R, off] of MS.mixChunks({ ...audio, totalSec: total, chunk: 9600 })) {
        const data = new Float32Array(L.length * 2);
        data.set(L, 0);
        data.set(R, L.length);
        const ad = new AudioData({
          format: 'f32-planar',
          sampleRate: MS.SAMPLE_RATE,
          numberOfFrames: L.length,
          numberOfChannels: 2,
          timestamp: Math.round((off / MS.SAMPLE_RATE) * 1e6),
          data,
        });
        aenc.encode(ad);
        ad.close();
        if (++n % 50 === 0) {
          while (aenc.encodeQueueSize > 20) await new Promise((r) => setTimeout(r, 2));
          if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        }
      }
      await aenc.flush();
      aenc.close();
      if (encError) throw encError;
    }

    // ---- video ----
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { alpha: false });
    const venc = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => (encError = e),
    });
    venc.configure(vc.cfg);
    const frames = Math.ceil(total * fps);
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      if (signal && signal.aborted) { try { venc.close(); } catch (e) {} throw new DOMException('Cancelled', 'AbortError'); }
      if (encError) throw encError;
      MS.renderFrame(ctx, W, H, i / fps, proj);
      const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      venc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
      vf.close();
      while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 1));
      if (i % 10 === 0) {
        const el = (performance.now() - t0) / 1000;
        const eta = (el / (i + 1)) * (frames - i - 1);
        onProgress && onProgress((i + 1) / frames, `Frame ${i + 1}/${frames} · ~${Math.ceil(eta)}s left`);
        await tick();
      }
    }
    await venc.flush();
    venc.close();
    if (encError) throw encError;
    muxer.finalize();
    if (stream) {
      await stream.close();
      return null;
    }
    return new Blob([target.buffer], { type: 'video/mp4' });
  };

  /** Real-time fallback using MediaRecorder (WebM). */
  MS.exportRealtime = async function (opts) {
    const { proj, W, H, fps, bitrate, audio, total, onProgress, signal } = opts;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { alpha: false });
    const vstream = canvas.captureStream(fps);
    const tracks = [...vstream.getVideoTracks()];
    let actx = null, src = null;
    if (audio && (audio.voice || audio.music)) {
      actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE });
      const len = Math.ceil(total * MS.SAMPLE_RATE);
      const buf = actx.createBuffer(2, len, MS.SAMPLE_RATE);
      const L = buf.getChannelData(0), R = buf.getChannelData(1);
      MS.mixAudio({ ...audio, totalSec: total }, (l, r, off) => { L.set(l, off); R.set(r, off); });
      const dest = actx.createMediaStreamDestination();
      src = actx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    );
    const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: bitrate });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(1000);
    const start = performance.now();
    if (src) src.start();
    await new Promise((resolve) => {
      const loop = () => {
        const t = (performance.now() - start) / 1000;
        if (t >= total || (signal && signal.aborted)) return resolve();
        MS.renderFrame(ctx, W, H, t, proj);
        onProgress && onProgress(t / total, `Recording in real time · ${Math.ceil(total - t)}s left`);
        requestAnimationFrame(loop);
      };
      loop();
    });
    rec.stop();
    if (src) src.stop();
    await done;
    if (actx) actx.close();
    if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return new Blob(parts, { type: 'video/webm' });
  };
})();
