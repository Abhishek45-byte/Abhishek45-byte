/*
 * Voice Studio — voice tools that run in the browser.
 * Uses Manhwa Studio's voice code: ../manhwa-studio/js/tts.js (providers, clone)
 * and ../manhwa-studio/js/localvoice.js (free Piper voice, Hinglish → Devanagari).
 */
(function () {
  const MS = window.MS;
  const SR = 48000;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem('vs.' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('vs.' + k, v); } catch (e) { /* private mode */ } },
  };
  const status = (t) => ($('status').textContent = t);
  const msg = (el, t, kind) => { el.textContent = t; el.className = 'hint' + (kind ? ' ' + kind : ''); };
  const fmt = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------------- settings ---------------- */
  let freeSample = null; // free clone: { blob, seconds, id } kept in IndexedDB
  const SAVED = ['space', 'provider', 'lang', 'localVoice', 'localSpeed', 'energy', 'url', 'script', 'split', 'gap', 'target', 'body'];
  for (const id of SAVED) {
    const v = store.get(id);
    if (v != null && $(id)) $(id).value = v;
    $(id).addEventListener('input', () => store.set(id, $(id).value));
    $(id).addEventListener('change', () => store.set(id, $(id).value));
  }
  // keys per provider, so switching does not mix them up
  const keyOf = (p) => 'key_' + p;
  function loadKey() { $('key').value = store.get(keyOf($('provider').value)) || ''; $('voiceId').value = store.get('voice_' + $('provider').value) || ''; }
  $('key').addEventListener('input', () => store.set(keyOf($('provider').value), $('key').value.trim()));
  $('voiceId').addEventListener('input', () => store.set('voice_' + $('provider').value, $('voiceId').value.trim()));
  $('hfToken').value = store.get('hfToken') || '';
  $('hfToken').addEventListener('input', () => store.set('hfToken', $('hfToken').value.trim()));

  const HELP = {
    freeclone: 'Your own voice, free: no key, no account. Record your sample once in the "Clone my voice" tab. Each line is made by the free Chatterbox voice AI on Hugging Face (Hindi + English), so it needs internet and takes a few seconds per line. Free GPU time is limited per day: a free Hugging Face token gives more.',
    local: 'Free, no server, no key. Runs on this computer: the first time it downloads the voice (about 80 MB, kept for next time). Hinglish in English letters is read in Hindi. It is a ready-made voice, not your own.',
    custom: 'Your own cloned voice from your Kaggle notebook. See the "Kaggle server" tab: paste the https://….trycloudflare.com/tts link the notebook prints.',
    elevenlabs: 'Paste your ElevenLabs API key. Voice ID: from your voice library, or clone your voice in the "Clone my voice" tab. Multilingual voices handle Hindi.',
    cartesia: 'Paste your Cartesia API key. Voice ID: from play.cartesia.ai, or clone your voice in the "Clone my voice" tab.',
    openai: 'Paste your OpenAI API key. Voice: onyx, ash, ballad, coral, echo, fable, nova, sage, shimmer or verse.',
  };
  function setProvider() {
    const p = $('provider').value;
    document.body.classList.toggle('p-local', p === 'local');
    document.body.classList.toggle('p-custom', p === 'custom');
    document.body.classList.toggle('p-key', p === 'elevenlabs' || p === 'cartesia' || p === 'openai');
    document.body.classList.toggle('p-free', p === 'freeclone');
    document.body.classList.toggle('p-energy', p === 'freeclone' || p === 'custom');
    document.body.classList.toggle('p-paid', p === 'elevenlabs' || p === 'cartesia');
    $('cloneGo').textContent = p === 'elevenlabs' || p === 'cartesia' ? `🧬 Clone my voice on ${p === 'cartesia' ? 'Cartesia' : 'ElevenLabs'}` : '🧬 Clone my voice (free)';
    $('providerHelp').textContent = HELP[p];
    loadKey();
    msg($('testMsg'), '');
  }
  $('provider').addEventListener('change', setProvider);
  setProvider();

  function cfg(onStatus) {
    return {
      provider: $('provider').value,
      key: $('key').value.trim(),
      voice: $('voiceId').value.trim(),
      language: $('lang').value,
      url: $('url').value.trim(),
      body: $('body').value,
      localVoice: $('localVoice').value,
      localSpeed: $('localSpeed').value,
      energy: $('energy').value,
      hfToken: $('hfToken').value.trim(),
      space: $('space').value.trim(),
      onStatus,
    };
  }
  const sig = (c) => [c.provider, c.provider === 'freeclone' && freeSample ? freeSample.id : '', c.voice, c.language, c.url, c.localVoice, c.localSpeed, c.energy].join('|');
  function checkCfg(c) {
    if ((c.provider === 'elevenlabs' || c.provider === 'cartesia' || c.provider === 'openai') && !c.key) throw new Error('Add your API key first (Voice section).');
    if (c.provider === 'custom' && !c.url) throw new Error('Add your voice server URL first (see the Kaggle server tab).');
    if (c.provider === 'freeclone' && !freeSample) throw new Error('Record or upload your voice first in the "Clone my voice" tab.');
  }

  /* ---------------- audio helpers ---------------- */
  let actx = null;
  const ctx = () => (actx = actx || new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SR }));
  async function decode(ab) {
    const buf = await ctx().decodeAudioData(ab.slice ? ab.slice(0) : ab);
    const n = buf.length, out = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
    }
    return out;
  }
  function trimEdges(a, thr = 0.012) {
    let s = 0, e = a.length;
    while (s < e && Math.abs(a[s]) < thr) s++;
    while (e > s && Math.abs(a[e - 1]) < thr) e--;
    return a.slice(Math.max(0, s - 960), Math.min(a.length, e + 2400));
  }
  function wavBlob(f32) {
    const pcm = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) { const v = f32[i]; pcm[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767); }
    return MS.makeWav(pcm, SR);
  }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  let playing = null;
  function play(f32OrUrl) {
    if (playing) { playing.pause(); playing = null; }
    const url = typeof f32OrUrl === 'string' ? f32OrUrl : URL.createObjectURL(wavBlob(f32OrUrl));
    playing = new Audio(url);
    playing.play().catch(() => {});
  }
  const setAudio = (el, blob) => { if (el.src) URL.revokeObjectURL(el.src); el.src = URL.createObjectURL(blob); el.hidden = false; };

  async function speak(c, text, signal) {
    checkCfg(c);
    return trimEdges(await decode(await MS.synth(c, text, null, null, signal)));
  }

  /* ---------------- tabs ---------------- */
  function showTab(name) {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
    store.set('tab', name);
  }
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  document.addEventListener('click', (e) => { const a = e.target.closest('[data-goto]'); if (a) { e.preventDefault(); showTab(a.dataset.goto); } });
  if (store.get('tab') && document.querySelector(`.tab[data-tab="${store.get('tab')}"]`)) showTab(store.get('tab'));

  /* ---------------- test voice ---------------- */
  $('testVoice').addEventListener('click', async () => {
    const english = $('lang').value === 'english' || /^en/.test($('localVoice').value) && $('provider').value === 'local';
    const line = english ? 'Hello friends! This is how my voiceover sounds.' : 'Namaste dosto! Ye meri aawaz hai, aaj ki kahani mein aapka swagat hai.';
    $('testVoice').disabled = true;
    msg($('testMsg'), 'Preparing the voice…');
    try {
      const a = await speak(cfg((t) => msg($('testMsg'), t)), line);
      play(a);
      msg($('testMsg'), 'It works! Playing a test line.', 'good');
    } catch (e) {
      msg($('testMsg'), 'Test failed: ' + e.message, 'err');
    } finally {
      $('testVoice').disabled = false;
    }
  });

  /* ================= Script → voiceover ================= */
  let clips = []; // { text, audio: Float32Array|null, sig, err }
  let task = null;
  let fullBlob = null, srt = '';

  function splitScript(text, mode) {
    const clean = (s) => s.replace(/^\s*(?:panel\s*)?\d+\s*[.):\-–]\s*/i, '').replace(/\s+/g, ' ').trim();
    let parts;
    if (mode === 'paras') parts = text.split(/\n\s*\n/);
    else if (mode === 'sentences') parts = text.split(/\n+/).flatMap((l) => clean(l).match(/[^.!?।]+[.!?।]+["'”’)]*|[^.!?।]+$/g) || []);
    else parts = text.split(/\n/);
    return parts.map(clean).filter((s) => /[\p{L}\p{N}]/u.test(s));
  }
  function updateScriptMeta() {
    const n = splitScript($('script').value, $('split').value).length;
    const words = ($('script').value.match(/\S+/g) || []).length;
    $('scriptMeta').textContent = `${n} clip${n === 1 ? '' : 's'} · ${words} words · about ${fmt(words / 2.4)} of speech`;
  }
  $('script').addEventListener('input', updateScriptMeta);
  $('split').addEventListener('change', updateScriptMeta);
  updateScriptMeta();
  $('scriptFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $('script').value = await f.text();
    store.set('script', $('script').value);
    updateScriptMeta();
    e.target.value = '';
  });

  function parseTarget(v) {
    const m = String(v || '').trim().match(/^(?:(\d+):)?(\d+)(?:[:.](\d+))?$/);
    if (!m) return 0;
    const parts = String(v).trim().split(/[:.]/).map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] * 60; // a single number = minutes
  }

  function renderClips() {
    $('clipsCard').hidden = !clips.length;
    const done = clips.filter((c) => c.audio).length;
    $('clipsMeta').textContent = `${done}/${clips.length} made`;
    $('clips').innerHTML = clips.map((c, i) => `
      <li class="${c.err ? 'bad' : ''} ${c.busy ? 'busy' : ''}" data-i="${i}">
        <textarea rows="1" aria-label="Line ${i + 1}">${esc(c.text)}</textarea>
        <div class="acts">
          <span class="dur">${c.audio ? (c.audio.length / SR).toFixed(1) + 's' : c.busy ? '…' : ''}</span>
          <button class="btn" data-a="play" type="button" ${c.audio ? '' : 'disabled'} title="Play">▶</button>
          <button class="btn" data-a="redo" type="button" ${task ? 'disabled' : ''} title="Make this clip again">↻</button>
          <button class="btn" data-a="dl" type="button" ${c.audio ? '' : 'disabled'} title="Download this clip">⬇</button>
        </div>
        ${c.err ? `<div class="err">${esc(c.err)}</div>` : ''}
      </li>`).join('');
  }
  $('clips').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const i = +b.closest('li').dataset.i;
    const c = clips[i];
    if (b.dataset.a === 'play' && c.audio) play(c.audio);
    if (b.dataset.a === 'dl' && c.audio) download(wavBlob(c.audio), `clip-${String(i + 1).padStart(3, '0')}.wav`);
    if (b.dataset.a === 'redo') { c.audio = null; c.sig = ''; await makeAll([i]); }
  });
  $('clips').addEventListener('input', (e) => {
    const li = e.target.closest('li');
    if (!li || e.target.tagName !== 'TEXTAREA') return;
    const c = clips[+li.dataset.i];
    c.text = e.target.value.replace(/\s+/g, ' ').trim();
  });

  function buildFull() {
    const ready = clips.filter((c) => c.audio);
    if (!ready.length) { fullBlob = null; $('full').hidden = true; $('download').disabled = $('downloadSrt').disabled = true; return; }
    const gap = +$('gap').value;
    const speech = ready.reduce((a, c) => a + c.audio.length, 0) / SR;
    const natural = speech + gap * ready.length;
    const target = parseTarget($('target').value);
    const g = target > natural ? gap + (target - natural) / ready.length : gap;
    const gapN = Math.round(g * SR);
    const lead = Math.round(0.15 * SR);
    const total = lead + ready.reduce((a, c) => a + c.audio.length + gapN, 0);
    const out = new Float32Array(total);
    let at = lead;
    const cues = [];
    const ts = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, x = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
    for (const c of ready) {
      out.set(c.audio, at);
      cues.push(`${cues.length + 1}\n${ts(at / SR)} --> ${ts((at + c.audio.length) / SR)}\n${c.text}\n`);
      at += c.audio.length + gapN;
    }
    srt = cues.join('\n');
    fullBlob = wavBlob(out);
    setAudio($('full'), fullBlob);
    $('download').disabled = $('downloadSrt').disabled = false;
    let note = `Voiceover: ${fmt(total / SR)} (${ready.length}/${clips.length} clips).`;
    if (target && target < natural - 1) note += ` Your target ${fmt(target)} is shorter than the speech itself: choose a faster speed or shorter pauses.`;
    else if (target) note += ` Stretched to your target with longer pauses.`;
    return note;
  }
  $('gap').addEventListener('change', () => { if (clips.some((c) => c.audio)) msg($('makeMsg'), buildFull()); });
  $('target').addEventListener('change', () => { if (clips.some((c) => c.audio)) msg($('makeMsg'), buildFull()); });

  async function makeAll(only) {
    if (task) return;
    const c = cfg((t) => msg($('makeMsg'), t));
    try { checkCfg(c); } catch (e) { msg($('makeMsg'), e.message, 'err'); return; }
    if (!only) {
      const lines = splitScript($('script').value, $('split').value);
      if (!lines.length) { msg($('makeMsg'), 'Paste your script first.', 'err'); return; }
      // keep clips whose text and voice did not change
      const old = new Map(clips.filter((x) => x.audio).map((x) => [x.sig + '§' + x.text, x.audio]));
      clips = lines.map((text) => ({ text, audio: old.get(sig(c) + '§' + text) || null, sig: old.has(sig(c) + '§' + text) ? sig(c) : '' }));
    }
    const todo = (only || clips.map((x, i) => i)).filter((i) => !clips[i].audio || clips[i].sig !== sig(c));
    const ctrl = new AbortController();
    task = ctrl;
    $('make').disabled = true;
    $('stop').hidden = false;
    $('prog').hidden = false;
    let done = 0, failed = 0, firstErr = null;
    const total = todo.length;
    const bar = () => ($('progBar').style.width = ((done + failed) / Math.max(1, total)) * 100 + '%');
    bar();
    renderClips();
    const worker = async () => {
      while (todo.length) {
        if (ctrl.signal.aborted) return;
        if (!done && failed >= 3) return; // server down / bad key: stop early
        const i = todo.shift();
        const clip = clips[i];
        clip.busy = true;
        clip.err = '';
        renderClips();
        try {
          clip.audio = await speak(c, clip.text, ctrl.signal);
          clip.sig = sig(c);
          done++;
        } catch (e) {
          if (e.name === 'AbortError') return;
          clip.err = e.message;
          firstErr = firstErr || e;
          failed++;
          if (e.status === 429 || e.status === 401) todo.length = 0; // quota used up / bad token: no point going on
        }
        clip.busy = false;
        bar();
        renderClips();
        msg($('makeMsg'), `Making clip ${done + failed} of ${total}…`);
        status(`Voiceover: ${done + failed}/${total}`);
      }
    };
    try {
      if (c.provider === 'local') await worker(); // runs on this computer: one at a time
      else if (c.provider === 'freeclone') await Promise.all([worker(), worker()]); // shared free GPU: be gentle
      else await Promise.all([worker(), worker(), worker()]);
    } finally {
      task = null;
      clips.forEach((x) => (x.busy = false));
      $('make').disabled = false;
      $('stop').hidden = true;
      $('prog').hidden = true;
      renderClips();
    }
    const note = buildFull() || '';
    if (ctrl.signal.aborted) msg($('makeMsg'), 'Stopped. ' + note);
    else if (failed) msg($('makeMsg'), `${failed} clip(s) failed: ${firstErr && firstErr.message}. Press ↻ on a red clip, or 🎙 Make voiceover again to retry only those. ${note}`, 'err');
    else msg($('makeMsg'), 'Done! ' + note, 'good');
    status(failed ? 'Voiceover finished with errors' : 'Voiceover ready');
  }
  $('make').addEventListener('click', () => makeAll());
  $('stop').addEventListener('click', () => task && task.abort());
  $('download').addEventListener('click', () => fullBlob && download(fullBlob, 'voiceover.wav'));
  $('downloadSrt').addEventListener('click', () => srt && download(new Blob([srt], { type: 'text/plain' }), 'voiceover.srt'));

  /* ================= recorder (shared) ================= */
  function recorder(btn, timerEl, onDone) {
    let rec = null, t0 = 0, iv = 0, stream = null;
    btn.addEventListener('click', async () => {
      if (rec) { rec.stop(); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
      } catch (e) {
        timerEl.textContent = 'Microphone not allowed. Allow it in the browser, or upload a recording.';
        return;
      }
      const chunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(iv);
        btn.textContent = '● Record again';
        btn.classList.remove('rec');
        rec = null;
        onDone(new Blob(chunks, { type: chunks[0] ? chunks[0].type : 'audio/webm' }), (performance.now() - t0) / 1000);
      };
      rec.start(250);
      t0 = performance.now();
      btn.textContent = '■ Stop';
      btn.classList.add('rec');
      iv = setInterval(() => (timerEl.textContent = 'Recording… ' + fmt((performance.now() - t0) / 1000)), 250);
    });
  }

  /* ================= clone ================= */
  let cloneSample = null;
  async function setCloneSample(blob, secs) {
    try {
      cloneSample = (await MS.toWavSample(blob)).wav;
      setAudio($('clonePreview'), cloneSample);
      const s = secs || (await decode(await cloneSample.arrayBuffer())).length / SR;
      $('cloneTimer').textContent = `Sample: ${fmt(s)}${s < 15 ? ' (a bit short: 20–60 s works best)' : ''}`;
    } catch (e) {
      cloneSample = null;
      $('cloneTimer').textContent = 'Could not read that audio file.';
    }
    cloneReady();
  }
  function cloneReady() { $('cloneGo').disabled = !cloneSample || !$('cloneOk').checked; }
  recorder($('cloneRec'), $('cloneTimer'), (blob, secs) => setCloneSample(blob, secs));
  $('cloneFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) setCloneSample(f); e.target.value = ''; });
  $('cloneOk').addEventListener('change', cloneReady);
  $('cloneGo').addEventListener('click', async () => {
    const p = $('provider').value;
    if (p !== 'elevenlabs' && p !== 'cartesia') return freeCloneGo();
    $('cloneGo').disabled = true;
    msg($('cloneMsg'), 'Cloning your voice…');
    try {
      const id = await MS.cloneVoice({ provider: p, key: $('key').value.trim(), wav: cloneSample, name: $('cloneName').value.trim(), language: $('lang').value });
      $('voiceId').value = id;
      store.set('voice_' + p, id);
      msg($('cloneMsg'), `Done! Your voice ID (${id}) is filled in. Press ▶ Test the voice.`, 'good');
      status('Voice cloned');
    } catch (e) {
      msg($('cloneMsg'), 'Clone failed: ' + e.message, 'err');
    } finally {
      cloneReady();
    }
  });

  /* free clone: keep the sample in this browser, speak with Chatterbox */
  async function freeCloneGo() {
    $('cloneGo').disabled = true;
    msg($('cloneMsg'), 'Saving your voice sample…');
    try {
      freeSample = await MS.freeClone.saveSample(cloneSample);
      showFreeSample();
      $('provider').value = 'freeclone';
      store.set('provider', 'freeclone');
      setProvider();
      msg($('cloneMsg'), 'Saved. Making a test line in your voice (the first one can take up to a minute)…');
      const english = $('lang').value === 'english';
      const a = await speak(cfg((t) => msg($('cloneMsg'), t)), english ? 'Hello friends! This is my own cloned voice, and it was free.' : 'Namaste dosto! Ye meri apni aawaz hai, bilkul free.');
      play(a);
      msg($('cloneMsg'), 'Done! Your voice is ready and chosen in Voice above ("My cloned voice — free"). Now make a voiceover in "Script → Voice".', 'good');
      status('Voice cloned (free)');
    } catch (e) {
      msg($('cloneMsg'), freeSample ? 'Your sample is saved, but the test line failed: ' + e.message : 'Clone failed: ' + e.message, 'err');
    } finally {
      cloneReady();
    }
  }
  function showFreeSample() {
    $('freeSample').innerHTML = freeSample
      ? `✔ Your voice sample is saved (${fmt(freeSample.seconds)}). <a href="#" data-goto="clone">Change it</a>`
      : 'No voice sample yet. <a href="#" data-goto="clone">Record it in "Clone my voice"</a>';
    $('cloneForget').hidden = !freeSample;
  }
  $('cloneForget').addEventListener('click', async () => {
    await MS.freeClone.clearSample();
    freeSample = null;
    showFreeSample();
    msg($('cloneMsg'), 'Your saved sample is deleted from this browser.');
  });
  MS.freeClone.loadSample().then((s) => { freeSample = s; showFreeSample(); });

  /* ================= record & clean ================= */
  let source = null, cleaned = null;
  async function setSource(blob, secs) {
    try {
      source = await decode(await blob.arrayBuffer());
      setAudio($('recPreview'), blob);
      $('recTimer').textContent = `Audio: ${fmt(secs || source.length / SR)}`;
      $('clean').disabled = false;
    } catch (e) {
      source = null;
      $('recTimer').textContent = 'Could not read that file. Try WAV, MP3, M4A or a video file.';
      $('clean').disabled = true;
    }
  }
  recorder($('rec'), $('recTimer'), (blob, secs) => setSource(blob, secs));
  $('recFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) setSource(f); e.target.value = ''; });

  async function highpass(a, hz) {
    const off = new OfflineAudioContext(1, a.length, SR);
    const buf = off.createBuffer(1, a.length, SR);
    buf.copyToChannel(a, 0);
    const src = off.createBufferSource();
    src.buffer = buf;
    const f = off.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hz;
    src.connect(f).connect(off.destination);
    src.start();
    return (await off.startRendering()).getChannelData(0).slice();
  }
  async function resample(a, rate) {
    const len = Math.ceil(a.length / rate);
    const off = new OfflineAudioContext(1, len, SR);
    const buf = off.createBuffer(1, a.length, SR);
    buf.copyToChannel(a, 0);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(off.destination);
    src.start();
    return (await off.startRendering()).getChannelData(0).slice();
  }
  const FR = Math.round(SR * 0.01); // 10 ms frames
  function frameRms(a) {
    const n = Math.floor(a.length / FR), r = new Float32Array(n);
    for (let f = 0; f < n; f++) { let s = 0; for (let i = f * FR; i < (f + 1) * FR; i++) s += a[i] * a[i]; r[f] = Math.sqrt(s / FR); }
    return r;
  }
  const pct = (arr, p) => { const s = Array.from(arr).sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] || 0; };

  /** Clean a voice recording: hum/hiss, silences, pauses, speed, loudness. */
  async function cleanAudio(a, o) {
    if (o.noise) {
      a = await highpass(a, 80);
      // gentle noise gate: quiet frames (breath / hiss between words) are turned down
      const r = frameRms(a);
      const floor = pct(r, 0.15);
      const thr = Math.max(0.004, floor * 2.5);
      let g = 1;
      for (let f = 0; f < r.length; f++) {
        const want = r[f] > thr ? 1 : 0.12;
        for (let i = f * FR; i < (f + 1) * FR; i++) { g += (want - g) * (want > g ? 0.02 : 0.0015); a[i] *= g; }
      }
    }
    let r = frameRms(a);
    const speechThr = Math.max(0.008, pct(r, 0.15) * 3);
    if (o.trim) {
      let s = 0, e = r.length;
      while (s < e && r[s] < speechThr) s++;
      while (e > s && r[e - 1] < speechThr) e--;
      a = a.slice(Math.max(0, (s - 10) * FR), Math.min(a.length, (e + 15) * FR));
      r = frameRms(a);
    }
    if (o.maxPause > 0) {
      const keep = Math.round((o.maxPause * SR) / FR);
      const parts = [];
      let f = 0, start = 0;
      while (f < r.length) {
        if (r[f] < speechThr) {
          let e = f;
          while (e < r.length && r[e] < speechThr) e++;
          if (e - f > keep && f > 0 && e < r.length) {
            const cutA = (f + Math.floor(keep / 2)) * FR, cutB = (e - Math.ceil(keep / 2)) * FR;
            parts.push(a.subarray(start, cutA));
            start = cutB;
          }
          f = e;
        } else f++;
      }
      parts.push(a.subarray(start));
      const n = parts.reduce((x, p) => x + p.length, 0);
      const out = new Float32Array(n);
      let at = 0;
      const fade = Math.round(0.01 * SR);
      for (const p of parts) {
        out.set(p, at);
        if (at) for (let i = 0; i < fade && i < p.length; i++) out[at + i] *= i / fade; // tiny fade at each cut
        at += p.length;
      }
      a = out;
    }
    if (o.speed !== 1) a = await resample(a, o.speed);
    if (o.loud) {
      const rr = frameRms(a);
      const speech = Array.from(rr).filter((x) => x > speechThr);
      const rms = speech.length ? Math.sqrt(speech.reduce((x, v) => x + v * v, 0) / speech.length) : 0.05;
      const gain = Math.min(12, 0.12 / Math.max(1e-4, rms)); // about -18 dBFS speech
      for (let i = 0; i < a.length; i++) {
        let v = a[i] * gain;
        const m = Math.abs(v);
        if (m > 0.85) v = Math.sign(v) * (0.85 + 0.13 * Math.tanh((m - 0.85) / 0.13)); // soft limiter
        a[i] = v;
      }
    }
    return a;
  }
  $('clean').addEventListener('click', async () => {
    if (!source) return;
    $('clean').disabled = true;
    msg($('cleanMsg'), 'Cleaning…');
    try {
      const t0 = source.length / SR;
      cleaned = await cleanAudio(source.slice(), {
        noise: $('cNoise').checked, loud: $('cLoud').checked, trim: $('cTrim').checked,
        maxPause: +$('cPause').value, speed: +$('cSpeed').value,
      });
      const blob = wavBlob(cleaned);
      setAudio($('cleanPreview'), blob);
      $('cleanDl').disabled = $('cleanToClone').disabled = false;
      msg($('cleanMsg'), `Done: ${fmt(t0)} → ${fmt(cleaned.length / SR)}.${+$('cSpeed').value !== 1 ? ' (Speed change also shifts the pitch a little.)' : ''}`, 'good');
    } catch (e) {
      msg($('cleanMsg'), 'Clean failed: ' + e.message, 'err');
    } finally {
      $('clean').disabled = false;
    }
  });
  $('cleanDl').addEventListener('click', () => cleaned && download(wavBlob(cleaned), 'voice-clean.wav'));
  $('cleanToClone').addEventListener('click', () => { if (cleaned) { setCloneSample(wavBlob(cleaned)); showTab('clone'); } });

  /* ================= Hinglish → Hindi ================= */
  const hg = () => ($('hgOut').value = MS.hinglishToDevanagari($('hgIn').value));
  $('hgIn').addEventListener('input', hg);
  $('hgCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('hgOut').value); status('Copied'); } catch (e) { $('hgOut').select(); document.execCommand('copy'); }
  });
  $('hgToScript').addEventListener('click', () => { $('script').value = $('hgOut').value; store.set('script', $('script').value); updateScriptMeta(); showTab('tts'); });
  $('hgSpeak').addEventListener('click', async () => {
    const text = $('hgOut').value.trim();
    if (!text) return;
    $('hgSpeak').disabled = true;
    try { play(await speak(cfg(status), text.slice(0, 600))); status('Playing'); } catch (e) { status('Failed: ' + e.message); } finally { $('hgSpeak').disabled = false; }
  });

  /* ================= Kaggle server check ================= */
  $('srvTest').addEventListener('click', async () => {
    const url = $('url').value.trim();
    if (!url) { msg($('srvMsg'), 'Paste the link first: choose Voice = "My voice clone" above and fill in Voice server URL.', 'err'); return; }
    $('srvTest').disabled = true;
    msg($('srvMsg'), 'Asking your server for a test line…');
    try {
      const a = await speak({ ...cfg(), provider: 'custom' }, 'Namaste dosto! Ye meri apni aawaz hai.');
      play(a);
      msg($('srvMsg'), `Your server works! (${(a.length / SR).toFixed(1)} s test line playing)`, 'good');
    } catch (e) {
      msg($('srvMsg'), e.message, 'err');
    } finally {
      $('srvTest').disabled = false;
    }
  });

  window.VS = { get clips() { return clips; }, cleanAudio, splitScript, parseTarget };
})();
