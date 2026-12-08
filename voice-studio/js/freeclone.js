/*
 * freeclone.js — free voice clone, no key, no server of your own.
 *
 * Your voice sample is kept in this browser (IndexedDB). Each line is spoken in
 * your voice by Chatterbox Multilingual (zero-shot clone, Hindi + English),
 * running on a free public Hugging Face Space. Anonymous use has a small daily
 * GPU allowance; a free Hugging Face token gives more.
 *
 * Adds provider 'freeclone' to MS.synth and exposes MS.freeClone.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const DEFAULT_SPACE = 'https://resembleai-chatterbox-multilingual-tts.hf.space';
  const REF_SR = 24000;
  const REF_MAX_S = 14; // the model only listens to the first ~10 s
  const MAX_CHARS = 280; // the Space cuts text at 300 characters

  /* ---------- sample storage (IndexedDB: a WAV is too big for localStorage) ---------- */
  function db() {
    return new Promise((ok, bad) => {
      const r = indexedDB.open('voice-studio', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => bad(r.error);
    });
  }
  async function idb(mode, fn) {
    const d = await db();
    return new Promise((ok, bad) => {
      const t = d.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(req && req.result);
      t.onerror = () => bad(t.error);
    });
  }
  let sample = null; // { blob, seconds, id }
  async function loadSample() {
    if (sample) return sample;
    try { sample = (await idb('readonly', (s) => s.get('cloneSample'))) || null; } catch (e) { sample = null; }
    return sample;
  }

  /** Any recording → 24 kHz mono WAV, speech only, at most 14 s, normalised. */
  async function prepareRef(blob) {
    const ab = await blob.arrayBuffer();
    const tmp = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, REF_SR);
    const buf = await tmp.decodeAudioData(ab);
    const len = Math.ceil(buf.duration * REF_SR);
    const off = new OfflineAudioContext(1, len, REF_SR);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    let a = (await off.startRendering()).getChannelData(0);
    // skip silence at the start and end
    const thr = 0.02;
    let s = 0, e = a.length;
    while (s < e && Math.abs(a[s]) < thr) s++;
    while (e > s && Math.abs(a[e - 1]) < thr) e--;
    a = a.slice(Math.max(0, s - REF_SR * 0.1), Math.min(e + REF_SR * 0.2, s + REF_MAX_S * REF_SR));
    if (a.length < REF_SR * 3) throw new Error('The sample has less than 3 seconds of speech. Record 15–30 seconds.');
    let peak = 1e-4;
    for (const v of a) peak = Math.max(peak, Math.abs(v));
    const g = Math.min(6, 0.9 / peak);
    const pcm = new Int16Array(a.length);
    for (let i = 0; i < a.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(a[i] * g * 32767)));
    return { blob: MS.makeWav(pcm, REF_SR), seconds: a.length / REF_SR };
  }

  async function saveSample(blob) {
    const ref = await prepareRef(blob);
    sample = { blob: ref.blob, seconds: ref.seconds, id: Date.now().toString(36) };
    await idb('readwrite', (s) => s.put(sample, 'cloneSample'));
    return sample;
  }
  async function clearSample() {
    sample = null;
    await idb('readwrite', (s) => s.delete('cloneSample'));
  }

  /* ---------- talking to the Space (Gradio queue API) ---------- */
  const base = (cfg) => String(cfg.space || DEFAULT_SPACE).trim().replace(/\/+$/, '').replace(/^(?!https?:)/, 'https://');
  const auth = (cfg) => (cfg.hfToken ? { Authorization: 'Bearer ' + cfg.hfToken } : {});
  const fail = (m, status) => Object.assign(new Error(m), { status });

  const fnIndex = new Map(); // space → fn_index of generate_tts_audio
  async function getFnIndex(cfg, signal) {
    const b = base(cfg);
    if (fnIndex.has(b)) return fnIndex.get(b);
    let res;
    try { res = await fetch(b + '/config', { headers: auth(cfg), signal }); } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw fail('Could not reach the free voice service. Check your internet, or try again in a minute.', 503);
    }
    if (!res.ok) throw fail(res.status === 401 ? 'Your Hugging Face token is not valid.' : `The free voice service is not available right now (error ${res.status}). It may be waking up: try again in a minute.`, res.status === 401 ? 401 : 503);
    const conf = await res.json();
    const i = (conf.dependencies || []).findIndex((d) => d.api_name === 'generate_tts_audio');
    if (i < 0) throw fail('That Space has no "generate_tts_audio" function. Use a Chatterbox Multilingual Space.', 400);
    const id = conf.dependencies[i].id != null ? conf.dependencies[i].id : i;
    fnIndex.set(b, id);
    return id;
  }

  const uploaded = new Map(); // space|sample id → server path
  async function uploadRef(cfg, signal, fresh) {
    const smp = await loadSample();
    if (!smp) throw fail('Record or upload your voice first in the "Clone my voice" tab.', 400);
    const k = base(cfg) + '|' + smp.id;
    if (!fresh && uploaded.has(k)) return uploaded.get(k);
    const fd = new FormData();
    fd.append('files', smp.blob, 'my-voice.wav');
    const res = await fetch(base(cfg) + '/gradio_api/upload', { method: 'POST', headers: auth(cfg), body: fd, signal });
    if (!res.ok) throw fail(`Could not send your voice sample (error ${res.status}).`, res.status === 401 ? 401 : 503);
    const path = (await res.json())[0];
    uploaded.set(k, path);
    return path;
  }

  async function runJob(cfg, data, signal, onStatus) {
    const b = base(cfg);
    const session = Math.random().toString(36).slice(2, 13);
    const join = await fetch(b + '/gradio_api/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(cfg) },
      body: JSON.stringify({ data, fn_index: await getFnIndex(cfg, signal), session_hash: session, event_data: null, trigger_id: null }),
      signal,
    });
    if (!join.ok) throw fail(join.status === 401 ? 'Your Hugging Face token is not valid.' : `The free voice service refused the request (error ${join.status}).`, join.status === 401 ? 401 : 503);
    const res = await fetch(`${b}/gradio_api/queue/data?session_hash=${session}`, { headers: { Accept: 'text/event-stream', ...auth(cfg) }, signal });
    if (!res.ok || !res.body) throw fail(`The free voice service did not answer (error ${res.status}).`, 503);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let n;
      while ((n = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, n).trim();
        buf = buf.slice(n + 1);
        if (!line.startsWith('data:')) continue;
        let m;
        try { m = JSON.parse(line.slice(5)); } catch (e) { continue; }
        if (m.msg === 'estimation' && onStatus) {
          onStatus(m.rank > 0 ? `Waiting in line for the free GPU: ${m.rank} ahead of you…` : 'Speaking in your voice…');
        } else if (m.msg === 'process_starts' && onStatus) {
          onStatus('Speaking in your voice…');
        } else if (m.msg === 'process_completed') {
          reader.cancel().catch(() => {});
          if (!m.success) {
            const err = (m.output && (m.output.error || m.output.title)) || m.title || 'unknown error';
            if (/quota|ZeroGPU/i.test(err)) {
              throw fail(cfg.hfToken
                ? 'Today\'s free GPU time on your Hugging Face account is used up. It refills over the day. Meanwhile use your Kaggle voice server (also free), or the free browser voice.'
                : 'The free GPU time for today is used up. Add a free Hugging Face token in the Voice section for more (huggingface.co → Settings → Access Tokens → "Read"). Or use your Kaggle voice server, also free.', 429);
            }
            throw fail('Free voice error: ' + String(err).slice(0, 200), /audio|file|not found/i.test(err) ? 410 : 500);
          }
          const out = m.output && m.output.data && m.output.data[0];
          if (!out) throw fail('The free voice service returned no audio.', 500);
          const url = out.url || `${b}/gradio_api/file=${out.path}`;
          const a = await fetch(url, { headers: auth(cfg), signal });
          if (!a.ok) throw fail(`Could not download the audio (error ${a.status}).`, 503);
          return a.arrayBuffer();
        } else if (m.msg === 'unexpected_error') {
          throw fail('Free voice error: ' + (m.message || 'unexpected error'), 503);
        }
      }
    }
    throw fail('The free voice service closed the connection. Try again.', 503);
  }

  /* ---------- text → audio ---------- */
  function chunks(text) {
    const out = [];
    let cur = '';
    const parts = text.match(/[^.!?।]+[.!?।]+["'”’)]*\s*|[^.!?।]+$/g) || [text];
    for (let p of parts) {
      while (p.length > MAX_CHARS) { // one very long sentence: cut at a comma or space
        let cut = p.lastIndexOf(',', MAX_CHARS);
        if (cut < MAX_CHARS / 2) cut = p.lastIndexOf(' ', MAX_CHARS);
        if (cut < 1) cut = MAX_CHARS;
        out.push((cur + p.slice(0, cut + 1)).trim());
        cur = '';
        p = p.slice(cut + 1);
      }
      if ((cur + p).length > MAX_CHARS) { out.push(cur.trim()); cur = ''; }
      cur += p;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter((s) => /[\p{L}\p{N}]/u.test(s));
  }

  // Chatterbox Multilingual languages
  const LANGS = ['ar', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'it', 'ja', 'ko', 'ms', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'sw', 'tr', 'zh'];
  const langCode = (l) => (l === 'english' ? 'en' : !l || l === 'hindi' || l === 'hinglish' || l === 'ur' ? 'hi' : l);

  const DELIVERY = { // exaggeration, cfg/pace weight
    calm: [0.35, 0.5],
    normal: [0.5, 0.5],
    energetic: [0.7, 0.35],
    dramatic: [0.95, 0.3],
  };

  let actx = null;
  async function decodeMono(ab) {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE || 48000 });
    const b = await actx.decodeAudioData(ab);
    return b.getChannelData(0).slice();
  }

  async function synthFreeClone(cfg, text, signal) {
    const lang = langCode(cfg.language);
    if (!LANGS.includes(lang)) throw fail(`The free voice clone does not speak this language (${cfg.language}). It speaks Hindi, English and ${LANGS.length - 2} more: ${LANGS.join(', ')}.`, 400);
    const hindi = lang === 'hi';
    let t = String(text).trim();
    if (hindi && /[a-z]/i.test(t) && MS.hinglishToDevanagari) t = MS.hinglishToDevanagari(t);
    const [ex, pace] = DELIVERY[cfg.energy] || DELIVERY.normal;
    const parts = chunks(t);
    if (!parts.length) throw fail('Nothing to say on this line.', 400);
    const say = async (part) => {
      for (let attempt = 0; ; attempt++) {
        try {
          const path = await uploadRef(cfg, signal, attempt > 0);
          return await runJob(cfg, [part, lang, { path, meta: { _type: 'gradio.FileData' } }, ex, 0.8, 0, pace], signal, cfg.onStatus);
        } catch (e) {
          if (e.name === 'AbortError' || e.status === 400 || e.status === 401 || e.status === 429 || attempt >= 2) throw e;
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
    };
    if (parts.length === 1) return say(parts[0]);
    const audio = [];
    for (const p of parts) audio.push(await decodeMono(await say(p)));
    const sr = actx.sampleRate, gap = Math.round(sr * 0.18);
    const pcm = new Int16Array(audio.reduce((n, a) => n + a.length + gap, 0));
    let at = 0;
    for (const a of audio) {
      for (let i = 0; i < a.length; i++) pcm[at + i] = Math.max(-32768, Math.min(32767, Math.round(a[i] * 32767)));
      at += a.length + gap;
    }
    return (await MS.makeWav(pcm, sr).arrayBuffer());
  }

  // plug into the shared synth()
  const prevSynth = MS.synth;
  MS.synth = function (cfg, text, prev, next, signal) {
    if (cfg.provider === 'freeclone') return synthFreeClone(cfg, text, signal);
    return prevSynth(cfg, text, prev, next, signal);
  };

  const prevTest = MS.testVoice;
  MS.testVoice = async function (cfg, text) {
    if (cfg.provider !== 'freeclone') return prevTest(cfg, text);
    return URL.createObjectURL(new Blob([await synthFreeClone(cfg, text)], { type: 'audio/wav' }));
  };

  MS.freeClone = { DEFAULT_SPACE, LANGS, loadSample, saveSample, clearSample, chunks, synth: synthFreeClone };
})();
