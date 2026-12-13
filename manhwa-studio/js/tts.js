/*
 * tts.js — AI voiceover. Each panel's narration is spoken separately, so every
 * panel stays on screen for exactly as long as its line takes.
 * Providers: ElevenLabs (most natural, good Hindi), OpenAI, Cartesia, Mirli
 * (free, on your own computer), your own voice-clone server, or the free
 * browser voice.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.TTS_PROVIDERS = {
    elevenlabs: 'ElevenLabs',
    openai: 'OpenAI',
    cartesia: 'Cartesia',
    mirli: 'Mirli on my computer (free)',
    custom: 'My voice clone (my server)',
  };

  /**
   * Your own voice-clone server. POSTs a JSON body (template with {text},
   * {lang}, {voice}) and accepts: audio bytes, or JSON with base64 audio in
   * "audio" / "audio_base64" / "wav", or an audio "url".
   */
  async function synthCustom(cfg, text, prev, next, signal) {
    if (!cfg.url) throw Object.assign(new Error('Add your voice server URL first.'), { status: 400 });
    if (/github\.io|githubusercontent|\.py(\?|$)/i.test(cfg.url)) {
      throw Object.assign(new Error('That is the link for DOWNLOADING voice_server.py into Kaggle, not the server. Run the cell in Kaggle and paste the https://….trycloudflare.com/tts link it prints.'), { status: 400 });
    }
    if (/xxxx/i.test(cfg.url)) {
      throw Object.assign(new Error('That is the example link. Run the voice_server cell in Kaggle and copy the real https://….trycloudflare.com/tts link it prints.'), { status: 400 });
    }
    const lang = cfg.language === 'english' ? 'en' : 'hi';
    const fill = (v) => (typeof v === 'string'
      ? v.replace(/\{text\}/g, text).replace(/\{lang\}/g, lang).replace(/\{voice\}/g, cfg.voice || '')
      : Array.isArray(v) ? v.map(fill)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
    let tpl;
    try { tpl = JSON.parse(cfg.body || '{"text": "{text}", "language": "{lang}"}'); }
    catch (e) { throw Object.assign(new Error('The request format is not valid JSON.'), { status: 400 }); }
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.key) headers.Authorization = `Bearer ${cfg.key}`;
    let res;
    try {
      const payload = fill(tpl);
      // Hindi written in English letters, also in Devanagari: voice models such as Chatterbox read that far better
      if (payload && typeof payload === 'object' && !Array.isArray(payload) && !('text_hi' in payload) && lang === 'hi' && MS.hinglishToDevanagari) {
        payload.text_hi = MS.hinglishToDevanagari(text);
      }
      // delivery: how energetic the voice is, and the panel's mood (funny, action, sad…)
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        if (!('energy' in payload)) payload.energy = cfg.energy || 'energetic';
        if (!('mood' in payload) && cfg.mood) payload.mood = cfg.mood;
      }
      res = await fetch(cfg.url, { method: 'POST', signal, headers, body: JSON.stringify(payload) });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw Object.assign(new Error(`Could not reach your voice server at ${cfg.url}. Is the Kaggle cell still running, and is the link current (it changes every run)?`), { status: 400 });
    }
    if (!res.ok) throw httpError('Voice server', res, await res.text().catch(() => ''));
    const type = res.headers.get('content-type') || '';
    if (/json/.test(type)) {
      const j = await res.json();
      const b64 = j.audio || j.audio_base64 || j.wav || j.data;
      if (typeof b64 === 'string' && !/^https?:/.test(b64)) {
        const raw = atob(b64.replace(/^data:[^,]*,/, ''));
        const out = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out.buffer;
      }
      const url = j.url || j.audio_url || (typeof b64 === 'string' ? b64 : null);
      if (url) return (await fetch(new URL(url, cfg.url), { signal })).arrayBuffer();
      throw new Error('The voice server answered JSON without audio ("audio", "audio_base64" or "url").');
    }
    return res.arrayBuffer();
  }

  /** Speak one line with any provider; returns the audio bytes (ArrayBuffer). */
  MS.synth = (cfg, text, prev, next, signal) => synth(cfg, text, prev, next, signal);

  /* ---------------- Mirli (formerly Soundbox), on this computer ---------------- */
  MS.MIRLI_DEFAULT = 'http://127.0.0.1:17494';

  /** "localhost:17494", "http://127.0.0.1:17494/v1/" → "http://127.0.0.1:17494" */
  MS.mirliBase = function (url) {
    let u = String(url || '').trim() || MS.MIRLI_DEFAULT;
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u.replace(/\/+$/, '').replace(/\/(v1|api)(\/.*)?$/i, '');
  };

  /** fetch() to Mirli with its header and token, and errors a person can act on. */
  MS.mirliFetch = async function (cfg, path, init = {}) {
    const base = MS.mirliBase(cfg.mirliUrl);
    const headers = { 'X-Soundbox': '1', ...(init.headers || {}) };
    let res;
    try {
      res = await fetch(base + path, { ...init, headers });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw Object.assign(new Error(
        `Could not reach Mirli at ${base}. Open the Mirli app (or run "soundbox serve"), and start it with MIRLI_ALLOWED_HOSTS=${location.hostname || 'localhost'} so this page may use it. If Chrome asks to allow access to devices on your local network, press Allow.`
      ), { status: 400 });
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      let msg = body;
      try { const j = JSON.parse(body); msg = (j.error && j.error.message) || j.detail || body; } catch (e) { /* not JSON */ }
      const err = new Error(
        res.status === 401 ? 'Mirli has an access token set, and a web page cannot send one. Start Mirli without MIRLI_API_TOKEN on your own computer.' :
        res.status === 403 ? `Mirli refused this page (${String(msg).slice(0, 120)}). Start Mirli with MIRLI_ALLOWED_HOSTS=${location.hostname || 'localhost'}.` :
        res.status === 404 && /not_installed|no .*model/i.test(msg) ? `Mirli has no model ready for this: ${String(msg).slice(0, 160)}. Download one on Mirli's Models page.` :
        `Mirli error ${res.status}: ${String(msg).slice(0, 200)}`
      );
      err.status = res.status === 429 ? 429 : res.status >= 500 ? res.status : 400;
      throw err;
    }
    return res;
  };

  /** Saved voices and models' own voices: [{id, name, kind, model}]. */
  MS.mirliVoices = async function (cfg) {
    const j = await (await MS.mirliFetch(cfg, '/v1/audio/voices')).json();
    return j.data || j.voices || [];
  };

  async function synthMirli(cfg, text, prev, next, signal) {
    const body = { input: text, response_format: 'wav', voice: cfg.voice || 'default' };
    if (cfg.instructions) body.instructions = cfg.instructions;
    const res = await MS.mirliFetch(cfg, '/v1/audio/speech', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.arrayBuffer();
  }

  /** Speak one sample line and return a playable URL (for the Test button). */
  MS.testVoice = async function (cfg, text) {
    const ab = await synth(cfg, text);
    return URL.createObjectURL(new Blob([ab]));
  };

  async function synthElevenLabs(cfg, text, prev, next, signal) {
    const voice = encodeURIComponent(cfg.voice || 'pNInz6obpgDQGcFmaJgB');
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST',
      signal,
      headers: { 'xi-api-key': cfg.key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: cfg.model || 'eleven_multilingual_v2',
        previous_text: prev || undefined,
        next_text: next || undefined,
        voice_settings: { stability: 0.42, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true },
      }),
    });
    if (!res.ok) throw httpError('ElevenLabs', res, await res.text().catch(() => ''));
    return res.arrayBuffer();
  }

  async function synthOpenAI(cfg, text, prev, next, signal) {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model || 'gpt-4o-mini-tts',
        voice: cfg.voice || 'onyx',
        input: text,
        instructions:
          cfg.instructions ||
          'Energetic YouTube storyteller narrating a manhwa recap. Natural, expressive, varied pace; build tension on dramatic lines.',
        response_format: 'mp3',
      }),
    });
    if (!res.ok) throw httpError('OpenAI', res, await res.text().catch(() => ''));
    return res.arrayBuffer();
  }

  async function synthCartesia(cfg, text, prev, next, signal) {
    const body = {
      model_id: cfg.model || 'sonic-3.6',
      transcript: text,
      voice: cfg.voice || '4877b818-c7fe-4c89-b1cf-eadf8e23da72',
      output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 44100 },
      generation_config: { speed: 1, volume: 1 },
    };
    if (cfg.language === 'hindi') body.language = 'hi';
    else if (cfg.language === 'english') body.language = 'en';
    const res = await fetch('https://api.cartesia.ai/tts/bytes', {
      method: 'POST',
      signal,
      headers: { 'Cartesia-Version': '2026-08-14', 'X-API-Key': cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw httpError('Cartesia', res, await res.text().catch(() => ''));
    return res.arrayBuffer();
  }

  function httpError(name, res, body) {
    const e = new Error(
      res.status === 401 ? `${name} API key is not valid.` :
      res.status === 429 ? `${name} rate limit or quota reached.` :
      `${name} error ${res.status}: ${body.slice(0, 200)}`
    );
    e.status = res.status;
    return e;
  }

  async function synth(cfg, text, prev, next, signal) {
    if (cfg.provider === 'local') return MS.synthLocal(cfg, text, signal, cfg.onStatus);
    const fn = cfg.provider === 'openai' ? synthOpenAI : cfg.provider === 'cartesia' ? synthCartesia : cfg.provider === 'custom' ? synthCustom : cfg.provider === 'mirli' ? synthMirli : synthElevenLabs;
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(cfg, text, prev, next, signal);
      } catch (e) {
        if (e.name === 'AbortError' || e.status === 401 || e.status === 400 || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
      }
    }
  }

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
    return trimSilence(out);
  }

  /** Trim leading/trailing near-silence so our own gaps control the pacing. */
  function trimSilence(a) {
    const thr = 400;
    let s = 0, e = a.length;
    while (s < e && Math.abs(a[s]) < thr) s++;
    while (e > s && Math.abs(a[e - 1]) < thr) e--;
    s = Math.max(0, s - 960); // keep 20 ms
    e = Math.min(a.length, e + 2400); // keep 50 ms tail
    return a.slice(s, e);
  }

  /**
   * Speak every panel's narration. Stores the clip on p.clip (Int16 mono, 48 kHz).
   * cfg: { provider, key, voice, model, instructions }
   */
  /** Voices that need no API key. */
  MS.keylessVoice = (provider) => provider === 'custom' || provider === 'local' || provider === 'mirli';

  MS.voiceAllPanels = async function (panels, cfg, onProgress, signal) {
    if (!cfg.key && !MS.keylessVoice(cfg.provider)) throw new Error('Add your voice API key first.');
    const todo = panels.map((p, i) => i).filter((i) => panels[i].narration && (!panels[i].clip || panels[i].clipText !== panels[i].narration));
    const total = todo.length;
    let done = 0;
    const failed = [];
    let firstErr = null;
    // one controller for all workers: when one stops the run (Cancel, or the service keeps
    // failing), the others stop too instead of spending credits in the background
    const inner = new AbortController();
    const onAbort = () => inner.abort();
    if (signal) {
      if (signal.aborted) inner.abort();
      else signal.addEventListener('abort', onAbort);
    }
    let stopErr = null;
    const runWorker = async () => {
      while (todo.length) {
        if (inner.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        // the server is down or the key is wrong: stop instead of failing every panel slowly
        if (!done && failed.length >= 3) throw firstErr;
        const i = todo.shift();
        const p = panels[i];
        const text = p.narration; // the clip belongs to this exact text, even if it is edited meanwhile
        const prev = panels[i - 1] && panels[i - 1].narration;
        const next = panels[i + 1] && panels[i + 1].narration;
        try {
          const ab = await synth({ ...cfg, mood: p.mood }, text, prev, next, inner.signal);
          p.clip = await decodeToMono(ab);
          p.clipText = text;
          p.clipSource = cfg.provider === 'custom' || (cfg.provider === 'mirli' && cfg.voice && cfg.voice !== 'default') ? 'clone' : 'ai';
          p.voiceIssue = null;
          done++;
        } catch (e) {
          if (e && e.name === 'AbortError') throw e;
          console.warn('voice failed for panel', i + 1, e);
          firstErr = firstErr || e;
          failed.push(i);
        }
        onProgress && onProgress(done + failed.length, total, `Voicing panel ${i + 1} (${done} done${failed.length ? ', ' + failed.length + ' failed' : ''})…`);
      }
    };
    const worker = async () => {
      try {
        await runWorker();
      } catch (e) {
        if (!stopErr) stopErr = e;
        inner.abort();
      }
    };
    try {
      if (cfg.provider === 'local' || cfg.provider === 'mirli') {
        if (cfg.provider === 'local') await MS.prepareLocalVoice(cfg, (text) => onProgress && onProgress(0, total, text));
        await worker(); // one at a time: it runs on this computer
      } else await Promise.all([worker(), worker(), worker()]); // waits until every worker has stopped
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
    }
    if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (stopErr) throw stopErr;
    if (total && !done && firstErr) throw firstErr;
    return { done, failed: failed.map((i) => i + 1), error: firstErr };
  };

  /** Pause after a panel's line, varied a little by mood so the pacing feels natural. */
  function gapAfter(p, i) {
    const base = { action: 0.28, tense: 0.35, funny: 0.4, calm: 0.55, sad: 0.65, dark: 0.55, mystery: 0.6, epic: 0.4, romantic: 0.6 }[p.mood] || 0.45;
    const jitter = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 0.12; // stable pseudo-random
    return base + Math.abs(jitter);
  }

  /**
   * Join the panel clips into one voice track. Panels without a clip get a short
   * silent hold. Sets p.aiDur and returns a voice object like decodeVoiceFiles().
   */
  MS.buildAiVoiceTrack = function (panels, minDur = 1.2, targetSec = 0) {
    const sr = MS.SAMPLE_RATE;
    const lead = Math.round(0.12 * sr);
    const plan = panels.map((p, i) => {
      const clip = p.clip && p.clipText === p.narration ? p.clip : null;
      const hold = clip ? 0 : Math.round((p.narration ? 2.2 : 1.6) * sr);
      const body = clip ? clip.length : hold;
      const n = Math.max(Math.round(Math.max(1.2, minDur) * sr), lead + body + Math.round(gapAfter(p, i) * sr));
      return { clip, n };
    });
    // Target length: spread the extra time as a longer hold after each line,
    // more on busy / tall panels (their time weight). Voice speed is unchanged.
    const natural = plan.reduce((a, x) => a + x.n, 0);
    const want = Math.round((targetSec || 0) * sr);
    if (want > natural) {
      const w = panels.map((p) => Math.max(0.2, +p.weight || 1));
      const wsum = w.reduce((a, b) => a + b, 0);
      let given = 0;
      plan.forEach((x, i) => {
        const add = i === plan.length - 1 ? want - natural - given : Math.round(((want - natural) * w[i]) / wsum);
        x.n += add;
        given += add;
      });
    }
    let len = 0;
    plan.forEach((x) => { x.at = len; len += x.n; });
    const data = new Int16Array(len);
    plan.forEach(({ clip, at, n }, i) => {
      if (clip) data.set(clip.subarray(0, Math.min(clip.length, n - lead)), at + lead);
      panels[i].aiDur = n / sr;
    });
    const wav = makeWav(data, sr);
    return {
      natural: natural / sr,
      data,
      sampleRate: sr,
      length: len,
      duration: len / sr,
      ai: true,
      parts: [{ name: 'AI voiceover', file: wav, offset: 0, duration: len / sr }],
    };
  };

  /** 16-bit mono WAV Blob (for preview playback and download). */
  function makeWav(data, sr) {
    const header = new ArrayBuffer(44);
    const v = new DataView(header);
    const str = (o, s) => [...s].forEach((ch, k) => v.setUint8(o + k, ch.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + data.byteLength, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, data.byteLength, true);
    return new Blob([header, data], { type: 'audio/wav' });
  }
  MS.makeWav = makeWav;

  /** Any recording (webm / mp3 / m4a …) → clean mono 16-bit WAV Blob. */
  MS.toWavSample = async function (blob) {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE });
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const c0 = buf.getChannelData(0), c1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
    let peak = 1e-4;
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(c1 ? (c0[i] + c1[i]) / 2 : c0[i]));
    const gain = Math.min(4, 0.9 / peak); // normalise quiet recordings
    const out = new Int16Array(buf.length);
    for (let i = 0; i < buf.length; i++) {
      const v = (c1 ? (c0[i] + c1[i]) / 2 : c0[i]) * gain;
      out[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
    }
    return { wav: makeWav(out, buf.sampleRate), seconds: buf.duration };
  };

  /**
   * Instant voice clone from a short sample. Returns the new voice ID.
   * provider: 'elevenlabs' | 'cartesia'
   */
  MS.cloneVoice = async function ({ provider, key, wav, name, language }) {
    if (!key) throw new Error(`Add your ${provider === 'cartesia' ? 'Cartesia' : 'ElevenLabs'} API key first.`);
    const fd = new FormData();
    let res;
    if (provider === 'cartesia') {
      fd.append('clip', wav, 'sample.wav');
      fd.append('name', name || 'My voice');
      fd.append('language', language === 'english' ? 'en' : 'hi');
      fd.append('mode', 'similarity');
      res = await fetch('https://api.cartesia.ai/voices/clone', {
        method: 'POST',
        headers: { 'Cartesia-Version': '2026-08-14', 'X-API-Key': key },
        body: fd,
      });
    } else {
      fd.append('name', name || 'My voice');
      fd.append('files', wav, 'sample.wav');
      fd.append('remove_background_noise', 'true');
      fd.append('description', 'Cloned in Manhwa Studio for manhwa recap narration');
      res = await fetch('https://api.elevenlabs.io/v1/voices/add', {
        method: 'POST',
        headers: { 'xi-api-key': key },
        body: fd,
      });
    }
    const label = provider === 'cartesia' ? 'Cartesia' : 'ElevenLabs';
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (res.status === 401) throw new Error(`${label} API key is not valid.`);
      if (res.status === 402 || res.status === 403 || /subscription|plan|upgrade|permission/i.test(body)) {
        throw new Error(`${label} says your plan can't clone voices (${res.status}). Voice cloning needs a plan that includes it.`);
      }
      throw new Error(`${label} clone error ${res.status}: ${body.slice(0, 200)}`);
    }
    const j = await res.json();
    const id = j.voice_id || j.id || (j.voice && (j.voice.id || j.voice.voice_id));
    if (!id) throw new Error(`${label} did not return a voice ID.`);
    return id;
  };
})();
