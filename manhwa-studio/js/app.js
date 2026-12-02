/*
 * app.js — UI wiring: upload → detect panels → auto effects → voice sync →
 * preview → export.
 */
(function () {
  const MS = window.MS;
  const $ = (id) => document.getElementById(id);

  const state = {
    strip: null,
    an: null,
    panels: [],
    nextId: 1,
    voice: null, va: null, pa: null, voiceUrl: null, voiceName: '',
    music: null, musicUrl: null,
    env: null,
    time: 0,
    playing: false,
    exporting: null,
  };
  const proj = { strip: null, panels: state.panels, style: {} };

  /* ---------------- helpers ---------------- */
  const fmt = (s) => {
    s = Math.max(0, s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  };
  const setStatus = (t) => ($('status').textContent = t);
  const total = () => {
    const P = state.panels;
    return P.length ? P[P.length - 1].start + P[P.length - 1].dur : 0;
  };
  const isPortrait = () => $('optFormat').value === 'portrait';
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  function bindRange(id, fmtFn, onChange) {
    const el = $(id), out = $(id + 'Out');
    const upd = () => out && (out.textContent = fmtFn(+el.value));
    el.addEventListener('input', upd);
    if (onChange) el.addEventListener('change', onChange);
    upd();
  }

  function readStyle() {
    proj.style = {
      background: $('optBg').value,
      bgDim: 0.45,
      shadow: $('optShadow').checked,
      vignette: $('optVignette').checked,
      watermark: $('optWatermark').value.trim(),
    };
  }

  function markSteps() {
    const done = {
      1: !!state.strip,
      2: state.panels.length > 0,
      3: !!state.voice,
      4: false,
    };
    document.querySelectorAll('#steps li').forEach((li) => li.classList.toggle('done', done[li.dataset.step]));
  }

  function setupDrop(dropId, inputId, handler) {
    const drop = $(dropId), input = $(inputId);
    input.addEventListener('change', () => input.files.length && handler(input.files));
    ['dragenter', 'dragover'].forEach((ev) =>
      drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); })
    );
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer.files.length) handler(e.dataTransfer.files);
    });
  }

  /* ---------------- chapter ---------------- */
  async function loadChapter(files) {
    try {
      pause();
      setStatus('Loading images…');
      const { strip, an } = await MS.loadStrip(files, (i, n) => setStatus(`Loading images ${i}/${n}…`));
      MS.clearPanelCache();
      state.strip = proj.strip = strip;
      state.an = proj.an = an;
      const folders = new Set(strip.images.map((im) => im.name.includes('/') ? im.name.slice(0, im.name.lastIndexOf('/')) : ''));
      $('chapterMeta').textContent =
        `${strip.images.length} image(s)` + (folders.size > 1 ? ` from ${folders.size} folders` : '') +
        ` · ${Math.round(strip.W)} × ${Math.round(strip.H)} px strip`;
      $('redetect').disabled = false;
      await detect();
    } catch (e) {
      console.error(e);
      setStatus('Error: ' + e.message);
    }
  }

  function detectOpts() {
    return {
      tol: +$('optTol').value,
      minGap: +$('optGap').value / 100,
      minPanel: +$('optMin').value / 100,
      maxRatio: +$('optMax').value,
    };
  }

  async function detect() {
    if (!state.strip) return;
    setStatus('Finding panels…');
    await nextFrame();
    const raw = MS.detectPanels(state.strip, state.an, detectOpts());
    MS.clearPanelCache();
    state.panels.length = 0;
    state.shown = 0;
    for (const r of raw) state.panels.push(makePanel(r));
    MS.autoAssign(state.panels, isPortrait());
    applyTiming();
    renderPanels();
    seek(0);
    setStatus(`Found ${state.panels.length} panels`);
    ['playBtn', 'exportBtn', 'reauto'].forEach((id) => ($(id).disabled = state.panels.length === 0));
    $('previewEmpty').hidden = state.panels.length > 0;
    markSteps();
  }

  function makePanel(r) {
    const p = { id: state.nextId++, y0: r.y0, y1: r.y1, x0: r.x0, x1: r.x1, locked: false };
    refreshPanel(p);
    return p;
  }
  function refreshPanel(p) {
    p.feats = MS.panelFeatures(state.an, p);
  }

  /* ---------------- timing ---------------- */
  function applyTiming() {
    const P = state.panels;
    if (!P.length) return;
    const weights = P.map((p) => Math.max(0.1, +p.weight || 1));
    let durs;
    if (state.voice) {
      durs = MS.syncToVoice(weights, state.voice.duration, state.pa, {
        pausePriority: +$('optPausePri').value / 100,
      });
    } else {
      durs = MS.durationsFromWeights(weights, +$('optBase').value);
    }
    P.forEach((p, i) => (p.dur = durs[i]));
    MS.layoutTimes(P);
    rebuildEnvelope();
    timeline.setData(P, state.va, state.pa ? state.pa.pauses : []);
    updateCardTimes();
    updateTimeLabel();
    drawPreview();
  }

  function rebuildEnvelope() {
    const frames = Math.ceil((total() + 2) / MS.FRAME);
    state.env = state.music
      ? MS.duckEnvelope(state.voice ? state.pa : null, frames, +$('optMusicVol').value / 100)
      : null;
  }

  /* ---------------- panel cards ---------------- */
  const optionsHtml = (map, val) =>
    Object.entries(map).map(([k, v]) => `<option value="${k}"${k === val ? ' selected' : ''}>${v}</option>`).join('');

  const PAGE = 120;
  state.shown = PAGE;
  function renderPanels(keepShown) {
    const wrap = $('panels');
    wrap.innerHTML = '';
    if (!keepShown) state.shown = Math.max(PAGE, state.shown);
    state.activeIdx = -1;
    $('panelCount').textContent = state.panels.length ? `(${state.panels.length})` : '';
    appendCards(0, Math.min(state.panels.length, state.shown));
  }

  function appendCards(from, to) {
    const wrap = $('panels');
    const old = $('moreBtn');
    if (old) old.remove();
    state.panels.slice(from, to).forEach((p, k) => {
      const i = from + k;
      const card = document.createElement('div');
      card.className = 'pcard';
      card.dataset.id = p.id;
      card.innerHTML = `
        <div class="pthumb" title="Preview this panel">
          <span class="pbadge">#${i + 1}</span>
          <span class="ptime"></span>
        </div>
        <div class="pbody">
          <label>Camera ${p.locked ? '' : '<span class="auto-tag">auto</span>'}
            <select data-k="motion">${optionsHtml(MS.MOTIONS, p.motion)}</select></label>
          <label>Filter <select data-k="filter">${optionsHtml(MS.FILTERS, p.filter)}</select></label>
          <label>Transition in <select data-k="transition">${optionsHtml(MS.TRANSITIONS, p.transition)}</select></label>
          <label>Time weight <input type="number" data-k="weight" min="0.1" max="10" step="0.1" value="${p.weight}" /></label>
          <div class="pbtns">
            <button type="button" data-a="merge" title="Merge with next panel"${i === state.panels.length - 1 ? ' disabled' : ''}>Merge ↓</button>
            <button type="button" data-a="split" title="Split into two panels">Split</button>
            <button type="button" data-a="del" class="del" title="Remove panel">Delete</button>
          </div>
        </div>`;
      card.querySelector('.pthumb').prepend(MS.makeThumb(state.an, p));
      card.querySelector('.pthumb').addEventListener('click', () => seek(p.start + 0.05, true));
      card.querySelectorAll('select').forEach((sel) =>
        sel.addEventListener('change', () => {
          p[sel.dataset.k] = sel.value;
          p.locked = true;
          const tag = card.querySelector('.auto-tag');
          if (tag) tag.remove();
          seek(p.start + 0.05, true);
        })
      );
      card.querySelector('input[data-k="weight"]').addEventListener('change', (e) => {
        p.weight = Math.max(0.1, +e.target.value || 1);
        applyTiming();
      });
      card.querySelectorAll('button[data-a]').forEach((b) =>
        b.addEventListener('click', () => panelAction(b.dataset.a, i))
      );
      wrap.appendChild(card);
    });
    state.shown = to;
    if (to < state.panels.length) {
      const more = document.createElement('button');
      more.id = 'moreBtn';
      more.type = 'button';
      more.className = 'btn more';
      more.textContent = `Show ${Math.min(PAGE, state.panels.length - to)} more (${state.panels.length - to} left)`;
      more.addEventListener('click', () => appendCards(to, Math.min(state.panels.length, to + PAGE)));
      wrap.appendChild(more);
    }
    updateCardTimes();
  }

  function updateCardTimes() {
    const cards = $('panels').children;
    state.panels.forEach((p, i) => {
      const c = cards[i];
      if (c && c.classList.contains('pcard')) c.querySelector('.ptime').textContent = `${fmt(p.start)} · ${p.dur.toFixed(1)}s`;
    });
  }

  function panelAction(a, i) {
    const P = state.panels;
    if (a === 'del') {
      P.splice(i, 1);
    } else if (a === 'merge' && i < P.length - 1) {
      const p = P[i], q = P[i + 1];
      p.y0 = Math.min(p.y0, q.y0); p.y1 = Math.max(p.y1, q.y1);
      p.x0 = Math.min(p.x0, q.x0); p.x1 = Math.max(p.x1, q.x1);
      p.weight = Math.round((p.weight + q.weight) * 100) / 100;
      refreshPanel(p);
      P.splice(i + 1, 1);
    } else if (a === 'split') {
      const [a1, b1] = MS.splitPanel(state.strip, state.an, P[i]);
      const p1 = makePanel(a1), p2 = makePanel(b1);
      for (const k of ['motion', 'filter', 'transition']) { p1[k] = P[i][k]; p2[k] = P[i][k]; }
      p2.transition = 'fade';
      p1.weight = p2.weight = Math.max(0.5, Math.round((P[i].weight / 2) * 100) / 100);
      P.splice(i, 1, p1, p2);
    }
    MS.clearPanelCache();
    applyTiming();
    renderPanels();
    $('previewEmpty').hidden = P.length > 0;
    markSteps();
  }

  /* ---------------- voice & music ---------------- */
  function voiceMeta() {
    const V = state.voice;
    const name = V.parts.length > 1 ? `${V.parts.length} parts` : V.parts[0].name;
    $('voiceMeta').textContent = `${name} · ${fmt(V.duration)} · ${state.pa.pauses.length} pauses found`;
  }

  async function loadVoice(files) {
    try {
      pause();
      setStatus('Decoding voiceover…');
      if (state.voice) state.voice.parts.forEach((p) => URL.revokeObjectURL(p.url));
      state.voice = null;
      const V = await MS.decodeVoiceFiles(files, (i, n, name) =>
        setStatus(n > 1 ? `Decoding voiceover part ${i + 1}/${n}: ${name}…` : 'Decoding voiceover…')
      );
      V.parts.forEach((p) => (p.url = URL.createObjectURL(p.file)));
      state.voice = V;
      state.vPart = -1;
      state.va = MS.analyzeVoice(V);
      state.pa = MS.findPauses(state.va, +$('optPauseSens').value / 100);
      voiceMeta();
      $('resync').disabled = false;
      applyTiming();
      setStatus(state.panels.length ? `Synced ${state.panels.length} panels to voiceover` : 'Voiceover loaded — now upload the chapter');
      markSteps();
    } catch (e) {
      console.error(e);
      setStatus(e.message || 'Could not read that audio file');
    }
  }

  async function loadMusic(files) {
    const f = files[0];
    try {
      setStatus('Decoding music…');
      state.music = await MS.decodeMusic(f);
      if (state.musicUrl) URL.revokeObjectURL(state.musicUrl);
      state.musicUrl = URL.createObjectURL(f);
      musicEl.src = state.musicUrl;
      $('musicMeta').textContent = `${f.name} · ${fmt(state.music.duration)}`;
      rebuildEnvelope();
      setStatus('Music added');
    } catch (e) {
      console.error(e);
      setStatus('Could not read that music file');
    }
  }

  function resync() {
    if (!state.va) return;
    state.pa = MS.findPauses(state.va, +$('optPauseSens').value / 100);
    voiceMeta();
    applyTiming();
    setStatus('Re-synced to voiceover');
  }

  /* ---------------- preview ---------------- */
  const pv = $('preview');
  const pctx = pv.getContext('2d', { alpha: false });
  const voiceEl = new Audio();
  const musicEl = new Audio();
  musicEl.loop = true;

  function sizePreview() {
    if (isPortrait()) { pv.width = 540; pv.height = 960; }
    else { pv.width = 960; pv.height = 540; }
  }

  function drawPreview() {
    if (!state.panels.length) {
      pctx.fillStyle = '#000';
      pctx.fillRect(0, 0, pv.width, pv.height);
      return;
    }
    MS.renderFrame(pctx, pv.width, pv.height, Math.min(state.time, total() - 0.001), proj);
  }

  function updateTimeLabel() {
    $('timeLabel').textContent = `${fmt(state.time)} / ${fmt(total())}`;
    if (state.panels.length) {
      const i = MS.findPanelIndex(state.panels, state.time);
      const p = state.panels[i];
      $('nowPanel').textContent = `Panel ${i + 1} · ${MS.MOTIONS[p.motion]}${p.filter !== 'none' ? ' · ' + MS.FILTERS[p.filter] : ''}`;
      if (state.activeIdx !== i) {
        const cards = $('panels').children;
        if (cards[state.activeIdx]) cards[state.activeIdx].classList.remove('active');
        if (cards[i] && cards[i].classList.contains('pcard')) cards[i].classList.add('active');
        state.activeIdx = i;
      }
    }
  }

  function seek(t, scrollCard) {
    state.time = Math.max(0, Math.min(t, total()));
    if (state.playing) {
      clock.start = performance.now();
      clock.t0 = state.time;
      syncAudioEls(true);
    }
    timeline.setTime(state.time, true);
    updateTimeLabel();
    drawPreview();
    if (scrollCard) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const clock = { start: 0, t0: 0 };
  function syncAudioEls(force) {
    const V = state.voice;
    if (V) {
      const t = state.time;
      const pi = V.parts.findIndex((p) => t >= p.offset && t < p.offset + p.duration);
      if (pi < 0) {
        if (!voiceEl.paused) voiceEl.pause();
      } else {
        const want = t - V.parts[pi].offset;
        if (state.vPart !== pi) {
          state.vPart = pi;
          voiceEl.src = V.parts[pi].url;
          voiceEl.currentTime = want;
        } else if (force || Math.abs(voiceEl.currentTime - want) > 0.25) voiceEl.currentTime = want;
        if (voiceEl.paused) voiceEl.play().catch(() => {});
      }
    }
    if (state.music) {
      if (force) musicEl.currentTime = state.time % state.music.duration;
      if (musicEl.paused) musicEl.play().catch(() => {});
      const f = Math.floor(state.time / MS.FRAME);
      musicEl.volume = state.env ? Math.min(1, state.env[Math.min(state.env.length - 1, f)]) : 0.25;
    }
  }

  function play() {
    if (!state.panels.length) return;
    if (state.time >= total() - 0.05) state.time = 0;
    state.playing = true;
    clock.start = performance.now();
    clock.t0 = state.time;
    syncAudioEls(true);
    $('playIcon').setAttribute('d', 'M6 5h4v14H6zM14 5h4v14h-4z');
    const loop = () => {
      if (!state.playing) return;
      state.time = clock.t0 + (performance.now() - clock.start) / 1000;
      if (state.time >= total()) { pause(); state.time = total(); }
      syncAudioEls(false);
      const nx = state.panels[MS.findPanelIndex(state.panels, state.time) + 1];
      if (nx) MS.preparePanel(state.strip, nx).catch(() => {});
      timeline.setTime(state.time, true);
      updateTimeLabel();
      drawPreview();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  function pause() {
    state.playing = false;
    voiceEl.pause();
    musicEl.pause();
    $('playIcon').setAttribute('d', 'M8 5v14l11-7z');
  }

  MS.onPanelReady = () => {
    if (!state.playing && !state.exporting) drawPreview();
  };

  const timeline = new MS.Timeline($('tlScroll'), $('tlCanvas'), {
    onSeek: (t) => seek(t),
    onBoundaryChange: () => {
      updateCardTimes();
      drawPreview();
    },
  });
  $('tlScroll').addEventListener('scroll', () => timeline.draw());
  window.addEventListener('resize', () => timeline.resize());

  /* ---------------- export ---------------- */
  async function doExport() {
    if (state.exporting) return;
    pause();
    readStyle();
    const res = +$('optRes').value;
    const portrait = isPortrait();
    const short = res, long = Math.round((res * 16) / 9 / 2) * 2;
    const W = portrait ? short : long, H = portrait ? long : short;
    const fps = +$('optFps').value;
    const mbps = res >= 2160 ? 35 : res >= 1440 ? 14 : res >= 1080 ? 8 : 5;
    const bitrate = Math.round((mbps * 1e6 * fps) / 30);
    const dur = total();
    const fast = MS.canFastExport();

    const estBytes = ((bitrate + 160000) * dur) / 8;
    let fileHandle = null;
    if (fast && window.showSaveFilePicker && estBytes > 250e6) {
      // big videos: stream straight to disk instead of holding everything in memory
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: 'manhwa-explainer.mp4',
          types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
        });
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }

    const ctrl = new AbortController();
    state.exporting = ctrl;
    $('exportBtn').disabled = true;
    $('progressWrap').hidden = false;
    $('exportNote').textContent = '';
    MS.setPanelQuality(res);
    const onProgress = (f, text) => {
      $('progressBar').style.width = (f * 100).toFixed(1) + '%';
      $('progressText').textContent = text;
    };
    const audio = {
      voice: state.voice,
      music: state.music,
      envelope: state.music
        ? MS.duckEnvelope(state.voice ? state.pa : null, Math.ceil((dur + 2) / MS.FRAME), +$('optMusicVol').value / 100)
        : null,
    };
    const t0 = performance.now();
    try {
      let blob, ext;
      const opts = { proj, W, H, fps, bitrate, audio, total: dur, onProgress, signal: ctrl.signal, fileHandle, estBytes };
      if (fast) {
        blob = await MS.exportMp4(opts);
        ext = 'mp4';
      } else {
        $('exportNote').textContent = 'Your browser has no fast encoder, so the video records in real time (WebM). Chrome or Edge exports MP4 much faster.';
        blob = await MS.exportRealtime(opts);
        ext = 'webm';
      }
      if (blob) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `manhwa-explainer.${ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      }
      const secs = Math.round((performance.now() - t0) / 1000);
      onProgress(1, `Done in ${fmt(secs)}`);
      setStatus(`Exported ${W}×${H} ${ext.toUpperCase()} (${fmt(dur)})`);
      document.querySelector('#steps li[data-step="4"]').classList.add('done');
    } catch (e) {
      console.error(e);
      onProgress(0, e.name === 'AbortError' ? 'Cancelled' : 'Failed: ' + e.message);
      setStatus(e.name === 'AbortError' ? 'Export cancelled' : 'Export failed');
    } finally {
      MS.setPanelQuality(1080);
      state.exporting = null;
      $('exportBtn').disabled = false;
    }
  }

  /* ---------------- wiring ---------------- */
  setupDrop('chapterDrop', 'chapterInput', loadChapter);
  $('pickFolder').addEventListener('click', () => $('chapterFolderInput').click());
  $('chapterFolderInput').addEventListener('change', (e) => e.target.files.length && loadChapter(e.target.files));
  setupDrop('voiceDrop', 'voiceInput', loadVoice);
  setupDrop('musicDrop', 'musicInput', loadMusic);

  bindRange('optTol', (v) => v);
  bindRange('optGap', (v) => v.toFixed(1) + '% of width');
  bindRange('optMin', (v) => v + '% of width');
  bindRange('optMax', (v) => v.toFixed(1) + '× width');
  bindRange('optPauseSens', (v) => v + '%', resync);
  bindRange('optPausePri', (v) => v + '%', () => state.voice && applyTiming());
  bindRange('optBase', (v) => v + 's', () => !state.voice && applyTiming());
  bindRange('optMusicVol', (v) => v + '%', rebuildEnvelope);
  $('redetect').addEventListener('click', detect);
  $('resync').addEventListener('click', resync);
  $('reauto').addEventListener('click', () => {
    state.panels.forEach((p) => (p.locked = false));
    MS.autoAssign(state.panels, isPortrait());
    applyTiming();
    renderPanels();
    setStatus('Auto effects re-applied');
  });
  $('optFormat').addEventListener('change', () => {
    sizePreview();
    if (state.panels.length) {
      MS.autoAssign(state.panels, isPortrait(), true);
      renderPanels();
    }
    drawPreview();
  });
  ['optBg', 'optShadow', 'optVignette', 'optWatermark'].forEach((id) =>
    $(id).addEventListener('input', () => { readStyle(); drawPreview(); })
  );
  $('playBtn').addEventListener('click', () => (state.playing ? pause() : play()));
  $('tlZoom').addEventListener('input', (e) => timeline.setZoom(+e.target.value));
  $('exportBtn').addEventListener('click', doExport);
  const resNote = () => {
    const r = +$('optRes').value;
    $('exportNote').textContent =
      r >= 2160
        ? '4K takes about 4× longer than 1080p and makes much bigger files (~35 Mbps). Chrome or Edge recommended.'
        : r >= 1440
        ? '2K takes about 2× longer than 1080p.'
        : MS.canFastExport() ? '' : 'Tip: use Chrome or Edge for fast MP4 export.';
  };
  $('optRes').addEventListener('change', resNote);
  $('cancelBtn').addEventListener('click', () => state.exporting && state.exporting.abort());
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) {
      e.preventDefault();
      state.playing ? pause() : play();
    }
  });

  if (!MS.canFastExport()) {
    $('exportNote').textContent = 'Tip: use Chrome or Edge for fast MP4 export.';
  }
  readStyle();
  sizePreview();
  drawPreview();
  timeline.resize();

  // for debugging / automation
  window.MSApp = { state, proj, detect, applyTiming, loadChapter, loadVoice, loadMusic, seek, doExport };
})();
