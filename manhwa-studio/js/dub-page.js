/* dub-page.js — the "Dub a video" page. The work itself is in dub.js. */
(function () {
  const MS = window.MS, D = MS.dub;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem('ms.' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('ms.' + k, v); } catch (e) { /* private mode */ } },
  };
  const st = { file: null, info: null, proj: null, srtText: '', busy: false, ctrl: null, lock: null };
  window.MSDub = st;

  /* ---------------- settings (shared with the main app where it makes sense) ---------------- */
  const PRESETS = ['gemini', 'glm', 'zai'];
  const savedPreset = store.get('compatPreset');
  $('service').value = PRESETS.includes(savedPreset) ? savedPreset : 'gemini';
  $('aiKey').value = store.get('compatKey') || '';
  $('aiModel').value = store.get('compatModel') || 'auto';
  $('voiceName').value = store.get('ttsVoice') || MS.BUNTY || 'Bunty';
  $('mirliUrl').value = store.get('mirliUrl') || '';
  $('dubLang').value = store.get('dubLang') || 'hindi';
  $('whisperModel').value = store.get('dubWhisper') || 'base';
  $('origVol').value = store.get('dubOrigVol') || '12';
  const src0 = store.get('dubSource');
  if (src0) { const r = document.querySelector(`input[name=src][value="${src0}"]`); if (r) r.checked = true; }
  const source = () => (document.querySelector('input[name=src]:checked') || {}).value || 'whisper';

  $('service').addEventListener('change', () => {
    const pr = MS.COMPAT_PRESETS[$('service').value];
    store.set('compatPreset', $('service').value);
    store.set('compatBase', pr.base);
    $('aiModel').value = pr.model;
    store.set('compatModel', pr.model);
    refresh();
  });
  for (const [id, key] of [['aiKey', 'compatKey'], ['aiModel', 'compatModel'], ['voiceName', 'ttsVoice'], ['mirliUrl', 'mirliUrl'], ['dubLang', 'dubLang'], ['whisperModel', 'dubWhisper'], ['origVol', 'dubOrigVol']]) {
    $(id).addEventListener('change', () => { store.set(key, $(id).value.trim()); refresh(); });
    $(id).addEventListener('input', refresh);
  }
  document.querySelectorAll('input[name=src]').forEach((r) => r.addEventListener('change', () => { store.set('dubSource', source()); refresh(); }));

  const aiCfg = () => ({ base: MS.COMPAT_PRESETS[$('service').value].base, key: $('aiKey').value.trim(), model: $('aiModel').value.trim() || 'auto' });
  const voiceCfg = () => ({ provider: 'mirli', voice: $('voiceName').value.trim() || 'Bunty', mirliUrl: $('mirliUrl').value.trim() });

  /* ---------------- busy / progress ---------------- */
  function setStatus(t) { $('status').textContent = t; }
  function progress(frac, text) {
    $('busyBox').hidden = false;
    $('busyBar').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
    $('busyText').textContent = text;
    setStatus(text);
  }
  async function busy(label, fn) {
    if (st.busy) return;
    st.busy = true;
    st.ctrl = new AbortController();
    refresh();
    progress(0, label + '…');
    try { st.lock = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; } catch (e) { st.lock = null; }
    try {
      return await fn(st.ctrl.signal);
    } catch (e) {
      if (e.name === 'AbortError') progress(0, 'Stopped. Press the button again to carry on from here.');
      else { progress(0, 'Problem: ' + e.message); console.error(e); }
      return undefined;
    } finally {
      st.busy = false;
      st.ctrl = null;
      if (st.lock) { st.lock.release().catch(() => {}); st.lock = null; }
      refresh();
    }
  }
  $('stop').addEventListener('click', () => { if (st.ctrl) st.ctrl.abort(); });
  window.addEventListener('beforeunload', (e) => { if (st.busy) { e.preventDefault(); e.returnValue = ''; } });

  const save = () => D.put('proj', st.proj.fp, st.proj);
  const lines = () => (st.proj && st.proj.lines) || [];
  const translated = () => lines().filter((l) => l.hi).length;
  const hasText = () => !!(st.proj && st.proj.lines && st.proj.lines.length && (st.proj.heardAll || st.proj.textFrom === 'srt'));

  /* ---------------- 1. video ---------------- */
  async function openVideo(file) {
    if (!file || st.busy) return;
    st.file = file;
    $('videoMeta').textContent = 'Reading the video…';
    st.info = await D.probe(file);
    const fp = D.fingerprint(file);
    st.proj = (await D.get('proj', fp)) || { fp, name: file.name, lines: [] };
    st.proj.duration = st.info.duration || st.proj.duration || 0;
    const i = st.info;
    $('videoMeta').textContent = `${file.name} · ${D.fmt(i.duration)} · ${file.size >= 1e9 ? (file.size / 1e9).toFixed(2) + ' GB' : Math.max(1, Math.round(file.size / 1e6)) + ' MB'}` +
      (i.mp4 ? ` · ${i.width}×${i.height} ${i.videoCodec || ''}${i.audioCodec ? ' + ' + i.audioCodec : ''}` : '') +
      (!i.mp4 ? ` · Not MP4 (${i.why}). Use a subtitles file for the text, and "Dubbed sound only" to save; for the full video convert it to MP4 first (HandBrake, free).`
        : !i.videoOk ? ' · The picture format cannot be copied: "Dubbed sound only" still works.'
          : !i.audioOk ? ` · Note: ${i.why}, so use a subtitles file for the text.` : '');
    if (!i.mp4 || !i.audioOk) {
      const r = document.querySelector('input[name=src][value=srt]');
      r.checked = true;
    }
    showProgressOfProject();
    refresh();
  }
  $('videoInput').addEventListener('change', (e) => openVideo(e.target.files[0]));
  const drop = $('videoDrop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); openVideo(e.dataTransfer.files[0]); });
  $('startOver').addEventListener('click', async () => {
    if (!st.proj || st.busy || !confirm('Forget the text, translation and Bunty lines made for this video?')) return;
    await D.delPrefix('clips', st.proj.fp + '|');
    st.proj = { fp: st.proj.fp, name: st.proj.name, duration: st.proj.duration, lines: [] };
    await save();
    showProgressOfProject();
    refresh();
  });

  function showProgressOfProject() {
    const L = lines(), p = st.proj;
    $('textMeta').textContent = !p ? '' : hasText() ? `${L.length} English lines ready${p.textFrom === 'srt' ? ' (from the subtitles file)' : ''}.`
      : p.heardUntil ? `Text done up to ${D.fmt(p.heardUntil)} of ${D.fmt(p.duration)}: press Get English text to carry on.` : '';
    $('trMeta').textContent = L.length && translated() ? `${translated()} of ${L.length} lines translated${p.lang ? ` (${p.lang})` : ''}.` : '';
    const v = D.voicedCount(L), bad = L.filter((l) => l.verr && l.vtext !== l.hi).length;
    $('voiceMeta').textContent = L.length && (v || bad) ? `Bunty has spoken ${v} of ${translated()} lines.${bad ? ` ${bad} failed: ${L.find((l) => l.verr).verr}` : ''}` : '';
    renderLines();
  }

  function renderLines() {
    const L = lines(), t = $('linesTable');
    t.textContent = '';
    $('linesHint').textContent = L.length ? `First ${Math.min(L.length, 60)} of ${L.length} lines:` : 'The first lines appear here after step 2.';
    for (const l of L.slice(0, 60)) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'); a.textContent = D.fmt(l.s);
      const b = document.createElement('td'); b.textContent = l.en;
      const c = document.createElement('td'); c.textContent = l.hi || '…';
      if (l.verr && l.vtext !== l.hi) c.className = 'bad';
      tr.append(a, b, c);
      t.append(tr);
    }
  }

  /* ---------------- 2. English text ---------------- */
  $('srtInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    st.srtText = f ? await f.text() : '';
    if (f) { document.querySelector('input[name=src][value=srt]').checked = true; store.set('dubSource', 'srt'); }
    refresh();
  });

  async function stepText(signal) {
    if (hasText()) return;
    const how = source();
    if (how === 'srt') {
      if (!st.srtText) throw new Error('Choose the English subtitles file in step 2 first.');
      const L = D.parseSubs(st.srtText);
      if (!L.length) throw new Error('No subtitles found in that file.');
      st.proj.lines = L;
      st.proj.textFrom = 'srt';
      st.proj.heardAll = true;
      await save();
    } else {
      if (!st.info || !st.info.mp4 || !st.info.audioOk) throw new Error('The app cannot listen to this file. Use a subtitles file instead.');
      if (how === 'gemini' && !MS.isGeminiBase(aiCfg().base)) throw new Error('"Gemini listens" needs Google Gemini chosen in step 3 (with its key).');
      if (how === 'gemini' && !aiCfg().key) throw new Error('Add your free Gemini key in step 3 first.');
      st.proj.textFrom = how;
      await D.transcribe(st.file, st.proj, {
        method: how, model: D.WHISPER_MODELS[$('whisperModel').value], cfg: aiCfg(), signal,
        onProgress: (f, m) => { progress(f, m); showProgressOfProject(); }, save,
      });
    }
    showProgressOfProject();
  }

  async function stepTranslate(signal) {
    const cfg = aiCfg();
    if (MS.compatNeedsKey(cfg.base) && !cfg.key) throw new Error('Add your free AI key in step 3 (Gemini or GLM) first.');
    const lang = $('dubLang').value;
    if (st.proj.lang && st.proj.lang !== lang && translated()) {
      if (!confirm(`The lines are already translated to ${st.proj.lang}. Translate everything again to ${lang}?`)) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
      lines().forEach((l) => delete l.hi);
    }
    st.proj.lang = lang;
    if (translated() === lines().length) return;
    await D.translate(lines(), { cfg, lang, signal, save, onProgress: (f, m) => { progress(f, m); showProgressOfProject(); } });
    showProgressOfProject();
  }

  async function stepVoice(signal) {
    const r = await D.voiceAll(st.proj.fp, lines(), { tcfg: voiceCfg(), signal, save, onProgress: (f, m) => { progress(f, m); if (Math.random() < 0.1) showProgressOfProject(); } });
    showProgressOfProject();
    if (r.failed) setStatus(`${r.failed} line(s) could not be spoken: ${r.firstErr.message}`);
    return r;
  }

  const outName = (ext) => st.file.name.replace(/\.[^.]+$/, '') + (st.proj.lang === 'hinglish' ? ' (Hinglish dub)' : ' (Hindi dub)') + ext;
  /** Ask where to save (must happen right after the click). Returns a writable or null. */
  async function askSave(video) {
    if (!window.showSaveFilePicker) return null;
    const ext = video ? '.mp4' : '.m4a';
    const h = await window.showSaveFilePicker({
      suggestedName: outName(ext),
      types: [{ description: video ? 'MP4 video' : 'M4A sound', accept: { [video ? 'video/mp4' : 'audio/mp4']: [ext] } }],
    });
    return h.createWritable();
  }
  async function stepExport(signal, video, writable) {
    if (!D.voicedCount(lines())) throw new Error('No Bunty lines yet: do step 4 first.');
    try {
      const blob = await D.exportDub({
        file: st.file, fp: st.proj.fp, lines: lines(), duration: st.info.duration, origVol: +$('origVol').value / 100,
        video, writable, signal, onProgress: (f, m) => progress(f, m),
      });
      if (blob) download(blob, outName(video ? '.mp4' : '.m4a'));
      const missing = translated() - D.voicedCount(lines());
      progress(1, `Done! The dubbed ${video ? 'video' : 'sound'} is saved.${missing ? ` (${missing} line(s) had no voice and are silent.)` : ''}`);
      $('saveMeta').textContent = `Saved ${outName(video ? '.mp4' : '.m4a')}.`;
    } catch (e) {
      if (writable) await writable.abort().catch(() => {});
      throw e;
    }
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /* ---------------- buttons ---------------- */
  $('getText').addEventListener('click', () => busy('Getting the English text', stepText));
  $('dlEn').addEventListener('click', () => download(new Blob([D.toSrt(lines(), 'en')], { type: 'text/plain' }), st.file.name.replace(/\.[^.]+$/, '') + ' (English).srt'));
  $('translate').addEventListener('click', () => busy('Translating', stepTranslate).then(() => { if (translated() && translated() === lines().length) progress(1, 'Translation done.'); }));
  $('dlHi').addEventListener('click', () => download(new Blob([D.toSrt(lines(), 'hi')], { type: 'text/plain' }), outName('.srt')));
  $('dlHiSub').addEventListener('click', () => $('dlHi').click());
  $('hiInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f || !lines().length) return;
    const n = D.applySrt(lines(), await f.text(), 'hi');
    await save();
    showProgressOfProject();
    setStatus(`Took ${n} translated lines from ${f.name}. Changed lines will be spoken again.`);
    e.target.value = '';
    refresh();
  });
  $('speak').addEventListener('click', () => busy('Bunty is speaking', async (signal) => {
    const r = await stepVoice(signal);
    progress(1, r.failed ? `Done, but ${r.failed} line(s) failed: ${r.firstErr.message}` : 'Bunty has spoken every line.');
  }));
  $('findBunty').addEventListener('click', async () => {
    try {
      const vs = await MS.mirliVoices(voiceCfg());
      const names = vs.map((v) => v.name || v.id).filter(Boolean);
      const b = names.find((n) => /bunty/i.test(n));
      if (b) { $('voiceName').value = b; store.set('ttsVoice', b); setStatus('Found your voice in Mirli: ' + b); }
      else setStatus(`No voice named Bunty in Mirli. Voices: ${names.join(', ') || 'none'}. Make the Bunty clone in Mirli's Voice Lab.`);
    } catch (e) { setStatus(e.message); }
  });
  $('testVoice').addEventListener('click', async () => {
    try {
      setStatus('Bunty is speaking…');
      const url = await MS.testVoice(voiceCfg(), $('dubLang').value === 'hinglish' ? 'Namaste dosto, main Bunty hoon, aur ye video ab Hindi mein hai.' : 'नमस्ते दोस्तों, मैं बंटी हूँ, और ये वीडियो अब हिंदी में है।');
      new Audio(url).play();
      setStatus('Playing Bunty’s test line.');
    } catch (e) { setStatus(e.message); }
  });
  $('saveVideo').addEventListener('click', async () => {
    let w = null;
    try { w = await askSave(true); } catch (e) { return; } // cancelled
    busy('Saving the dubbed video', (signal) => stepExport(signal, true, w));
  });
  $('saveSound').addEventListener('click', async () => {
    let w = null;
    try { w = await askSave(false); } catch (e) { return; }
    busy('Saving the dubbed sound', (signal) => stepExport(signal, false, w));
  });
  $('doAll').addEventListener('click', async () => {
    const video = !!(st.info && st.info.mp4 && st.info.videoOk);
    let w = null;
    try { w = await askSave(video); } catch (e) { return; }
    busy('Dubbing', async (signal) => {
      try {
        await stepText(signal);
        await stepTranslate(signal);
        const r = await stepVoice(signal);
        if (!D.voicedCount(lines())) throw r.firstErr || new Error('Bunty did not speak any line.');
        await stepExport(signal, video, w);
      } catch (e) {
        if (w) await w.abort().catch(() => {});
        throw e;
      }
    });
  });

  const bindOut = () => { $('origVolOut').textContent = $('origVol').value + '%'; };
  $('origVol').addEventListener('input', bindOut);
  bindOut();

  /* ---------------- what can be pressed ---------------- */
  function refresh() {
    const how = source(), f = !!st.file, L = lines(), b = st.busy;
    $('srtBox').hidden = how !== 'srt';
    $('whisperBox').hidden = how !== 'whisper';
    const canListen = st.info && st.info.mp4 && st.info.audioOk;
    const textReady = hasText() || (how === 'srt' ? !!st.srtText : how === 'gemini' ? canListen && MS.isGeminiBase(aiCfg().base) && !!aiCfg().key : canListen);
    const cfg = aiCfg(), keyOk = !MS.compatNeedsKey(cfg.base) || !!cfg.key;
    $('getText').disabled = b || !f || hasText() || !textReady;
    $('dlEn').disabled = b || !L.length;
    $('translate').disabled = b || !hasText() || !keyOk;
    $('dlHi').disabled = $('dlHiSub').disabled = b || !translated();
    $('speak').disabled = b || !translated();
    const voiced = D.voicedCount(L);
    $('saveVideo').disabled = b || !voiced || !(st.info && st.info.mp4 && st.info.videoOk);
    $('saveSound').disabled = b || !voiced;
    $('startOver').hidden = !st.proj || !(L.length || st.proj.heardUntil);
    $('doAll').disabled = b || !f || !textReady || !keyOk;
    const items = [
      [f, f ? `Video: ${st.file.name}` : 'Video: choose it in step 1'],
      [textReady, hasText() ? `English text: ${L.length} lines ready` : how === 'srt' ? (st.srtText ? 'English text: from your subtitles file' : 'English text: choose the subtitles file (step 2)') : how === 'gemini' ? 'English text: Gemini listens (needs the Gemini key in step 3)' : 'English text: free speech-to-text in this browser'],
      [keyOk, keyOk ? `Translation: ${$('service').selectedOptions[0].textContent.split(' (')[0]}${L.length ? ` · ${translated()} of ${L.length} done` : ''}` : 'Translation: add your free Gemini or GLM key (step 3)'],
      [true, `Voice: ${$('voiceName').value || 'Bunty'} in Mirli (keep Mirli open)${L.length ? ` · ${voiced} lines spoken` : ''}`],
      [true, st.info && !(st.info.mp4 && st.info.videoOk) ? 'Save: dubbed sound only (this file’s picture cannot be copied)' : window.showSaveFilePicker ? 'Save: the dubbed MP4, straight to the place you choose' : 'Save: the dubbed MP4 is made in memory (use Chrome or Edge for long videos)'],
    ];
    const ul = $('readyList');
    ul.textContent = '';
    for (const [ok, t] of items) { const li = document.createElement('li'); li.textContent = (ok ? '✓ ' : '• ') + t; ul.append(li); }
  }
  refresh();
})();
