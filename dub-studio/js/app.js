/*
 * Dub Studio — AI dubbing and automatic video editing in the browser.
 *   video → words with times (Whisper in the browser, an online speech API,
 *   or your .srt) → translation (Google, or an AI that keeps the timing) →
 *   new voice for every line (same voices as Voice Studio) → edit plan
 *   (cut pauses and "um"s, speed up long lines, zoom, subtitles, new format)
 *   → MP4.
 * Voice settings and keys are shared with Voice Studio (same saved names).
 */
(function () {
  const MS = window.MS, DS = window.DS, SR = DS.SR;
  const $ = (id) => document.getElementById(id);
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* full or private */ } },
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (s, dec) => {
    s = Math.max(0, s);
    const m = Math.floor(s / 60), x = s - m * 60;
    return m + ':' + (dec ? x.toFixed(1).padStart(4, '0') : String(Math.floor(x)).padStart(2, '0'));
  };
  const say = (t) => ($('status').textContent = t);
  const msg = (id, t, kind) => { const el = $(id); el.textContent = t; el.className = 'hint' + (kind ? ' ' + kind : ''); };
  const bar = (f) => ($('bar').style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + '%');

  /* ---------------- saved settings ---------------- */
  // Dub Studio's own settings ('ds.'), voice settings shared with Voice Studio ('vs.')
  const OWN = ['doDub', 'doEdit', 'asr', 'srcLang', 'asrModel', 'asrPreset', 'asrBase', 'asrApiModel', 'sens', 'tgtLang', 'mt', 'aiPreset', 'aiBase', 'aiModel', 'aiNote',
    'cutSilence', 'zoom', 'subs', 'subSize', 'format', 'fit', 'origVol', 'gapVol', 'maxSpeed', 'cutFillers'];
  const SHARED = ['provider', 'localVoice', 'localSpeed', 'url', 'energy', 'mirliUrl', 'hfToken'];
  const val = (el) => (el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value);
  const setVal = (el, v) => { if (el.type === 'checkbox') el.checked = v === '1'; else el.value = v; };
  for (const [ids, pre] of [[OWN, 'ds.'], [SHARED, 'vs.']]) {
    for (const id of ids) {
      const el = $(id);
      const v = ls.get(pre + id);
      if (v != null) setVal(el, v);
      const save = () => ls.set(pre + id, val(el));
      el.addEventListener('input', save);
      el.addEventListener('change', save);
    }
  }
  // secrets per service, so switching does not mix them up
  const bindKey = (inputId, keyFn) => {
    const load = () => ($(inputId).value = ls.get(keyFn()) || '');
    $(inputId).addEventListener('input', () => ls.set(keyFn(), $(inputId).value.trim()));
    return load;
  };
  const loadVoiceKey = bindKey('key', () => 'vs.key_' + $('provider').value);
  const loadVoiceId = bindKey('voiceId', () => 'vs.voice_' + $('provider').value);
  const loadAsrKey = bindKey('asrKey', () => 'ds.asrKey_' + $('asrPreset').value);
  const loadAiKey = bindKey('aiKey', () => 'ds.aiKey_' + $('aiPreset').value);

  /* ---------------- show / hide by choice ---------------- */
  const ASR_PRESETS = {
    groq: { base: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
    openai: { base: 'https://api.openai.com/v1', model: 'whisper-1' },
    other: { base: '', model: 'whisper-1' },
  };
  const AI_PRESETS = Object.assign({}, MS.COMPAT_PRESETS, {
    groq: { base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', help: 'Free key from console.groq.com → API Keys.' },
    openai: { base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', help: 'Your OpenAI API key.' },
  });
  const ASR_HELP = {
    browser: 'Free, no sign-up. The model downloads once and is kept. Chrome or Edge with WebGPU is fast; on CPU it takes about as long as the video. Nothing leaves this computer.',
    api: 'Groq: get a free key at console.groq.com → API Keys (very fast, Whisper large v3). The sound is sent to the service you pick.',
    srt: 'Already have subtitles? Upload them; their lines and times are used.',
    loud: 'No words: pauses are found by loudness, so silences can be cut. Dubbing and subtitles need words.',
  };
  const MT_HELP = {
    google: 'Free and quick. Lines can come out longer than the original; long lines are sped up or the video is slowed a little to fit.',
    ai: 'Sounds natural and keeps each line about as long as the original, so the dub fits the timing better. Needs an AI key (Gemini and Groq have free keys).',
    none: 'Keeps the same words and only changes the voice (for example, your cloned voice).',
  };
  const VOICE_HELP = {
    freeclone: 'Your own voice, free: no key. Upload 15–30 s of your voice here (or record it in Voice Studio → Clone my voice). Each line is made by the free Chatterbox voice AI on Hugging Face: Hindi, English and 21 more languages. Needs internet; free GPU time is limited per day, a free Hugging Face token gives more.',
    local: 'Free, no key. Runs on this computer and downloads the voice once (about 80 MB). Hindi and English only.',
    custom: 'Your own cloned voice from your Kaggle notebook (see Voice Studio → Kaggle server).',
    mirli: 'Mirli on your computer: free voices and voice clones. Voice ID = a saved Mirli voice.',
    elevenlabs: 'ElevenLabs key. Multilingual voices speak almost every language, including Hindi.',
    cartesia: 'Cartesia key and voice ID.',
    openai: 'OpenAI key. Voice: onyx, ash, coral, echo, nova, sage, shimmer…',
  };
  function refreshUi() {
    const b = document.body;
    b.classList.toggle('no-dub', !$('doDub').checked);
    b.classList.toggle('no-edit', !$('doEdit').checked);
    for (const m of ['browser', 'api', 'srt', 'loud']) b.classList.toggle('asr-' + m, $('asr').value === m);
    b.classList.toggle('mt-ai', $('mt').value === 'ai');
    const p = $('provider').value;
    for (const k of ['p-local', 'p-custom', 'p-mirli', 'p-key', 'p-free']) b.classList.remove(k);
    b.classList.add(p === 'local' ? 'p-local' : p === 'custom' ? 'p-custom' : p === 'mirli' ? 'p-mirli' : p === 'freeclone' ? 'p-free' : 'p-key');
    b.classList.toggle('p-energy', p === 'custom' || p === 'freeclone');
    $('asrHelp').textContent = ASR_HELP[$('asr').value];
    $('mtHelp').textContent = MT_HELP[$('mt').value] + ($('mt').value === 'ai' && AI_PRESETS[$('aiPreset').value] ? ' ' + AI_PRESETS[$('aiPreset').value].help : '');
    $('providerHelp').textContent = VOICE_HELP[p] || '';
    $('transcribe').textContent = $('asr').value === 'loud' ? '🔎 Find the pauses' : '🔎 Find the words';
    updateButtons();
  }
  $('asrPreset').addEventListener('change', () => {
    const p = ASR_PRESETS[$('asrPreset').value];
    if (p.base) $('asrBase').value = p.base;
    $('asrApiModel').value = p.model;
    ls.set('ds.asrBase', $('asrBase').value); ls.set('ds.asrApiModel', $('asrApiModel').value);
    loadAsrKey();
  });
  $('aiPreset').addEventListener('change', () => {
    const p = AI_PRESETS[$('aiPreset').value];
    $('aiBase').value = p.base;
    $('aiModel').value = p.model;
    ls.set('ds.aiBase', p.base); ls.set('ds.aiModel', p.model);
    loadAiKey();
    refreshUi();
  });
  $('provider').addEventListener('change', () => { loadVoiceKey(); loadVoiceId(); refreshUi(); });
  for (const id of ['doDub', 'doEdit', 'asr', 'mt', 'aiPreset']) $(id).addEventListener('change', refreshUi);
  if (!$('asrBase').value) { $('asrBase').value = ASR_PRESETS[$('asrPreset').value].base; $('asrApiModel').value = ASR_PRESETS[$('asrPreset').value].model; }
  if (!$('aiBase').value) { const p = AI_PRESETS[$('aiPreset').value]; $('aiBase').value = p.base; $('aiModel').value = p.model; }
  loadVoiceKey(); loadVoiceId(); loadAsrKey(); loadAiKey();
  MS.onCompatBase = (b) => { $('aiBase').value = b; ls.set('ds.aiBase', b); };

  /* ---------------- state ---------------- */
  const st = { file: null, url: '', audio: null, dur: 0, segs: [], busy: false, ctrl: null, mixKey: '', mix: null, plan: null,
    longOnly: false, part: null, idx: null, dir: null, srtAll: null };
  // the browser can hold about this much video at once; longer videos are done in parts
  const LONG_SHOW = 40 * 60, LONG_ONLY = 90 * 60, LONG_BYTES = 1.5e9;
  const hms = (s) => { s = Math.round(Math.max(0, s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m}:${String(s % 60).padStart(2, '0')}`; };
  const projKey = () => (st.file ? 'ds.p.' + st.file.name + '|' + st.file.size : '');
  let saveT = 0;
  function saveProject() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (!st.file || st.part || st.longOnly) return; // long videos: lines are saved in the parts folder
      ls.set(projKey(), JSON.stringify(st.segs.map((s) => ({ start: s.start, end: s.end, text: s.text, dub: s.dub || '', skip: !!s.skip }))));
    }, 400);
  }
  const doDub = () => $('doDub').checked;
  const doEdit = () => $('doEdit').checked;
  function updateButtons() {
    const has = !!st.file, words = st.segs.some((s) => s.text);
    $('transcribe').disabled = !has || st.busy || $('asr').value === 'srt';
    $('translate').disabled = !words || st.busy;
    $('voiceAll').disabled = !st.segs.some((s) => s.dub) || st.busy;
    $('oneClick').disabled = !has || st.busy;
    $('export').disabled = !has || st.busy;
    $('play').disabled = !has || (st.busy && !previewing);
    $('dlAudio').disabled = !has || st.busy;
    $('dlSrt').disabled = !words || st.busy;
    $('dlSrtSrc').disabled = !words;
    $('cancel').hidden = !st.busy;
  }

  async function run(label, fn) {
    if (st.busy) return;
    stopPreview();
    st.busy = true;
    st.ctrl = new AbortController();
    updateButtons();
    say(label);
    try {
      await fn(st.ctrl.signal);
    } catch (e) {
      if (e.name === 'AbortError') say('Stopped.');
      else { console.error(e); say('⚠ ' + (e.message || e)); }
      throw e;
    } finally {
      st.busy = false;
      st.ctrl = null;
      bar(0);
      updateButtons();
    }
  }
  const quiet = (p) => p.catch(() => {});
  $('cancel').addEventListener('click', () => st.ctrl && st.ctrl.abort());

  /* ---------------- 1. video ---------------- */
  $('videoFile').addEventListener('change', async () => {
    const f = $('videoFile').files[0];
    if (!f) return;
    stopPreview();
    if (st.url) URL.revokeObjectURL(st.url);
    Object.assign(st, { file: f, url: URL.createObjectURL(f), audio: null, segs: [], mix: null, mixKey: '', plan: null, longOnly: false, part: null, idx: null, dir: null, srtAll: null });
    const v = $('srcVideo');
    v.src = st.url;
    v.hidden = false;
    $('outVideo').hidden = true; $('outLink').hidden = true;
    await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; });
    st.dur = v.duration || 0;
    $('videoMeta').textContent = `${f.name} · ${fmt(st.dur)} · ${v.videoWidth}×${v.videoHeight} · ${(f.size / 1e6).toFixed(1)} MB`;
    sizePreview();
    v.addEventListener('loadeddata', () => {
      if (previewing) return;
      const cv = $('preview');
      DS.drawFrame(cv.getContext('2d'), v, v.videoWidth, v.videoHeight, 0, { W: cv.width, H: cv.height, fit: $('fit').value });
    }, { once: true });
    // long videos: never load the whole sound; work in parts
    st.longOnly = st.dur > LONG_ONLY || f.size > LONG_BYTES;
    showLong();
    if (st.longOnly) {
      say(`This video is long (${hms(st.dur)}). Use "Long video: work in parts" below the player.`);
      renderLines();
      updateButtons();
      return;
    }
    // lines saved for this video earlier
    try {
      const saved = JSON.parse(ls.get(projKey()) || 'null');
      if (saved && saved.length) { st.segs = saved; say(`Loaded ${saved.length} saved lines for this video. Voices are made again when needed.`); }
    } catch (e) { /* ignore */ }
    renderLines();
    updateButtons();
    quiet(run('Reading the sound…', async () => {
      st.audio = await DS.decodeAudio(f);
      if (!st.audio) say('This video has no sound this browser can read. Editing works; dubbing and finding words need sound.');
      else if (!st.segs.length) say('Video ready. Press ⚡ Do everything, or go step by step.');
      if (st.audio && !st.dur) st.dur = st.audio.duration;
    }));
  });

  /* ---------------- 2. words ---------------- */
  function setSegs(list, from) {
    st.segs = list
      .map((s) => ({ start: +s.start, end: Math.max(+s.end, +s.start + 0.2), text: String(s.text || '').trim(), dub: '', skip: false }))
      .filter((s) => isFinite(s.start) && (s.text || from === 'loud'))
      .sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < st.segs.length; i++) if (st.segs[i].end > st.segs[i + 1].start) st.segs[i].end = Math.max(st.segs[i].start + 0.1, st.segs[i + 1].start);
    renderLines();
    saveProject();
  }

  function noWhole() {
    if (st.longOnly && !st.part) throw new Error('This video is too long to work on in one go. Use "Long video: work in parts" (step 1).');
  }
  async function needAudio() {
    noWhole();
    if (!st.audio) {
      st.audio = await DS.decodeAudio(st.file);
      if (!st.audio) throw new Error('This video has no sound this browser can read.');
    }
  }

  let worker = null;
  async function whisperBrowser(signal) {
    const mono16 = DS.resample(st.audio.mono, SR, 16000);
    const parts = DS.splitAtQuiet(mono16, 16000, 120).map(([a, b]) => ({ audio: mono16.slice(a, b), offset: a / 16000 }));
    let device = 'wasm';
    try { if (navigator.gpu && (await navigator.gpu.requestAdapter())) device = 'webgpu'; } catch (e) { /* no GPU */ }
    worker = worker || new Worker('js/whisper-worker.js', { type: 'module' });
    const all = [];
    await new Promise((resolve, reject) => {
      const onAbort = () => { worker.terminate(); worker = null; reject(new DOMException('Cancelled', 'AbortError')); };
      signal.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'load') { msg('asrMsg', `Downloading the speech model (once): ${m.file} ${Math.round(m.progress)}%`); bar(m.progress / 100); }
        else if (m.type === 'note') msg('asrMsg', m.text);
        else if (m.type === 'piece') {
          all.push(...m.chunks);
          bar((m.i + 1) / m.n);
          msg('asrMsg', `Listening… ${fmt(Math.min(st.dur, (m.i + 1) * 120))} of ${fmt(st.dur)} · ${all.length} lines`);
          setSegs(all);
        } else if (m.type === 'done') { signal.removeEventListener('abort', onAbort); resolve(); }
        else if (m.type === 'error') { signal.removeEventListener('abort', onAbort); reject(new Error('Speech model: ' + m.message)); }
      };
      worker.onerror = (e) => reject(new Error('Could not start the speech model (' + (e.message || 'needs internet the first time') + ').'));
      worker.postMessage({ type: 'run', pieces: parts, model: $('asrModel').value, language: $('srcLang').value, device });
    });
    return all;
  }

  async function whisperApi(signal) {
    const base = $('asrBase').value.trim().replace(/\/+$/, ''), key = $('asrKey').value.trim();
    if (!base) throw new Error('Add the speech API address first.');
    if (!key) throw new Error('Add your speech API key first (Groq keys are free at console.groq.com).');
    const mono16 = DS.resample(st.audio.mono, SR, 16000);
    const parts = DS.splitAtQuiet(mono16, 16000, 600);
    const all = [];
    for (let i = 0; i < parts.length; i++) {
      const [a, b] = parts[i];
      const off = a / 16000;
      const fd = new FormData();
      fd.append('file', new Blob([DS.wav([mono16.subarray(a, b)], 16000)], { type: 'audio/wav' }), 'audio.wav');
      fd.append('model', $('asrApiModel').value.trim() || 'whisper-1');
      fd.append('response_format', 'verbose_json');
      fd.append('timestamp_granularities[]', 'segment');
      if ($('srcLang').value !== 'auto') fd.append('language', $('srcLang').value);
      let res;
      for (let t = 0; ; t++) {
        try {
          res = await fetch(base + '/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd, signal });
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          throw new Error(`Could not reach ${base} (internet, or the service does not allow web pages).`);
        }
        if (res.status === 429 && t < 4) { msg('asrMsg', 'Rate limit, waiting…'); await new Promise((r) => setTimeout(r, 4000 * (t + 1))); continue; }
        break;
      }
      const body = await res.text();
      if (!res.ok) throw new Error(res.status === 401 ? 'The speech API key is not valid.' : `Speech API error ${res.status}: ${body.slice(0, 200)}`);
      const j = JSON.parse(body);
      const segs = j.segments && j.segments.length ? j.segments : [{ start: 0, end: (b - a) / 16000, text: j.text || '' }];
      for (const s of segs) all.push({ start: off + s.start, end: off + s.end, text: s.text });
      bar((i + 1) / parts.length);
      msg('asrMsg', `Listening… part ${i + 1} of ${parts.length} · ${all.length} lines`);
      setSegs(all);
    }
    return all;
  }

  async function findWords(signal) {
    const mode = $('asr').value;
    if (mode === 'srt' && st.part) {
      if (!st.srtAll) throw new Error('Upload your .srt first (step 2).');
      const { t0, t1 } = st.part;
      setSegs(st.srtAll.filter((s) => s.start >= t0 && s.start < t1).map((s) => ({ start: s.start - t0, end: Math.min(s.end, t1) - t0, text: s.text })));
      return;
    }
    if (mode === 'srt') {
      if (!st.segs.length) throw new Error('Upload your .srt first (step 2).');
      return;
    }
    await needAudio();
    if (mode === 'loud') {
      setSegs(DS.speechFromLoudness(st.audio.mono, SR, { sensitivity: +$('sens').value }), 'loud');
      msg('asrMsg', `${st.segs.length} speaking parts found.`, 'good');
      return;
    }
    msg('asrMsg', 'Starting…');
    const out = mode === 'api' ? await whisperApi(signal) : await whisperBrowser(signal);
    setSegs(out);
    msg('asrMsg', `${st.segs.length} lines found. Check them below.`, 'good');
  }
  $('transcribe').addEventListener('click', () => quiet(run('Finding the words…', async (sg) => { noWhole(); await findWords(sg); }).catch((e) => { if (e.name !== 'AbortError') msg('asrMsg', e.message, 'err'); })));
  $('srtFile').addEventListener('change', async () => {
    const f = $('srtFile').files[0];
    if (!f) return;
    const list = DS.parseSrt(await f.text());
    if (!list.length) return msg('asrMsg', 'No subtitle lines found in that file.', 'err');
    if (st.longOnly || st.part) { st.srtAll = list; msg('asrMsg', `${list.length} lines loaded from ${f.name}. Long video: each part uses its own lines.`, 'good'); return; }
    setSegs(list);
    msg('asrMsg', `${list.length} lines loaded from ${f.name}.`, 'good');
    updateButtons();
  });

  /* ---------------- 3. translate ---------------- */
  const LANG_NAMES = { hi: 'Hindi', hinglish: 'Hinglish', en: 'English', ur: 'Urdu', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', ar: 'Arabic', ru: 'Russian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', id: 'Indonesian', auto: 'the original language' };
  const sleep = (ms, signal) => new Promise((r, j) => { const t = setTimeout(r, ms); signal && signal.addEventListener('abort', () => { clearTimeout(t); j(new DOMException('Cancelled', 'AbortError')); }, { once: true }); });

  async function google(text, tl, signal) {
    const sl = $('srcLang').value === 'zh' ? 'zh-CN' : $('srcLang').value;
    const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
    for (let t = 0; ; t++) {
      let res;
      try { res = await fetch(u, { signal }); } catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Could not reach Google Translate. Check the internet, or use the AI translator.'); }
      if (res.ok) {
        const j = await res.json();
        return (j[0] || []).map((x) => x[0] || '').join('');
      }
      if (res.status === 429 && t < 3) { await sleep(3000 * (t + 1), signal); continue; }
      throw new Error(res.status === 429 ? 'Google Translate is busy right now. Wait a minute and press Translate again (finished lines are kept), or use the AI translator.' : `Google Translate error ${res.status}.`);
    }
  }
  async function translateGoogle(todo, signal) {
    const tl = $('tgtLang').value;
    if (tl === 'hinglish') throw new Error('Hinglish needs the AI translator (choose "AI" as the translator), or pick Hindi.');
    const tgt = tl === 'zh' ? 'zh-CN' : tl;
    let done = 0;
    // a few lines per request, one per row
    for (let i = 0; i < todo.length;) {
      const batch = [];
      let len = 0;
      while (i < todo.length && batch.length < 25 && len + todo[i].text.length < 1800) { batch.push(todo[i]); len += todo[i].text.length + 1; i++; }
      if (!batch.length) batch.push(todo[i++]);
      const out = (await google(batch.map((s) => s.text.replace(/\n/g, ' ')).join('\n'), tgt, signal)).split('\n');
      if (out.length === batch.length) batch.forEach((s, k) => (s.dub = out[k].trim()));
      else for (const s of batch) s.dub = (await google(s.text, tgt, signal)).trim();
      done += batch.length;
      bar(done / todo.length);
      msg('mtMsg', `Translating… ${done} of ${todo.length}`);
      renderLines();
    }
  }
  function aiCfg() {
    return { base: $('aiBase').value.trim(), key: $('aiKey').value.trim(), model: $('aiModel').value.trim() };
  }
  function parseList(text, n) {
    const m = String(text).replace(/```(?:json)?/g, '').match(/\[[\s\S]*\]/);
    if (!m) return null;
    try {
      const a = JSON.parse(m[0]);
      if (!Array.isArray(a)) return null;
      const out = a.map((x) => (typeof x === 'string' ? x : x && (x.text || x.t || x.line) || ''));
      return out.length === n ? out : null;
    } catch (e) { return null; }
  }
  async function translateAi(todo, signal) {
    const cfg = aiCfg();
    if (!cfg.base) throw new Error('Add the AI address first (step 3).');
    const tl = $('tgtLang').value, tname = LANG_NAMES[tl], sname = LANG_NAMES[$('srcLang').value] || 'the original language';
    const style = tl === 'hinglish'
      ? 'Write Hinglish: Hindi in English (Roman) letters, mixed with everyday English words, the way a desi YouTuber talks.'
      : `Write natural spoken ${tname}, the way people really talk (not bookish). Use the ${tname} script.`;
    const note = $('aiNote').value.trim();
    const B = 25;
    let done = 0;
    for (let i = 0; i < todo.length; i += B) {
      const batch = todo.slice(i, i + B);
      const idx = st.segs.indexOf(batch[0]);
      const before = st.segs.slice(Math.max(0, idx - 4), idx).map((s) => s.dub || s.text).filter(Boolean);
      const prompt = [
        `You are a professional dubbing translator. Translate these lines of a video from ${sname} into ${tname}.`,
        style,
        'Rules: keep names, numbers and meaning; each line must take about as long to SAY as the original (seconds are given), so it fits the timing; never merge, split or skip lines; no notes.',
        note ? 'Creator\'s note: ' + note : '',
        before.length ? 'Lines just before, for context: ' + JSON.stringify(before) : '',
        'Lines: ' + JSON.stringify(batch.map((s, k) => ({ n: k + 1, sec: +(s.end - s.start).toFixed(1), text: s.text }))),
        `Reply with ONLY a JSON array of exactly ${batch.length} strings, in the same order.`,
      ].filter(Boolean).join('\n\n');
      let out = null;
      for (let t = 0; t < 3 && !out; t++) {
        let reply;
        try {
          reply = await MS.compatChat(cfg, prompt, null, signal);
        } catch (e) {
          if (e.name === 'AbortError' || t === 2 || !/rate limit|429/i.test(e.message)) throw e;
          msg('mtMsg', 'Rate limit, waiting…');
          await sleep(15000, signal);
          continue;
        }
        out = parseList(reply, batch.length);
      }
      if (!out) throw new Error('The AI did not answer with the right number of lines. Press Translate again (finished lines are kept).');
      batch.forEach((s, k) => (s.dub = String(out[k]).trim()));
      done += batch.length;
      bar(done / todo.length);
      msg('mtMsg', `Translating… ${done} of ${todo.length}`);
      renderLines();
      saveProject();
    }
  }
  const wantsVoice = (s) => s.text && !s.skip && !($('cutFillers').checked && doEdit() && DS.isFiller(s.text));
  async function translateAll(signal, onlyMissing) {
    const todo = st.segs.filter((s) => wantsVoice(s) && (!onlyMissing || !s.dub));
    if (!todo.length) { msg('mtMsg', 'All lines are translated.', 'good'); return; }
    const mt = $('mt').value;
    if (mt === 'none') todo.forEach((s) => (s.dub = s.text));
    else if (mt === 'ai') await translateAi(todo, signal);
    else await translateGoogle(todo, signal);
    renderLines();
    saveProject();
    msg('mtMsg', `${todo.length} lines translated. Fix any line below if needed.`, 'good');
  }
  $('translate').addEventListener('click', () => quiet(run('Translating…', (s) => translateAll(s, false))));

  /* ---------------- 4. voice ---------------- */
  function voiceCfg(onStatus) {
    const tl = $('mt').value === 'none' ? $('srcLang').value : $('tgtLang').value;
    return {
      provider: $('provider').value,
      key: $('key').value.trim(),
      voice: $('voiceId').value.trim(),
      language: /^(hi|hinglish|ur)$/.test(tl) ? 'hindi' : tl === 'en' ? 'english' : tl,
      url: $('url').value.trim(),
      energy: $('energy').value,
      localVoice: $('localVoice').value,
      localSpeed: $('localSpeed').value,
      mirliUrl: $('mirliUrl').value.trim(),
      hfToken: $('hfToken').value.trim(),
      space: ls.get('vs.space') || '',
      onStatus,
    };
  }
  const vsig = (c) => [c.provider, c.provider === 'freeclone' && freeSample ? freeSample.id : '', c.voice, c.language, c.url, c.localVoice, c.localSpeed, c.energy, c.mirliUrl].join('|');
  function checkVoice(c) {
    if (/^(elevenlabs|cartesia|openai)$/.test(c.provider) && !c.key) throw new Error('Add your voice API key first (step 4).');
    if (c.provider === 'custom' && !c.url) throw new Error('Add your voice server URL first (step 4).');
    if (c.provider === 'freeclone' && !freeSample) throw new Error('Upload your voice sample first (step 4), or record it in Voice Studio → Clone my voice.');
    if (c.provider === 'local' && !/^(hindi|english)$/.test(c.language)) throw new Error('The free browser voice speaks only Hindi and English. Pick ElevenLabs (or your clone) for other languages.');
    if (c.provider === 'local' && (c.language === 'english') !== /^en_/.test(c.localVoice)) throw new Error(`Pick a ${c.language === 'english' ? 'English' : 'Hindi'} free voice to match the language.`);
  }
  async function voiceOne(s, c, signal) {
    const i = st.segs.indexOf(s);
    const prev = st.segs[i - 1], next = st.segs[i + 1];
    const ab = await MS.synth(c, s.dub, prev && prev.dub, next && next.dub, signal);
    const clip = DS.normalize(DS.trim(await DS.decodeClip(ab)));
    s.clip = clip;
    s.clipFor = vsig(c) + '|' + s.dub;
    s.err = '';
  }
  async function voiceAll(signal) {
    const c = voiceCfg((t) => msg('voiceMsg', t));
    checkVoice(c);
    const sig = vsig(c);
    const todo = st.segs.filter((s) => wantsVoice(s) && s.dub && s.clipFor !== sig + '|' + s.dub);
    if (!todo.length) { msg('voiceMsg', 'Every line already has its voice.', 'good'); return; }
    if (c.provider === 'local') await MS.prepareLocalVoice(c, (t) => msg('voiceMsg', t));
    const par = /^(elevenlabs|cartesia|openai)$/.test(c.provider) ? 3 : c.provider === 'freeclone' ? 2 : 1;
    let done = 0, failed = 0, k = 0, firstErr = null;
    const workerFn = async () => {
      while (k < todo.length) {
        const s = todo[k++];
        try {
          await voiceOne(s, c, signal);
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          s.err = e.message; failed++;
          firstErr = firstErr || e;
          if (e.status === 401 || e.status === 400 || e.status === 429) throw e;
        }
        done++;
        bar(done / todo.length);
        msg('voiceMsg', `Voicing… ${done} of ${todo.length}${failed ? ` · ${failed} failed` : ''}`);
        if (done % 5 === 0 || done === todo.length) renderLines();
      }
    };
    await Promise.all(Array.from({ length: par }, workerFn));
    renderLines();
    if (failed) msg('voiceMsg', `${failed} line(s) failed: ${firstErr.message} Press the button again to retry them.`, 'err');
    else msg('voiceMsg', `${todo.length} lines voiced.`, 'good');
  }
  // free clone: the sample is shared with Voice Studio (same browser storage)
  let freeSample = null;
  function showFreeSample() {
    $('freeSample').innerHTML = freeSample
      ? `✔ Your voice sample is saved (${Math.round(freeSample.seconds)} s). Upload another to change it.`
      : 'No voice sample yet: upload 15–30 s of your voice, or record it in <a href="../voice-studio/" target="_blank">Voice Studio</a>.';
  }
  MS.freeClone.loadSample().then((s) => { freeSample = s; showFreeSample(); });
  $('freeSampleFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!$('freeOk').checked) { msg('voiceMsg', 'Tick "This is my own voice" first.', 'err'); return; }
    try {
      freeSample = await MS.freeClone.saveSample(f);
      showFreeSample();
      msg('voiceMsg', 'Voice sample saved. Press ▶ Test the voice.', 'good');
    } catch (err) { msg('voiceMsg', 'Could not use that file: ' + err.message, 'err'); }
  });
  $('voiceAll').addEventListener('click', () => quiet(run('Making the dub voice…', voiceAll)));
  $('testVoice').addEventListener('click', async () => {
    try {
      const c = voiceCfg((t) => msg('voiceMsg', t));
      checkVoice(c);
      msg('voiceMsg', 'Speaking…');
      const line = st.segs.find((s) => s.dub);
      const text = line ? line.dub : c.language === 'english' ? 'Hello! This is how your dubbed video will sound.' : 'नमस्ते दोस्तों! आपका डब किया हुआ वीडियो ऐसा सुनाई देगा।';
      const url = await MS.testVoice(c, text);
      new Audio(url).play();
      msg('voiceMsg', 'Playing.', 'good');
    } catch (e) { msg('voiceMsg', e.message, 'err'); }
  });

  /* ---------------- lines list ---------------- */
  let lastPlan = null;
  function renderLines() {
    const card = $('linesCard'), ol = $('lines');
    card.hidden = !st.segs.length;
    if (!st.segs.length) { ol.innerHTML = ''; return; }
    const speeds = new Map();
    if (lastPlan) for (const p of lastPlan.places) speeds.set(p.seg, p);
    const dubbing = doDub();
    const voiced = st.segs.filter((s) => s.clip).length;
    $('linesMeta').textContent = `${st.segs.length} lines${dubbing ? ` · ${st.segs.filter((s) => s.dub).length} translated · ${voiced} voiced` : ''}`;
    const frag = document.createDocumentFragment();
    st.segs.forEach((s, i) => {
      const li = document.createElement('li');
      li.className = (s.skip ? 'skip ' : '') + (s.err ? 'bad' : '');
      const pl = speeds.get(s);
      const info = s.clip ? `${(s.clip.length / SR).toFixed(1)}s` + (pl && pl.speed > 1.01 ? ` ⏩${pl.speed.toFixed(2)}×` : '') : '';
      const over = pl && s.clip && s.clip.length / SR / pl.speed > s.end - s.start + 0.6;
      li.innerHTML = `
        <div class="tm">${fmt(s.start, 1)}<br>${(s.end - s.start).toFixed(1)}s</div>
        <div>
          ${dubbing && s.text ? `<div class="txt">${esc(s.text)}</div>` : ''}
          <textarea rows="1" data-i="${i}" placeholder="${dubbing ? 'dubbed line' : 'words (for subtitles)'}">${esc(dubbing ? s.dub || '' : s.text)}</textarea>
        </div>
        <div class="acts">
          <span class="info${over ? ' warn' : ''}" title="${over ? 'Longer than the original: the video is slowed here a little' : ''}">${info}</span>
          ${dubbing ? `<button class="btn" data-play="${i}" title="Play the dub" ${s.clip ? '' : 'disabled'}>▶</button><button class="btn" data-redo="${i}" title="Voice again">↻</button>` : ''}
          <button class="btn" data-skip="${i}" title="${s.skip ? 'Keep this part' : 'Cut this part'}">${s.skip ? '↩' : '✂'}</button>
        </div>
        ${s.err ? `<div class="err">${esc(s.err)}</div>` : ''}`;
      frag.appendChild(li);
    });
    const top = ol.scrollTop;
    ol.innerHTML = '';
    ol.appendChild(frag);
    ol.scrollTop = top;
    updateButtons();
  }
  $('lines').addEventListener('input', (e) => {
    const i = e.target.dataset.i;
    if (i == null) return;
    const s = st.segs[+i];
    if (doDub()) s.dub = e.target.value; else s.text = e.target.value;
    saveProject();
  });
  $('lines').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.skip != null) { const s = st.segs[+b.dataset.skip]; s.skip = !s.skip; saveProject(); renderLines(); return; }
    if (b.dataset.play != null) {
      const s = st.segs[+b.dataset.play];
      if (!s.clip) return;
      const ctx = DS.audioCtx();
      if (ctx.state === 'suspended') await ctx.resume();
      const buf = ctx.createBuffer(1, s.clip.length, SR);
      buf.copyToChannel(s.clip, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf; src.connect(ctx.destination); src.start();
      return;
    }
    if (b.dataset.redo != null) {
      const s = st.segs[+b.dataset.redo];
      if (!s.dub) return;
      b.disabled = true;
      try {
        const c = voiceCfg();
        checkVoice(c);
        await voiceOne(s, c);
      } catch (err) { s.err = err.message; }
      renderLines();
    }
  });

  /* ---------------- 5. plan + sound ---------------- */
  function planNow() {
    const dubbing = doDub(), editing = doEdit();
    for (const s of st.segs) s.clipLen = dubbing && s.clip && s.dub && !s.skip ? s.clip.length / SR : 0;
    const gap = $('cutSilence').value;
    const segs = st.segs.length ? st.segs : [];
    const plan = DS.plan(segs, st.dur, {
      cutSilence: editing && gap !== 'off' && segs.length > 0,
      keepGap: +gap || 0.35,
      cutFillers: editing && $('cutFillers').checked,
      cutSkipped: editing,
      maxSpeed: dubbing ? +$('maxSpeed').value : 1,
    });
    lastPlan = plan;
    // zoom blocks: a line and the pause after it share one zoom
    let z = 0, block = null;
    for (const p of plan.pieces) {
      if (p.kind === 'speech' || !block) { block = { start: p.out0, end: p.out1, n: z++ }; }
      block.end = p.out1;
      p.block = block;
    }
    const sped = plan.places.filter((p) => p.speed > 1.01).length;
    const slowed = plan.pieces.filter((p) => p.kind === 'speech' && p.out1 - p.out0 > p.src1 - p.src0 + 0.05).length;
    const cutN = Math.max(0, st.dur - plan.pieces.reduce((t, p) => t + p.src1 - p.src0, 0));
    msg('planMsg', `New video: ${fmt(plan.total)} (was ${fmt(st.dur)})` +
      (cutN > 0.5 ? ` · ${fmt(cutN)} of pauses and cuts removed` : '') +
      (sped ? ` · ${sped} line(s) sped up to fit` : '') +
      (slowed ? ` · video slowed a little under ${slowed} long line(s)` : ''));
    renderLines();
    return plan;
  }
  function soundNow(plan) {
    const dubbing = doDub();
    const clips = new Map();
    if (dubbing) for (const p of plan.places) if (p.seg.clip) clips.set(p.seg, p.seg.clip);
    const og = dubbing ? +$('origVol').value : 1;
    const gg = dubbing ? ($('gapVol').value === 'same' ? og : 1) : 1;
    const key = [plan.total, plan.pieces.length, og, gg, [...clips.values()].map((c) => c.length).join(','), plan.places.map((p) => p.out0.toFixed(3) + p.speed.toFixed(3)).join(',')].join('|');
    if (key !== st.mixKey || !st.mix) {
      st.mix = DS.mix(st.audio ? { L: st.audio.L, R: st.audio.R } : null, plan, clips, { origGain: og, gapGain: gg });
      st.mixKey = key;
    }
    return st.mix;
  }
  for (const id of ['cutSilence', 'cutFillers', 'maxSpeed', 'doDub', 'doEdit']) $(id).addEventListener('change', () => { if (st.file) planNow(); });

  /* ---------------- look of each frame ---------------- */
  function outSize(fw, fh) {
    const f = $('format').value;
    if (f !== 'source') { const [w, h] = f.split('x').map(Number); return { W: w, H: h }; }
    let w = fw || 1280, h = fh || 720;
    const s = Math.min(1, 1920 / Math.max(w, h));
    return { W: Math.round((w * s) / 2) * 2, H: Math.round((h * s) / 2) * 2 };
  }
  function captionsFor(plan) {
    const dubbing = doDub();
    const caps = [];
    const lines = [];
    if (dubbing) {
      for (const p of plan.places) lines.push({ text: p.seg.dub, start: p.out0, end: p.out1 });
      // lines without a dub keep their own words
      for (const p of plan.pieces) if (p.kind === 'speech' && !p.seg.clipLen && p.seg.text) lines.push({ text: p.seg.text, start: p.out0, end: p.out1 });
    } else {
      for (const p of plan.pieces) if (p.kind === 'speech' && p.seg.text) lines.push({ text: p.seg.text, start: p.out0, end: p.out1 });
    }
    lines.sort((a, b) => a.start - b.start);
    for (const l of lines) caps.push(...DS.captionChunks(l.text, l.start, l.end));
    return { lines, caps };
  }
  function lookFn(plan, W, H) {
    const { caps } = captionsFor(plan);
    const subs = $('subs').value, zoom = doEdit() ? $('zoom').value : 'off';
    const fit = $('fit').value, capSize = +$('subSize').value;
    let ci = 0;
    return (t, src, piece) => {
      let z = 1;
      if (piece && piece.block) {
        if (zoom === 'punch') z = piece.block.n % 2 ? 1.12 : 1;
        else if (zoom === 'slow') z = 1 + 0.07 * Math.min(1, (t - piece.block.start) / Math.max(0.5, piece.block.end - piece.block.start));
      }
      let caption = '';
      if (subs !== 'off' && caps.length) {
        while (ci > 0 && caps[ci].start > t) ci--;
        while (ci < caps.length - 1 && caps[ci].end <= t) ci++;
        const c = caps[ci];
        if (c && t >= c.start && t < c.end) caption = c.text;
      }
      return { W, H, fit, zoom: z, caption, capStyle: subs, capSize };
    };
  }

  /* ---------------- preview ---------------- */
  let previewing = false, pv = null, pvSrc = null, raf = 0;
  function sizePreview() {
    const v = $('srcVideo');
    const { W, H } = outSize(v.videoWidth, v.videoHeight);
    const cv = $('preview');
    const s = Math.min(960 / W, 540 / H);
    cv.width = Math.round(W * s); cv.height = Math.round(H * s);
    cv.style.aspectRatio = `${W} / ${H}`;
  }
  $('format').addEventListener('change', sizePreview);
  function stopPreview() {
    if (!previewing) return;
    previewing = false;
    cancelAnimationFrame(raf);
    try { pvSrc && pvSrc.stop(); } catch (e) { /* stopped */ }
    if (pv) pv.pause();
    $('play').textContent = '▶ Preview';
    updateButtons();
  }
  $('play').addEventListener('click', async () => {
    if (previewing) return stopPreview();
    if (!st.file) return;
    if (st.busy) return;
    say('Preparing the preview…');
    await new Promise((r) => setTimeout(r, 20));
    try { noWhole(); } catch (e) { say(e.message); return; }
    if (!st.audio) st.audio = await DS.decodeAudio(st.file);
    const plan = planNow();
    const mix = soundNow(plan);
    const cv = $('preview'), ctx = cv.getContext('2d');
    const look = lookFn(plan, cv.width, cv.height);
    if (!pv) { pv = document.createElement('video'); pv.muted = true; pv.playsInline = true; }
    if (pv.src !== st.url) pv.src = st.url;
    const actx = DS.audioCtx();
    if (actx.state === 'suspended') await actx.resume();
    const buf = actx.createBuffer(2, mix.L.length, SR);
    buf.copyToChannel(mix.L, 0); buf.copyToChannel(mix.R, 1);
    pvSrc = actx.createBufferSource();
    pvSrc.buffer = buf; pvSrc.connect(actx.destination);
    const t0 = actx.currentTime + 0.15;
    pvSrc.start(t0);
    pvSrc.onended = stopPreview;
    previewing = true;
    $('play').textContent = '■ Stop';
    say('Preview playing. Export makes the full-quality file.');
    const hint = { k: 0 };
    let lastK = -1;
    const loop = () => {
      if (!previewing) return;
      const t = Math.max(0, actx.currentTime - t0);
      const { src, piece, k } = DS.srcTime(plan.pieces, t, hint);
      const rate = Math.max(0.25, Math.min(4, (piece.src1 - piece.src0) / (piece.out1 - piece.out0 || 1)));
      // jump at every cut, or when the video drifts from the sound
      if (k !== lastK || Math.abs(pv.currentTime - src) > 0.3) { pv.currentTime = src; lastK = k; }
      if (Math.abs(pv.playbackRate - rate) > 0.01) pv.playbackRate = rate;
      if (pv.paused) pv.play().catch(() => {});
      if (pv.readyState >= 2) DS.drawFrame(ctx, pv, pv.videoWidth, pv.videoHeight, 0, look(t, src, piece));
      raf = requestAnimationFrame(loop);
    };
    loop();
  });

  /* ---------------- export ---------------- */
  async function exportVideo(signal, out = {}) {
    if (!DS.canExport()) throw new Error('This browser cannot make MP4 files. Use Chrome or Edge on a computer.');
    noWhole();
    if (!st.audio) st.audio = await DS.decodeAudio(st.file);
    if (doDub() && !st.segs.some((s) => s.clip)) throw new Error('No dub voice yet. Make the dub voice (step 4) first, or untick "Dub it".');
    const plan = planNow();
    msg('exportMsg', 'Mixing the sound…');
    await new Promise((r) => setTimeout(r, 20));
    const mix = soundNow(plan);
    const frames = st.part ? await DS.partFrames(st.file, st.idx, st.part.t0, st.part.t1) : await DS.openFrames(st.file, st.url);
    try {
      const { W, H } = outSize(frames.width, frames.height);
      const fps = [24, 25, 30, 50, 60].reduce((a, b) => (Math.abs(b - frames.fps) < Math.abs(a - frames.fps) ? b : a), 30);
      if (frames.kind === 'seek') msg('exportMsg', 'This file type is exported the slow way (frame by frame). MP4 is much faster.');
      const blob = await DS.exportMp4({
        frames, plan, audio: st.audio || st.segs.some((s) => s.clip) ? mix : null, W, H, fps,
        look: lookFn(plan, W, H),
        signal,
        fileHandle: out.fileHandle,
        onProgress: (f, t) => { bar(f); msg('exportMsg', t); },
      });
      if (out.fileHandle) { msg('exportMsg', `Part saved: ${W}×${H}, ${fps} fps, ${fmt(plan.total)}.`, 'good'); return { plan, W, H, fps }; }
      const url = URL.createObjectURL(blob);
      const name = st.file.name.replace(/\.[^.]+$/, '') + (doDub() ? '-dub-' + $('tgtLang').value : '-edit') + '.mp4';
      $('outVideo').src = url; $('outVideo').hidden = false;
      const a = $('outLink');
      a.href = url; a.download = name; a.hidden = false; a.textContent = `⬇ Save ${name} (${(blob.size / 1e6).toFixed(1)} MB)`;
      msg('exportMsg', `Done: ${W}×${H}, ${fps} fps, ${fmt(plan.total)}.`, 'good');
      say('✓ Video ready. Press Save.');
    } finally {
      frames.close();
    }
  }
  $('export').addEventListener('click', () => quiet(run('Exporting…', exportVideo)));

  /* ---------------- downloads ---------------- */
  const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  const base = () => (st.file ? st.file.name.replace(/\.[^.]+$/, '') : 'video');
  $('dlAudio').addEventListener('click', async () => {
    try { noWhole(); } catch (e) { say(e.message); return; }
    if (!st.audio) st.audio = await DS.decodeAudio(st.file);
    const mix = soundNow(planNow());
    download(new Blob([DS.wav([mix.L, mix.R])], { type: 'audio/wav' }), base() + (doDub() ? '-dub.wav' : '-edit.wav'));
  });
  $('dlSrt').addEventListener('click', () => {
    const { lines } = captionsFor(planNow());
    download(new Blob([DS.toSrt(lines)], { type: 'text/plain' }), base() + (doDub() ? '-' + $('tgtLang').value : '') + '.srt');
  });
  $('dlSrtSrc').addEventListener('click', () => download(new Blob([DS.toSrt(st.segs)], { type: 'text/plain' }), base() + '-original.srt'));

  /* ---------------- ⚡ everything ---------------- */
  $('oneClick').addEventListener('click', () => quiet(run('Working…', async (signal) => {
    noWhole();
    const steps = [];
    const asr = $('asr').value;
    const needWords = !st.segs.length || (doDub() && !st.segs.some((s) => s.text));
    if (needWords) steps.push(['Finding the words', findWords]);
    if (doDub()) {
      if (asr === 'loud') throw new Error('Dubbing needs words. In step 2 choose Whisper, an online API or an .srt file.');
      steps.push(['Translating', (s) => translateAll(s, true)]);
      steps.push(['Making the dub voice', voiceAll]);
    }
    steps.push(['Exporting', exportVideo]);
    for (let i = 0; i < steps.length; i++) {
      msg('oneMsg', `Step ${i + 1} of ${steps.length}: ${steps[i][0]}…`);
      say(steps[i][0] + '…');
      await steps[i][1](signal);
    }
    msg('oneMsg', '✓ All done. Check the lines, fix any, and export again if needed.', 'good');
  }).catch((e) => { if (e.name !== 'AbortError') msg('oneMsg', '⚠ ' + e.message, 'err'); })));

  /* ---------------- long video: in parts ---------------- */
  const pad = (k) => String(k + 1).padStart(3, '0');
  let prog = null; // { file, size, duration, partLen, cuts: [0, …, end], done: [] }
  function showLong() {
    const show = !!st.file && (st.dur > LONG_SHOW || st.longOnly);
    $('longCard').hidden = !show;
    if (!show) return;
    $('longIntro').textContent = (st.longOnly
      ? `This video is ${hms(st.dur)} long: too long for the browser to work on in one go. `
      : `This video is ${hms(st.dur)} long. You can work on it in one go, or in parts (safer on a normal computer). `) +
      'Each part is dubbed and edited with your settings below, then saved as an MP4 in a folder you choose. At the end the parts are joined into one MP4, without re-encoding. You can stop at any time and continue later: choose the same video and the same folder. Chrome or Edge on a computer, MP4 or MOV.';
    renderParts();
  }
  function renderParts() {
    const ol = $('longParts');
    if (!prog) { ol.innerHTML = ''; $('longJoin').disabled = true; return; }
    const n = prog.cuts.length - 1;
    ol.innerHTML = '';
    for (let k = 0; k < n; k++) {
      const li = document.createElement('li');
      const now = st.part && st.part.k === k;
      li.className = prog.done[k] ? 'done' : now ? 'now' : prog.err && prog.err[k] ? 'bad' : '';
      li.textContent = `${hms(prog.cuts[k])} – ${hms(prog.cuts[k + 1])} ${prog.done[k] ? '✓' : now ? '…' : prog.err && prog.err[k] ? '⚠' : ''}`;
      if (prog.err && prog.err[k] && !prog.done[k]) li.title = prog.err[k];
      ol.appendChild(li);
    }
    $('longJoin').disabled = st.busy || prog.done.filter(Boolean).length < n;
  }
  async function readJson(name) {
    try { return JSON.parse(await (await (await st.dir.getFileHandle(name)).getFile()).text()); } catch (e) { return null; }
  }
  async function writeJson(name, data) {
    const w = await (await st.dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(JSON.stringify(data));
    await w.close();
  }
  const segsOut = () => st.segs.map((s) => ({ start: s.start, end: s.end, text: s.text, dub: s.dub || '', skip: !!s.skip }));

  async function longRun(signal) {
    if (!st.dir) throw new Error('Choose a folder first.');
    msg('longMsg', 'Reading the video index…');
    st.idx = st.idx || await DS.mp4Index(st.file);
    const len = +$('longLen').value;
    prog = await readJson('dub-progress.json');
    if (!prog || prog.file !== st.file.name || prog.size !== st.file.size) {
      // cut at quiet moments, about every part length
      const cuts = [0];
      while (st.idx.duration - cuts[cuts.length - 1] > len * 1.3) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const at = await DS.quietCut(st.file, st.idx, cuts[cuts.length - 1] + len, 30);
        cuts.push(at);
        msg('longMsg', `Planning the parts: ${cuts.length} so far (${hms(at)} of ${hms(st.idx.duration)})…`);
        bar(at / st.idx.duration);
      }
      cuts.push(st.idx.duration);
      prog = { file: st.file.name, size: st.file.size, duration: st.idx.duration, partLen: len, cuts, done: [], err: [] };
      await writeJson('dub-progress.json', prog);
    }
    prog.err = prog.err || [];
    const n = prog.cuts.length - 1;
    renderParts();
    for (let k = 0; k < n; k++) {
      if (prog.done[k]) continue;
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const t0 = prog.cuts[k], t1 = prog.cuts[k + 1];
      const label = `Part ${k + 1} of ${n} (${hms(t0)} – ${hms(t1)})`;
      st.part = { k, t0, t1 };
      st.dur = t1 - t0;
      st.mix = null; st.mixKey = ''; st.audio = null;
      renderParts();
      try {
        msg('longMsg', `${label}: reading the sound…`);
        st.audio = await DS.readAudioRange(st.file, st.idx, t0, t1, (f) => bar(f));
        const saved = await readJson(`part-${pad(k)}.json`);
        st.segs = saved && saved.segs ? saved.segs : [];
        renderLines();
        const save = () => writeJson(`part-${pad(k)}.json`, { t0, t1, segs: segsOut() });
        if (!st.segs.length || (doDub() && !st.segs.some((s) => s.text))) {
          msg('longMsg', `${label}: finding the words…`);
          await findWords(signal);
          await save();
        }
        if (doDub()) {
          if ($('asr').value === 'loud') throw new Error('Dubbing needs words. In step 2 choose Whisper, an online API or an .srt file.');
          msg('longMsg', `${label}: translating…`);
          await translateAll(signal, true);
          await save();
          msg('longMsg', `${label}: making the voice…`);
          await voiceAll(signal);
          if (st.segs.some((s) => s.err && s.dub && !s.clip)) throw new Error(`Some lines could not be voiced (${(st.segs.find((s) => s.err) || {}).err}).`);
        }
        msg('longMsg', `${label}: exporting…`);
        const fh = await st.dir.getFileHandle(`part-${pad(k)}.mp4`, { create: true });
        const r = await exportVideo(signal, { fileHandle: fh });
        await writeJson(`part-${pad(k)}.json`, { t0, t1, segs: segsOut(), outDur: r.plan.total, captions: captionsFor(r.plan).lines.map((l) => ({ start: l.start, end: l.end, text: l.text })) });
        prog.done[k] = true;
        prog.err[k] = '';
        await writeJson('dub-progress.json', prog);
      } catch (e) {
        if (e.name !== 'AbortError') { prog.err[k] = e.message; await writeJson('dub-progress.json', prog).catch(() => {}); }
        throw e;
      } finally {
        st.audio = null; st.mix = null;
        for (const s of st.segs) s.clip = null; // free memory before the next part
        st.part = null;
        st.dur = prog.duration;
        renderParts();
      }
    }
    await joinAll(signal);
  }

  async function joinAll(signal) {
    if (!prog || !st.dir) throw new Error('Start the long video first.');
    const n = prog.cuts.length - 1;
    const files = [], caps = [];
    for (let k = 0; k < n; k++) {
      let f;
      try { f = await (await st.dir.getFileHandle(`part-${pad(k)}.mp4`)).getFile(); } catch (e) { throw new Error(`Part ${k + 1} is missing in the folder. Press "Choose a folder and start" to make it.`); }
      files.push(f);
    }
    const name = st.file.name.replace(/\.[^.]+$/, '') + (doDub() ? '-dub-' + $('tgtLang').value : '-edit');
    msg('longMsg', `Joining ${n} parts into ${name}.mp4…`);
    const out = await (await st.dir.getFileHandle(name + '.mp4', { create: true })).createWritable();
    const starts = await DS.joinParts(files, out, (f, t) => { bar(f); msg('longMsg', t); }, signal);
    for (let k = 0; k < n; k++) {
      const j = await readJson(`part-${pad(k)}.json`);
      if (j && j.captions) for (const c of j.captions) caps.push({ start: c.start + starts[k], end: c.end + starts[k], text: c.text });
    }
    if (caps.length) {
      const w = await (await st.dir.getFileHandle(name + '.srt', { create: true })).createWritable();
      await w.write(DS.toSrt(caps));
      await w.close();
    }
    msg('longMsg', `✓ Done! ${name}.mp4${caps.length ? ' and ' + name + '.srt' : ''} are in your folder. You can delete the part-… files.`, 'good');
    say('✓ Long video ready.');
  }

  async function pickDir() {
    if (!window.showDirectoryPicker) throw new Error('This browser cannot save into a folder. Use Chrome or Edge on a computer.');
    st.dir = await window.showDirectoryPicker({ id: 'dub-long', mode: 'readwrite' });
  }
  $('longStart').addEventListener('click', async () => {
    if (st.busy || !st.file) return;
    try { await pickDir(); } catch (e) { if (e.name !== 'AbortError') msg('longMsg', e.message, 'err'); return; }
    run('Long video…', longRun).catch((e) => {
      if (e.name === 'AbortError') msg('longMsg', 'Stopped. Press "Choose a folder and start" and pick the same folder to continue.');
      else msg('longMsg', '⚠ ' + e.message + ' Fix it, then press "Choose a folder and start" and pick the same folder to continue.', 'err');
      renderParts();
    });
  });
  $('longJoin').addEventListener('click', () => {
    run('Joining…', joinAll).catch((e) => { if (e.name !== 'AbortError') msg('longMsg', '⚠ ' + e.message, 'err'); });
  });

  refreshUi();
  if (!DS.canExport()) say('Open this page in Chrome or Edge on a computer to export videos.');
})();
