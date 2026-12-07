/*
 * whisper-worker.js — free speech-to-text in the browser (Whisper through
 * Transformers.js). The model downloads once and is kept by the browser.
 * Messages in:  {type: 'run', pieces: [{audio: Float32Array (16 kHz), offset}], model, language, device}
 * Messages out: {type: 'load', file, progress} | {type: 'piece', i, n, chunks} | {type: 'done'} | {type: 'error', message}
 */
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5';

let asr = null, loaded = '';

async function load(model, device) {
  const key = model + '|' + device;
  if (asr && loaded === key) return;
  const progress_callback = (p) => {
    if (p.status === 'progress') self.postMessage({ type: 'load', file: p.file, progress: p.progress || 0 });
  };
  const opts = device === 'webgpu'
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback }
    : { device: 'wasm', dtype: 'q8', progress_callback };
  asr = await pipeline('automatic-speech-recognition', model, opts);
  loaded = key;
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type !== 'run') return;
  try {
    let device = m.device;
    try {
      await load(m.model, device);
    } catch (err) {
      if (device !== 'webgpu') throw err;
      device = 'wasm';
      self.postMessage({ type: 'note', text: 'WebGPU did not work here, using the slower CPU mode.' });
      await load(m.model, device);
    }
    const n = m.pieces.length;
    for (let i = 0; i < n; i++) {
      const p = m.pieces[i];
      const opts = { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 };
      if (m.language && m.language !== 'auto') { opts.language = m.language; opts.task = 'transcribe'; }
      let out;
      try {
        out = await asr(p.audio, opts);
      } catch (err) {
        if (device !== 'webgpu') throw err;
        device = 'wasm';
        self.postMessage({ type: 'note', text: 'WebGPU did not work here, using the slower CPU mode.' });
        await load(m.model, device);
        out = await asr(p.audio, opts);
      }
      const len = p.audio.length / 16000;
      const chunks = (out.chunks || [{ timestamp: [0, len], text: out.text }]).map((c) => ({
        start: p.offset + (c.timestamp[0] || 0),
        end: p.offset + (c.timestamp[1] == null ? len : c.timestamp[1]),
        text: (c.text || '').trim(),
      }));
      self.postMessage({ type: 'piece', i, n, chunks });
    }
    self.postMessage({ type: 'done' });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
