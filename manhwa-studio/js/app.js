/*
 * app.js — UI wiring: upload → detect panels → auto effects → AI script →
 * AI voiceover (or your own) → subtitles + music → preview → export → YouTube.
 */
(function () {
  const MS = window.MS;
  const $ = (id) => document.getElementById(id);

  const state = {
    strip: null,
    an: null,
    panels: [],
    nextId: 1,
    voice: null, va: null, pa: null,
    musicFile: null, musicUrl: null, autoMusic: null,
    env: null,
    time: 0,
    playing: false,
    exporting: null,
    scripted: false, // panels have an AI script
    aiDirty: false, // AI voice track needs rebuilding
    aiTask: null,
    lastVideo: null,
    uploading: null,
  };
  const proj = { strip: null, an: null, panels: state.panels, style: {} };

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
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const store = {
    get(k) { try { return localStorage.getItem('ms.' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('ms.' + k, v); } catch (e) { /* private mode */ } },
  };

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
      motion: +$('optMotion').value / 50,
      subtitles: { on: $('subOn').checked, style: $('subStyle').value, size: $('subSize').value },
    };
  }

  function refreshCaptions() {
    proj.captions = MS.buildCaptions(state.panels, {
      voiceKind: state.voice ? (state.voice.ai ? 'clips' : 'track') : null,
      portrait: isPortrait(),
    });
  }

  function markSteps() {
    const done = {
      1: !!state.strip,
      2: state.scripted,
      3: !!state.voice,
      4: !!state.styleSeen,
      5: !!state.exported,
      6: !!state.uploadedId,
    };
    document.querySelectorAll('#steps button').forEach((b) => b.classList.toggle('done', !!done[b.dataset.step]));
    const has = state.panels.length > 0;
    ['playBtn', 'exportBtn', 'reauto', 'autoMake', 'aiScript', 'freeSheets', 'freeCopy', 'freeImport', 'recVoice', 'templateMeta', 'myScriptApply', 'toHindi'].forEach((id) => ($(id).disabled = !has || !!state.aiTask));
    $('freeMetaCopy').disabled = !has || !state.scripted;
    $('aiVoice').disabled = !has || !state.scripted || !!state.aiTask;
    $('aiMeta').disabled = !has || !state.scripted || !!state.aiTask;
    $('ytUpload').disabled = !state.lastVideo || !!state.uploading;
    const voiced = has && state.panels.some((p) => p.clip && p.clipText === p.narration);
    $('earsCheck').disabled = !voiced || !!state.aiTask;
    $('earsRedo').disabled = !voiced || !!state.aiTask || !state.panels.some((p) => p.voiceIssue);
    $('reviewSheet').disabled = !has;
    // panels must not change while the AI reads or voices them
    $('panels').classList.toggle('locked', !!state.aiTask);
    $('panels').querySelectorAll('textarea').forEach((el) => (el.disabled = !!state.aiTask));
    $('redetect').disabled = !state.strip || !!state.aiTask;
    if ($('readyList')) updateReady();
  }

  const aiBusy = () => {
    if (!state.aiTask) return false;
    setStatus('Wait for the AI task to finish (or press Cancel) before changing panels.');
    return true;
  };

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
    if (aiBusy()) return;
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
      await detect();
      if ($('autoRun').checked && updateReady() && !state.scripted) oneClick(true);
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

  async function detect(fresh) {
    if (!state.strip || aiBusy()) return;
    setStatus('Finding panels…');
    await nextFrame();
    state.shown = 0;
    state.scripted = false;
    state.ownScript = false;
    if (state.voice && state.voice.ai) dropVoice();
    const restored = fresh !== true && restoreProject();
    if (!restored) {
      const raw = MS.detectPanels(state.strip, state.an, detectOpts());
      MS.clearPanelCache();
      state.panels.length = 0;
      for (const r of raw) state.panels.push(makePanel(r));
      MS.autoAssign(state.panels, isPortrait());
    }
    applyTiming();
    renderPanels();
    seek(0);
    setStatus(restored ? `Restored ${state.panels.length} panels and your script` : `Found ${state.panels.length} panels. Check them, then go to Script ▶`);
    $('previewEmpty').hidden = state.panels.length > 0;
    markSteps();
  }

  function makePanel(r) {
    const p = { id: state.nextId++, y0: r.y0, y1: r.y1, x0: r.x0, x1: r.x1, locked: false, narration: '', mood: null };
    refreshPanel(p);
    return p;
  }
  function refreshPanel(p) {
    p.feats = MS.panelFeatures(state.an, p);
  }

  /* ---------------- timing ---------------- */
  function rebuildAiVoice() {
    if (state.voice && state.voice.parts) state.voice.parts.forEach((x) => x.url && URL.revokeObjectURL(x.url));
    const V = MS.buildAiVoiceTrack(state.panels, +$('optMinDur').value, targetSeconds());
    showTargetNote(V.natural);
    V.parts.forEach((x) => (x.url = URL.createObjectURL(x.file)));
    state.voice = V;
    state.vPart = -1;
    state.va = MS.analyzeVoice(V);
    state.pa = MS.findPauses(state.va, 0.5);
    state.aiDirty = false;
    const voiced = state.panels.filter((p) => p.clip && p.clipText === p.narration).length;
    const count = (src) => state.panels.filter((p) => p.clip && p.clipText === p.narration && p.clipSource === src).length;
    const mic = count('mic'), clone = count('clone');
    const label = mic === voiced ? 'Your recorded voice' : clone === voiced ? 'Your voice clone' : mic || clone ? 'Mixed voices' : 'AI voiceover';
    $('voiceMeta').innerHTML = `<span class="voiced">${label}</span> · ${fmt(V.duration)} · ${voiced}/${state.panels.length} panels voiced · <a href="${V.parts[0].url}" download="voiceover.wav">download</a>`;
  }

  /** "23:40", "1:02:30" or "1420" → seconds (0 = no target). */
  function targetSeconds() {
    const v = ($('optTarget').value || '').trim();
    if (!v) return 0;
    const parts = v.split(/[:.]/).map((x) => +x);
    if (parts.some((x) => isNaN(x))) return 0;
    return parts.reduce((a, x) => a * 60 + x, 0);
  }

  function showTargetNote(naturalSec) {
    const t = targetSeconds();
    const el = $('optTargetMeta');
    if (!t) { el.textContent = 'Panels hold a little longer after each line so the video ends at this length. The voice itself is not slowed down.'; return; }
    if (state.voice && !state.voice.ai) { el.textContent = 'With an uploaded voiceover the video is as long as that recording, so this setting is not used.'; return; }
    if (naturalSec && naturalSec > t + 0.5) {
      el.textContent = `The voice alone needs ${fmt(naturalSec)}, which is longer than ${fmt(t)}. Shorten the script, or set a longer length.`;
    } else if (naturalSec) {
      el.textContent = `Voice ${fmt(naturalSec)} → video ${fmt(t)}: each panel holds about ${((t - naturalSec) / Math.max(1, state.panels.length)).toFixed(1)} s longer after its line.`;
    } else {
      el.textContent = `Video set to ${fmt(t)}.`;
    }
  }

  function dropVoice() {
    if (state.voice && state.voice.parts) state.voice.parts.forEach((x) => x.url && URL.revokeObjectURL(x.url));
    state.voice = state.va = state.pa = null;
    $('voiceMeta').textContent = '';
  }

  /**
   * Panels whose length was set by dragging on the timeline keep that length;
   * the other panels are scaled so the total stays the same (and in sync with
   * the voiceover).
   */
  function keepManualDurations(P, durs) {
    if (!P.some((p) => p.manualDur != null)) return durs;
    const total = durs.reduce((a, b) => a + b, 0);
    let fixed = 0, free = 0;
    P.forEach((p, i) => (p.manualDur != null ? (fixed += p.manualDur) : (free += durs[i])));
    const left = total - fixed;
    if (free <= 0 || left < P.filter((p) => p.manualDur == null).length * 0.5) return durs; // no room: ignore manual changes
    const k = left / free;
    return P.map((p, i) => (p.manualDur != null ? p.manualDur : durs[i] * k));
  }

  function applyTiming() {
    const P = state.panels;
    if (!P.length) return;
    let durs;
    if (state.voice && state.voice.ai) {
      if (state.aiDirty || P.some((p) => p.aiDur == null)) rebuildAiVoice();
      durs = P.map((p) => p.aiDur);
    } else if (state.voice) {
      // with a script, each panel gets the share of speaking time its line needs
      const scripted = P.filter((p) => p.narration).length >= P.length * 0.6;
      const avgLen = scripted ? P.reduce((a, p) => a + (p.narration || '').length, 0) / P.length : 0;
      const weights = P.map((p) => (scripted ? Math.max(avgLen * 0.15, (p.narration || '').length + 8) : Math.max(0.1, +p.weight || 1)));
      durs = MS.syncToVoice(weights, state.voice.duration, state.pa, {
        pausePriority: +$('optPausePri').value / 100,
        minDur: +$('optMinDur').value,
        targets: state.voiceTargets && state.voiceTargets.length === P.length - 1 ? state.voiceTargets : null,
      });
    } else {
      const weights = P.map((p) => Math.max(0.1, +p.weight || 1) * (p.narration ? 0.6 + p.narration.length / 90 : 1));
      durs = MS.durationsFromWeights(weights, +$('optBase').value).map((d) => Math.max(+$('optMinDur').value, d));
      const t = targetSeconds();
      if (t > 0) {
        const sum = durs.reduce((a, b) => a + b, 0);
        durs = durs.map((d) => (d * t) / sum);
      }
      showTargetNote(0);
    }
    if (!(state.voice && state.voice.ai)) durs = keepManualDurations(P, durs);
    P.forEach((p, i) => (p.dur = durs[i]));
    MS.layoutTimes(P);
    rebuildSfx();
    rebuildEnvelope();
    refreshAutoMusic();
    refreshCaptions();
    scheduleSave();
    timeline.setData(P, state.va, state.pa ? state.pa.pauses : []);
    updateCardTimes();
    updateTimeLabel();
    drawPreview();
  }

  /* ---------------- sound effects (Mirli) ---------------- */
  function mirliSettings() {
    return { mirliUrl: $('mirliUrl').value.trim() };
  }
  function rebuildSfx() {
    if (state.sfx && state.sfx.url) URL.revokeObjectURL(state.sfx.url);
    state.sfx = null;
    if ($('sfxMode').value === 'off' || !state.panels.length) return;
    const P = state.panels;
    const end = P[P.length - 1].start + P[P.length - 1].dur;
    const T = MS.buildSfxTrack(P, end, +$('optSfxVol').value / 100);
    if (T) { T.url = URL.createObjectURL(T.file); state.sfx = T; }
  }
  function sfxMetaText(made) {
    const ev = MS.sfxEvents(state.panels);
    const have = ev.filter((e) => MS.sfxBank[e.kind] && MS.sfxBank[e.kind].length).length;
    const missing = [...new Set(ev.filter((e) => !(MS.sfxBank[e.kind] && MS.sfxBank[e.kind].length)).map((e) => MS.SFX_KINDS[e.kind]))];
    return `${made ? made + ' ' : ''}${have} sound effects in the video${missing.length ? `; not made yet: ${missing.join(', ')} (press Make sound effects)` : ''}.`;
  }
  async function makeSfx(fresh, signal, onProgress) {
    const r = await MS.makeSfx(state.panels, mirliSettings(), { fresh, signal, onProgress });
    rebuildSfx();
    $('sfxMeta').textContent = (r.made ? `Mirli made ${r.made} new sound${r.made === 1 ? '' : 's'} (${r.model}). ` : '') + sfxMetaText();
    return r;
  }
  async function sfxButton(fresh) {
    if (state.aiTask) return;
    if ($('sfxMode').value === 'off') { $('sfxMode').value = 'mirli'; $('sfxMode').dispatchEvent(new Event('change')); }
    const ctrl = new AbortController();
    state.aiTask = ctrl;
    markSteps();
    pause();
    try {
      await makeSfx(fresh, ctrl.signal, (f, t) => { $('sfxMeta').textContent = t; setStatus(t); });
      setStatus('Sound effects ready. Press play to hear them.');
    } catch (e) {
      console.error(e);
      $('sfxMeta').textContent = e.name === 'AbortError' ? 'Cancelled' : 'Sound effects failed: ' + e.message;
    } finally {
      state.aiTask = null;
      markSteps();
    }
  }

  /* ---------------- Ears ---------------- */
  function earsSettings() {
    return { ...mirliSettings(), ears: $('earsMode').value, earsUrl: $('earsUrl').value.trim(), language: $('aiLang').value };
  }
  function earsNote(r) {
    if (!r.checked) return 'No voiced lines to check yet.';
    const list = r.flagged.slice(0, 12).map((n) => `#${n} ${state.panels[n - 1].voiceIssue}`).join('; ');
    const err = r.error ? ` (${$('earsMode').value === 'mirli' ? 'Mirli' : 'Ears server'} problem: ${String(r.error.message || r.error).replace(/[.\s]+$/, '')}${r.serverDown ? '; only the quick check was done' : ''})` : '';
    return r.flagged.length
      ? `Flagged ${r.flagged.length} of ${r.checked} lines: ${list}${r.flagged.length > 12 ? '…' : ''}. Press Remake flagged lines.${err}`
      : `All ${r.checked} lines sound right.${err}`;
  }
  async function runEars(signal, onProgress) {
    const r = await MS.checkVoices(state.panels, earsSettings(), onProgress, signal);
    $('earsMeta').textContent = earsNote(r);
    renderPanels(true);
    return r;
  }
  async function earsButton() {
    if (state.aiTask) return;
    const ctrl = new AbortController();
    state.aiTask = ctrl;
    markSteps();
    pause();
    try {
      await runEars(ctrl.signal, (f, t) => { $('earsMeta').textContent = t; setStatus(t); });
    } catch (e) {
      $('earsMeta').textContent = e.name === 'AbortError' ? 'Cancelled' : 'Ears failed: ' + e.message;
    } finally {
      state.aiTask = null;
      markSteps();
    }
  }
  async function earsRedo() {
    const n = MS.dropFlaggedClips(state.panels);
    if (!n) { $('earsMeta').textContent = 'No flagged lines to remake (lines you recorded yourself are never remade).'; return; }
    $('earsMeta').textContent = `Remaking ${n} line${n === 1 ? '' : 's'}…`;
    await runAi('voice', { recheck: true });
  }

  /* ---------------- review by Claude (watch skill) ---------------- */
  function downloadJson(obj, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function applyReview(file) {
    try {
      const r = MS.applyFixes(state.panels, await file.text());
      MS.clearPanelCache();
      if (r.narrationChanged || r.removed) state.aiDirty = true;
      applyTiming();
      renderPanels();
      markSteps();
      const voiceNote = r.narrationChanged && state.voice && state.voice.ai ? ' Narration changed: press Make voiceover (Voice step) to re-voice only those panels, then export again.' : r.applied ? ' Export again to get the fixed video.' : '';
      $('reviewMeta').textContent = `${r.summary ? r.summary + ' — ' : ''}Applied ${r.applied} fix${r.applied === 1 ? '' : 'es'}${r.removed ? `, removed ${r.removed} panel${r.removed === 1 ? '' : 's'}` : ''}.${voiceNote}${r.skipped.length ? ' Skipped: ' + r.skipped.slice(0, 5).join('; ') + '.' : ''}${r.notes.length ? ' Notes: ' + r.notes.slice(0, 6).join(' ') : ''}`;
      setStatus('Review fixes applied');
    } catch (e) {
      $('reviewMeta').textContent = 'Could not read that fix list: ' + e.message;
    }
  }

  /* ---------------- music ---------------- */
  const musicMode = () => $('musicMode').value;
  function currentMusic() {
    if (musicMode() === 'auto') return state.autoMusic;
    if (musicMode() === 'file') return state.musicFile;
    return null;
  }

  function rebuildEnvelope() {
    const frames = Math.ceil((total() + 2) / MS.FRAME);
    state.env = currentMusic() || musicMode() === 'auto'
      ? MS.duckEnvelope(state.voice ? state.pa : null, frames, +$('optMusicVol').value / 100)
      : null;
  }

  let musicSeq = 0;
  async function refreshAutoMusic() {
    if (musicMode() !== 'auto' || !state.panels.length) return;
    const seq = ++musicSeq;
    await new Promise((r) => setTimeout(r, 150)); // debounce
    if (seq !== musicSeq) return;
    try {
      const m = await MS.buildAutoMusic(state.panels);
      if (seq !== musicSeq) return;
      state.autoMusic = m;
      autoPlayer.stop();
      const moods = [...new Set(m.sections.map((s) => MS.MUSIC_MOODS[s.mood]))];
      $('musicMeta').textContent = `Automatic soundtrack · ${m.sections.length} section(s): ${moods.join(', ')}`;
    } catch (e) {
      console.error(e);
      $('musicMeta').textContent = 'Could not build automatic music: ' + e.message;
    }
  }

  async function loadMusic(files) {
    const f = files[0];
    try {
      setStatus('Decoding music…');
      state.musicFile = await MS.decodeMusic(f);
      if (state.musicUrl) URL.revokeObjectURL(state.musicUrl);
      state.musicUrl = URL.createObjectURL(f);
      musicEl.src = state.musicUrl;
      $('musicMeta').textContent = `${f.name} · ${fmt(state.musicFile.duration)}`;
      rebuildEnvelope();
      setStatus('Music added');
    } catch (e) {
      console.error(e);
      setStatus('Could not read that music file');
    }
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
      card.className = 'pcard' + (p.voiceIssue ? ' ear-flag' : '');
      card.dataset.id = p.id;
      card.innerHTML = `
        <div class="pthumb" title="Preview this panel">
          <span class="pbadge">#${i + 1}</span>
          <span class="ptime"></span>
        </div>
        <div class="pbody">
          <label>Narration ${p.clip && p.clipText === p.narration ? '<span class="voiced">voiced</span>' : ''}${p.voiceIssue ? ` <span class="ear-bad" title="${esc(p.heard ? 'Heard: ' + p.heard : '')}">👂 ${esc(p.voiceIssue)}</span>` : ''}
            <textarea data-k="narration"${state.aiTask ? ' disabled' : ''} placeholder="AI writes this, or type your own">${esc(p.narration || '')}</textarea></label>
          <label>Camera ${p.locked ? '' : '<span class="auto-tag">auto</span>'}
            <select data-k="motion">${optionsHtml(MS.MOTIONS, p.motion)}</select></label>
          <label>Filter <select data-k="filter">${optionsHtml(MS.FILTERS, p.filter)}</select></label>
          <label>Transition in <select data-k="transition">${optionsHtml(MS.TRANSITIONS, p.transition)}</select></label>
          <label>Sound effect <select data-k="sfx">${optionsHtml(MS.SFX_KINDS, p.sfx || 'auto')}</select></label>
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
          if (sel.dataset.k === 'sfx') { rebuildSfx(); scheduleSave(); seek(p.start + 0.05, true); if (p.sfx !== 'none' && !MS.sfxBank[p.sfx === 'auto' ? MS.autoSfxOf(p) : p.sfx]) $('sfxMeta').textContent = sfxMetaText(); return; }
          p.locked = true;
          const tag = card.querySelector('.auto-tag');
          if (tag) tag.remove();
          seek(p.start + 0.05, true);
        })
      );
      card.querySelector('textarea[data-k="narration"]').addEventListener('change', (e) => {
        p.narration = e.target.value.trim();
        if (state.voice && state.voice.ai) { state.aiDirty = true; applyTiming(); }
        else if (!state.voice) applyTiming();
        else { refreshCaptions(); drawPreview(); scheduleSave(); }
        setStatus(state.voice && state.voice.ai ? 'Narration changed — press "Make AI voiceover" to re-voice the changed panels' : 'Narration updated');
      });
      card.querySelector('input[data-k="weight"]').addEventListener('change', (e) => {
        if (aiBusy()) { e.target.value = p.weight; return; }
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
    if (aiBusy()) return;
    const P = state.panels;
    if (a === 'del') {
      P.splice(i, 1);
    } else if (a === 'merge' && i < P.length - 1) {
      const p = P[i], q = P[i + 1];
      p.y0 = Math.min(p.y0, q.y0); p.y1 = Math.max(p.y1, q.y1);
      p.x0 = Math.min(p.x0, q.x0); p.x1 = Math.max(p.x1, q.x1);
      p.weight = Math.round((p.weight + q.weight) * 100) / 100;
      if (q.narration) {
        p.narration = [p.narration, q.narration].filter(Boolean).join(' ');
        if (p.clip && q.clip) { const c = new Int16Array(p.clip.length + q.clip.length); c.set(p.clip); c.set(q.clip, p.clip.length); p.clip = c; p.clipText = p.narration; }
      }
      p.manualDur = null;
      refreshPanel(p);
      P.splice(i + 1, 1);
    } else if (a === 'split') {
      const [a1, b1] = MS.splitPanel(state.strip, state.an, P[i]);
      const p1 = makePanel(a1), p2 = makePanel(b1);
      for (const k of ['motion', 'filter', 'transition', 'mood', 'sfx']) { p1[k] = P[i][k]; p2[k] = P[i][k]; }
      Object.assign(p1, { narration: P[i].narration, clip: P[i].clip, clipText: P[i].clipText });
      p2.transition = 'fade';
      p1.weight = p2.weight = Math.max(0.5, Math.round((P[i].weight / 2) * 100) / 100);
      P.splice(i, 1, p1, p2);
    }
    MS.clearPanelCache();
    state.aiDirty = true;
    applyTiming();
    renderPanels();
    $('previewEmpty').hidden = P.length > 0;
    markSteps();
  }

  /* ---------------- your own voiceover ---------------- */
  function voiceMeta() {
    const V = state.voice;
    const name = V.parts.length > 1 ? `${V.parts.length} parts` : V.parts[0].name;
    $('voiceMeta').textContent = `${name} · ${fmt(V.duration)} · ${state.pa.pauses.length} pauses found`;
  }

  async function loadVoice(files) {
    try {
      pause();
      setStatus('Decoding voiceover…');
      dropVoice();
      state.panels.forEach((p) => (p.manualDur = null)); // drags were for the old voiceover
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

  function resync() {
    if (!state.va || (state.voice && state.voice.ai)) return;
    state.pa = MS.findPauses(state.va, +$('optPauseSens').value / 100);
    voiceMeta();
    applyTiming();
    setStatus('Re-synced to voiceover');
  }

  /* ---------------- AI ---------------- */
  function aiSettings() {
    return {
      apiKey: $('aiKey').value.trim(),
      language: $('aiLang').value,
      style: $('aiStyle').value.trim(),
      title: $('aiSeries').value.trim(),
      context: $('aiContext').value.trim(),
      channel: MS.YT.channel && MS.YT.channel.title,
      compat: { base: $('compatBase').value.trim(), key: $('compatKey').value.trim(), model: $('compatModel').value.trim() },
      highlights: $('optBest').checked,
      comedy: $('optComedy').checked,
    };
  }
  MS.BUNTY = 'Bunty';
  function ttsSettings() {
    return {
      provider: $('ttsProvider').value,
      key: $('ttsKey').value.trim(),
      voice: $('ttsVoice').value.trim(),
      language: $('aiLang').value,
      url: $('ttsUrl').value.trim(),
      body: $('ttsBody').value,
      localVoice: $('localVoice').value,
      localSpeed: $('localSpeed').value,
      energy: $('ttsEnergy').value,
      ...mirliSettings(),
    };
  }
  function ttsHelp() {
    const v = $('ttsProvider').value;
    document.body.classList.toggle('tts-custom', v === 'custom');
    document.body.classList.toggle('tts-local', v === 'local');
    document.body.classList.toggle('tts-mirli', v === 'mirli');
    if (v === 'mirli') $('mirliBox').open = true;
    document.body.classList.toggle('tts-clonable', v === 'elevenlabs' || v === 'cartesia');
    $('ttsHelp').textContent = v === 'mirli'
      ? 'Bunty speaks every line, free, on your computer (Mirli must be open). The Voice box must match the name of your Bunty clone in Mirli\'s Voice Lab; ⟳ Load my Mirli voices fills it in. Mirli address: 🎛 below.'
      : v === 'local'
      ? 'Free and works without any server or key. It runs on this computer: the first time it downloads the voice (about 80 MB, kept for next time). Hinglish written in English letters is read in Hindi. Not your own voice: for that use your voice clone server or ElevenLabs.'
      : v === 'custom'
      ? 'In a Kaggle cell (Internet on) run the 2 lines from the README (wget voice_server.py, then %run -i voice_server.py). Paste here ONLY the link it prints, ending in .trycloudflare.com/tts.'
      : v === 'openai'
      ? 'OpenAI voices: onyx, ash, ballad, coral, echo, fable, nova, sage, shimmer, verse.'
      : v === 'cartesia'
      ? 'Paste a Cartesia voice ID (from play.cartesia.ai). Model: sonic-3.6. Empty = the voice from Cartesia\'s example.'
      : 'Paste a voice ID from your ElevenLabs voice library (multilingual voices handle Hindi). Empty = default narrator voice.';
  }

  function aiProgress(f, text) {
    $('aiProgressWrap').hidden = false;
    $('aiProgressBar').style.width = (Math.max(0, Math.min(1, f)) * 100).toFixed(1) + '%';
    $('aiProgressText').textContent = text;
    setStatus(text);
  }

  async function runAi(kind, opts = {}) {
    if (state.aiTask) return;
    const P = state.panels;
    if (!P.length) return;
    const s = aiSettings();
    const compat = $('aiMode').value === 'compat';
    const one = !!opts.oneClick; // one-click: never stop half-way, skip what is not set up
    const notes = [];
    const hasScript = () => P.some((p) => p.narration);
    const scriptAi = compat ? !!s.compat.base && (!MS.compatNeedsKey(s.compat.base) || !!s.compat.key) : !!s.apiKey;
    // keep the user's own script: Auto-make only adds the voice and YouTube text
    if (kind === 'all' && state.ownScript) kind = 'voice+meta';
    if (one && kind === 'all' && !scriptAi) {
      kind = 'voice+meta';
      if (!hasScript()) notes.push('no script (no script AI set up)');
    }
    if (kind === 'script' && state.ownScript && !confirm('This replaces your own script with an AI-written one. Continue?')) return;
    if (compat && (kind === 'script' || kind === 'all' || kind === 'meta') && !s.compat.base) { aiProgress(0, 'Add the free AI endpoint URL first (Script step).'); return; }
    if (compat && !one && (kind === 'script' || kind === 'all' || kind === 'meta') && !scriptAi) { aiProgress(0, `Add your free ${MS.compatServiceName(s.compat.base)} API key first (Script step → API key).`); $('compatKey').focus(); return; }
    if (!compat && (kind === 'script' || kind === 'all') && !s.apiKey) { aiProgress(0, 'Add your Claude API key first.'); $('aiKey').focus(); return; }
    if (!compat && (kind === 'script' || kind === 'all') && !opts.noConfirm) {
      const cost = MS.estimateScriptCost(P.length);
      if (!confirm(`Claude will read ${P.length} panels and write the script.\nEstimated Claude cost: about $${cost.toFixed(2)} (charged to your API key).\n\nContinue?`)) return;
    }
    const ctrl = new AbortController();
    state.aiTask = ctrl;
    markSteps();
    pause();
    const step = async (name, fn) => {
      try {
        await fn();
      } catch (e) {
        if (!one || (e && e.name === 'AbortError')) throw e;
        console.error(e);
        notes.push(`${name} failed: ${String((e && e.message) || e).replace(/[.\s]+$/, '')}`);
      }
    };
    try {
      if (kind === 'script' || kind === 'all') {
        await step('Script', async () => {
          try {
            await (compat ? MS.writeScriptCompat : MS.writeScript)(proj, { ...s, signal: ctrl.signal, onProgress: (d, n, t) => aiProgress(d / n, t) });
          } finally {
            // keep whatever was written, even when a later batch failed
            if (hasScript()) {
              state.scripted = true;
              state.ownScript = false;
              if (P.every((p) => p.narration || p.skip)) removeSkipped();
              if (state.voice && state.voice.ai) state.aiDirty = true;
              applyTiming();
              renderPanels(true);
              markSteps();
            }
          }
        });
      }
      if ((kind === 'voice' || kind === 'all' || kind === 'voice+meta') && hasScript()) {
        let t = ttsSettings();
        if ($('autoHindi').checked && $('aiLang').value !== 'english' && state.panels.some(needsHindi)) {
          const note = await scriptToHindi(ctrl.signal);
          if (note && /letters only/.test(note)) notes.push(note);
        }
        const voiceSet = t.provider === 'local' || t.provider === 'mirli' ? true : t.provider === 'custom' ? !!t.url && !/xxxx|github\.io|\.py(\?|$)/.test(t.url) : !!t.key;
        const free = () => ({ ...t, provider: 'local' });
        if (!voiceSet) {
          if (kind === 'voice' && !one) { aiProgress(0, 'Set up your voice first (Voice step).'); return; }
          notes.push(`voice not set up, so the free browser voice was used`);
          t = free();
        }
        const voiceIt = async () => {
          const r = await MS.voiceAllPanels(P, t, (d, n, text) => aiProgress(d / Math.max(1, n), text), ctrl.signal);
          if (r && r.failed.length) notes.push(`voice failed on ${r.failed.length} panel(s) (${r.failed.slice(0, 8).join(', ')}${r.failed.length > 8 ? '…' : ''}): ${String((r.error && r.error.message) || r.error).replace(/[.\s]+$/, '')}. Press the AI voiceover button again to retry only those`);
          if (state.voice && !state.voice.ai) dropVoice();
          state.voice = { ai: true };
          state.aiDirty = true;
          applyTiming();
          renderPanels(true);
          markSteps();
        };
        await step('Voice', async () => {
          try {
            await voiceIt();
          } catch (e) {
            // your server / key failed completely: fall back to the free voice so the video still talks
            // Bunty only: never switch to another voice. In one-click the video keeps going with subtitles.
            if (!one || t.provider === 'local' || t.provider === 'mirli' || (e && e.name === 'AbortError')) throw e;
            notes.push(`${t.provider === 'custom' ? 'your voice server' : t.provider === 'mirli' ? 'Mirli' : 'the voice service'} failed (${String((e && e.message) || e).replace(/[.\s]+$/, '')}), so the free browser voice was used`);
            t = free();
            await voiceIt();
          }
        });
        // Ears: listen to every line, remake the bad ones once, then listen to those again
        if ((one && $('optEars').checked) || opts.recheck) {
          await step('Ears', async () => {
            const onP = (f, text) => aiProgress(f, text);
            let r = opts.recheck ? null : await runEars(ctrl.signal, onP);
            if (r && r.flagged.length) {
              MS.dropFlaggedClips(P);
              const v = await MS.voiceAllPanels(P, t, (d, n, text) => aiProgress(d / Math.max(1, n), 'Remaking flagged lines: ' + text), ctrl.signal);
              state.aiDirty = true;
              applyTiming();
              if (v.failed.length) notes.push(`remaking failed on ${v.failed.length} line(s)`);
            }
            if (!r || r.flagged.length) {
              r = await runEars(ctrl.signal, onP);
              if (r.flagged.length) notes.push(`Ears still flags ${r.flagged.length} line(s): ${r.flagged.slice(0, 8).map((n) => '#' + n).join(', ')} (see Voice step → Ears)`);
            }
          });
        }
      }
      if (one && $('sfxMode').value === 'mirli' && P.length) {
        await step('Sound effects', async () => {
          await makeSfx(false, ctrl.signal, (f, text) => aiProgress(f, text));
        });
      }
      if (kind === 'all' || kind === 'meta' || kind === 'voice+meta') {
        aiProgress(0.95, 'Writing title, description and tags…');
        try {
          if (!scriptAi) throw new Error('no AI');
          await writeMeta(ctrl.signal);
        } catch (e) {
          if (kind === 'meta' || (e && e.name === 'AbortError')) throw e;
          console.warn(e);
          await fillMeta(MS.templateMetadata(proj, s)); // simple title / description from a template
        }
      }
      // with no voice the narration is shown as subtitles, so the video still tells the story
      const msg = notes.length ? 'Done, but: ' + notes.join('; ') + '.' : kind === 'all' || kind === 'voice+meta' ? 'Done! Preview it, then Export. Upload to YouTube after export.' : 'Done';
      aiProgress(1, msg);
      if (opts.thenExport) {
        state.aiTask = null;
        goStep(5);
        await doExport();
        if (notes.length) setStatus('Video exported. Note: ' + notes.join('; ') + '.');
      }
    } catch (e) {
      console.error(e);
      aiProgress(0, e && e.name === 'AbortError' ? 'Cancelled' : 'Failed: ' + ((e && e.message) || e));
    } finally {
      state.aiTask = null;
      markSteps();
    }
  }

  async function writeMeta(signal) {
    await fillMeta(await ($('aiMode').value === 'compat' ? MS.writeMetadataCompat : MS.writeMetadata)(proj, { ...aiSettings(), signal }));
  }

  async function fillMeta(meta) {
    state.meta = meta;
    scheduleSave();
    $('ytTitle').value = meta.title;
    $('ytDesc').value = meta.description;
    $('ytTags').value = meta.tags.join(', ');
    $('ytNiche').textContent = `Niche: ${meta.niche} · ${meta.hashtags.join(' ')}`;
    $('thumbText').value = meta.thumbnail_text;
    updateTitleCount();
    await drawThumb(meta.thumbnail_panel - 1, meta.thumbnail_text);
  }

  async function drawThumb(panelIndex, text) {
    if (!state.panels.length) return;
    const idx = panelIndex >= 0 ? panelIndex : state.thumbPanel || 0;
    state.thumbPanel = idx;
    const cv = await MS.makeThumbnail(proj, idx, text);
    const out = $('thumbCanvas');
    out.getContext('2d').drawImage(cv, 0, 0);
    $('thumbWrap').hidden = false;
    state.thumbReady = true;
  }

  const updateTitleCount = () => ($('ytTitleCount').textContent = `${$('ytTitle').value.length}/100`);

  /* ---------------- free mode (no API key) ---------------- */
  function setMode() {
    const m = $('aiMode').value;
    document.body.classList.toggle('mode-free', m === 'free');
    document.body.classList.toggle('mode-api', m === 'api');
    document.body.classList.toggle('mode-compat', m === 'compat');
  }


  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setStatus(okMsg);
    $('freeImportMeta').textContent = okMsg;
  }

  async function downloadSheets() {
    $('freeSheets').disabled = true;
    try {
      const sheets = await MS.makePanelSheets(proj, (d, n) => setStatus(`Making panel sheets ${d}/${n}…`));
      sheets.forEach((sh, k) => {
        setTimeout(() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(sh.blob);
          a.download = `sheet-${String(k + 1).padStart(2, '0')}-panels-${sh.from}-${sh.to}.jpg`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        }, k * 400);
      });
      $('freeSheetsMeta').textContent = `${sheets.length} sheet(s) downloaded (panels 1–${state.panels.length}). If the browser asks, allow multiple downloads.`;
      setStatus(`${sheets.length} panel sheet(s) downloaded`);
    } catch (e) {
      console.error(e);
      setStatus('Could not make sheets: ' + e.message);
    } finally {
      markSteps();
    }
  }

  async function importReply() {
    const text = $('freeReply').value;
    const { items, meta } = MS.parseAiReply(text);
    if (!items.length && !meta) {
      $('freeImportMeta').textContent = 'No JSON found in that reply. Copy the AI\'s whole answer (it should start with [ or {) and paste again.';
      return;
    }
    const msgs = [];
    if (items.length) {
      const n = MS.applyScriptItems(state.panels, items);
      state.scripted = state.panels.some((p) => p.narration);
      if (state.voice && state.voice.ai) state.aiDirty = true;
      applyTiming();
      renderPanels(true);
      // only drop panels once every panel has an answer (later parts use the original numbers)
      if (state.panels.every((p) => p.narration || p.skip)) {
        const dropped = removeSkipped();
        if (dropped) msgs.push(`Removed ${dropped} panel(s) the AI marked as not needed.`);
      }
      const filled = state.panels.filter((p) => p.narration).length;
      msgs.push(`Script imported for ${n} panel(s); ${filled}/${state.panels.length} panels now have a line.`);
      const missing = state.panels.map((p, i) => (p.narration ? 0 : i + 1)).filter(Boolean);
      if (missing.length && missing.length < state.panels.length) msgs.push(`Missing: ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '…' : ''} — send those sheets again and paste the reply.`);
    }
    if (meta) {
      await fillMeta(MS.cleanMetadata(meta));
      msgs.push('YouTube title, description and tags filled in.');
    } else if (items.length && state.panels.some((p) => p.narration) && !$('ytTitle').value.trim()) {
      // no YouTube text yet: make the thumbnail and SEO title / description / tags from the script
      await fillMeta(MS.templateMetadata(proj, aiSettings()));
      msgs.push('Thumbnail and SEO title, description and tags made (YouTube step).');
    }
    $('freeImportMeta').textContent = msgs.join(' ');
    setStatus(msgs[0]);
    $('freeReply').value = '';
    markSteps();
  }

  /** Drop the panels the AI marked as not worth showing (unless it dropped too many). */
  /* ---------------- script → Hindi (Devanagari) for the voice ---------------- */
  const latinShare = (s) => {
    const l = (String(s).match(/[A-Za-z]/g) || []).length;
    const d = (String(s).match(/[ऀ-ॿ]/g) || []).length;
    return l + d ? l / (l + d) : 0;
  };
  const needsHindi = (p) => p.narration && latinShare(p.narration) > 0.3;

  /** Turn every narration line that is in English letters into Hindi (Devanagari). Returns a short note. */
  async function scriptToHindi(signal) {
    const P = state.panels.filter(needsHindi);
    if (!P.length) return '';
    const s = aiSettings();
    const compat = $('aiMode').value === 'compat';
    const ai = compat ? !!s.compat.base : !!s.apiKey;
    let via = 'AI';
    if (ai) {
      try {
        for (let b = 0; b < P.length; b += 40) {
          const batch = P.slice(b, b + 40);
          aiProgress(b / P.length, `Converting the script to Hindi: lines ${b + 1}-${b + batch.length} of ${P.length}…`);
          const out = await (compat ? MS.toHindiCompat(s.compat, batch.map((p) => p.narration), signal) : MS.toHindiClaude(s.apiKey, batch.map((p) => p.narration), signal));
          if (out.length !== batch.length) throw new Error(`the AI returned ${out.length} lines for ${batch.length}`);
          batch.forEach((p, i) => { if (out[i] && out[i].trim()) p.narration = out[i].trim(); });
        }
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        console.warn(e);
        via = `letters only (AI failed: ${String(e.message || e).replace(/[.\s]+$/, '')})`;
      }
    } else via = 'letters only (no AI set up)';
    // whatever is still in English letters: convert the letters (fine for Hinglish)
    for (const p of state.panels) if (needsHindi(p)) p.narration = MS.hinglishToDevanagari(p.narration);
    state.aiDirty = true;
    refreshCaptions();
    renderPanels(true);
    scheduleSave();
    return `${P.length} line(s) converted to Hindi (${via})`;
  }

  async function toHindiClick() {
    if (state.aiTask) return;
    const ctrl = new AbortController();
    state.aiTask = ctrl;
    $('toHindi').disabled = true;
    try {
      const note = await scriptToHindi(ctrl.signal);
      $('toHindiMeta').textContent = note || 'The script is already in Hindi letters.';
      aiProgress(1, note || 'Already in Hindi');
      if (note && state.voice && state.voice.ai) $('toHindiMeta').textContent += '. Press the AI voiceover button to make the voice again with the new lines.';
    } catch (e) {
      $('toHindiMeta').textContent = e.name === 'AbortError' ? 'Cancelled' : 'Failed: ' + e.message;
    } finally {
      state.aiTask = null;
      $('toHindi').disabled = !state.panels.some((p) => p.narration);
      markSteps();
    }
  }

  MS.trailerSeconds = (P) => {
    const s = +$('optTrailer').value;
    return s ? MS.planTrailer(P, s).seconds : 0;
  };

  function removeSkipped() {
    const P = state.panels;
    const skip = P.filter((p) => p.skip).length;
    if (!skip) return 0;
    if (P.length - skip < Math.max(3, P.length * 0.4)) {
      P.forEach((p) => (p.skip = false));
      setStatus('The AI wanted to drop too many panels, so all panels were kept.');
      return 0;
    }
    for (let i = P.length - 1; i >= 0; i--) if (P[i].skip) P.splice(i, 1);
    MS.clearPanelCache();
    state.aiDirty = true;
    applyTiming();
    renderPanels();
    setStatus(`Kept the best parts: removed ${skip} panel(s), ${P.length} left.`);
    return skip;
  }

  /* ---------------- one-click video ---------------- */
  function readiness() {
    const items = [];
    const mode = $('aiMode').value;
    const key = !!$('aiKey').value.trim();
    const compatOk = mode === 'compat' && !!$('compatBase').value.trim() && (!MS.compatNeedsKey($('compatBase').value) || !!$('compatKey').value.trim());
    const aiOk = (mode === 'api' && key) || compatOk;
    const own = state.ownScript && state.panels.some((p) => p.narration);
    const chatgpt = mode === 'free' && state.panels.some((p) => p.narration);
    items.push({
      ok: aiOk || own || chatgpt,
      soft: true,
      text: own ? 'Script: your own script' : chatgpt ? 'Script: from ChatGPT' : compatOk ? `Script AI: free (${$('compatPreset').selectedOptions[0].textContent.split(' (')[0]})` : aiOk ? 'Script AI: Claude key added' : mode === 'compat' ? `Script: add your free ${MS.compatServiceName($('compatBase').value)} key (Script step → API key), then the script is written automatically` : 'Script: not yet. Get it from ChatGPT (Script step: download sheets, copy the prompt, paste the reply)',
      step: 2,
    });
    const t = ttsSettings();
    const badUrl = t.provider === 'custom' && /xxxx|github\.io|\.py(\?|$)/.test(t.url);
    const voiceOk = t.provider === 'local' || t.provider === 'mirli' ? true : t.provider === 'custom' ? !!t.url && !badUrl : !!t.key;
    const voiceName = { local: 'free browser voice', mirli: 'Bunty (Mirli on this computer)', custom: 'your voice clone server', elevenlabs: 'ElevenLabs', cartesia: 'Cartesia', openai: 'OpenAI' }[t.provider];
    items.push({
      ok: voiceOk,
      soft: true,
      text: voiceOk ? `Voice: ${voiceName}${t.provider !== 'custom' && t.provider !== 'local' && t.provider !== 'mirli' && t.voice ? ' (voice ' + t.voice.slice(0, 10) + '…)' : ''}` : badUrl ? 'Voice: the server URL is wrong (paste the https://….trycloudflare.com/tts link your Kaggle notebook printed). Until then the free browser voice is used' : `Voice: ${voiceName} not set up, so the free browser voice is used (Voice step)`,
      step: 3,
    });
    if ($('optEars').checked) items.push({ ok: true, text: `Ears: ${$('earsMode').selectedOptions[0].textContent.split(' (')[0]} checks every line`, step: 3 });
    if ($('sfxMode').value === 'mirli') items.push({ ok: true, text: 'Sound effects: made by Mirli (Style step)', step: 4 });
    if (t.provider !== 'custom' && t.provider !== 'local' && t.provider !== 'mirli' && voiceOk && !t.voice) items.push({ ok: false, soft: true, text: 'Tip: clone your voice (Voice step → 🧬 Clone my voice) to use it instead of a stock voice', step: 3 });
    const tl = targetSeconds();
    items.push({ ok: true, text: tl ? `Video length: ${fmt(tl)}` : 'Video length: as long as the voice (set one in Voice step → Timing)', step: 3 });
    return items;
  }

  function updateReady() {
    const items = readiness();
    $('readyList').innerHTML = items
      .map((x, i) => `<li class="${x.ok ? 'ok' : x.soft ? '' : 'no'}"><b>${x.ok ? '✓' : x.soft ? '•' : '✗'}</b><span>${esc(x.text)}${x.ok ? '' : ` <button class="link" type="button" data-go="${x.step}">open</button>`}</span></li>`)
      .join('');
    $('readyList').querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => goStep(+b.dataset.go)));
    const ready = items.every((x) => x.ok || x.soft);
    $('oneClick').disabled = !state.panels.length || !!state.aiTask || !ready;
    return ready;
  }

  function oneClick(auto) {
    if (!updateReady()) return;
    runAi('all', { noConfirm: !!auto, thenExport: $('autoExport').checked, oneClick: true });
  }

  function useMyScript() {
    const text = $('myScript').value;
    if (!text.trim()) { $('myScriptMeta').textContent = 'Paste your script or upload a .txt file first.'; return; }
    const P = state.panels;
    const r = MS.applyPlainScript(P, text, $('myScriptMode').value);
    P.forEach((p) => { p.mood = null; });
    state.scripted = P.some((p) => p.narration);
    state.ownScript = state.scripted;
    if (state.voice && state.voice.ai) state.aiDirty = true;
    applyTiming();
    renderPanels(true);
    drawPreview();
    markSteps();
    const how = { numbered: 'by line numbers', lines: 'one line / paragraph per panel', split: 'spread over the panels in order' }[r.mode] || '';
    const empty = P.length - r.filled;
    $('myScriptMeta').textContent = `Script put on ${r.filled} of ${P.length} panels (${how}).` +
      (empty ? ` ${empty} panel(s) have no line; type one in the panel list or leave them silent.` : '') +
      ' Next: Make AI voiceover or Record my voice.';
    setStatus('Your script is on the panels');
  }

  function openRecorder() {
    if (!state.panels.length) return;
    pause();
    new MS.Recorder({
      panels: state.panels,
      an: state.an,
      strip: state.strip,
      startIndex: Math.max(0, MS.findPanelIndex(state.panels, state.time)),
      onClose: (count) => {
        if (!count) return;
        if (state.voice && !state.voice.ai) dropVoice();
        state.voice = state.voice && state.voice.ai ? state.voice : { ai: true };
        state.aiDirty = true;
        applyTiming();
        renderPanels(true);
        markSteps();
        setStatus(`Recorded ${count} clip(s). Panels now follow your voice.`);
      },
    });
  }

  /* ---------------- reference video style ---------------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function setRange(id, v) {
    const el = $(id);
    el.value = v;
    el.dispatchEvent(new Event('input'));
  }

  /** Apply a style object (from Gemini or from measuring a video file). */
  function applyStyle(st, source) {
    const done = [];
    if (+st.seconds_per_panel > 0) {
      const sec = clamp(+st.seconds_per_panel, 1, 12);
      setRange('optBase', Math.round(sec * 2) / 2);
      setRange('optMinDur', clamp(Math.round(sec * 0.7 * 2) / 2, 1, 10));
      done.push(`${sec.toFixed(1)} s per panel`);
    }
    if (st.motion_strength != null && !isNaN(+st.motion_strength)) {
      setRange('optMotion', clamp(Math.round(+st.motion_strength), 0, 100));
      done.push(`camera motion ${Math.round(+st.motion_strength)}%`);
    }
    if (st.narration_style || st.hook_style) {
      $('aiStyle').value = [st.narration_style, st.hook_style ? `Opening: ${st.hook_style}` : ''].filter(Boolean).join(' ');
      $('aiStyle').dispatchEvent(new Event('change'));
      done.push('narration style');
    }
    if (st.language && MS.LANGUAGES[st.language]) {
      $('aiLang').value = st.language;
      $('aiLang').dispatchEvent(new Event('change'));
      done.push(`language ${st.language}`);
    }
    if (Array.isArray(st.transitions)) {
      const ok = st.transitions.map((t) => String(t).toLowerCase()).filter((t) => MS.TRANSITIONS[t]);
      MS.stylePrefs.transitions = ok.length ? ok : null;
      if (ok.length) done.push(`transitions: ${ok.join(', ')}`);
    }
    if (st.music_mood && MS.MUSIC_MOODS[st.music_mood]) {
      MS.stylePrefs.musicMood = st.music_mood;
      done.push(`${st.music_mood} music`);
    }
    if (st.music_volume != null && !isNaN(+st.music_volume)) {
      setRange('optMusicVol', clamp(Math.round(+st.music_volume * 0.6), 0, 100));
      done.push('music volume');
    }
    if (st.format === 'portrait' || st.format === 'landscape') {
      const want = st.format === 'portrait' ? 'portrait' : 'landscape';
      if ($('optFormat').value !== want) {
        $('optFormat').value = want;
        $('optFormat').dispatchEvent(new Event('change'));
      }
      done.push(want === 'portrait' ? '9:16 format' : '16:9 format');
    }
    readStyle();
    if (state.panels.length) {
      MS.autoAssign(state.panels, isPortrait(), true);
      if (state.voice && state.voice.ai) state.aiDirty = true;
      applyTiming();
      renderPanels(true);
    }
    $('refMeta').textContent = `Style applied from ${source}: ${done.join(' · ') || 'nothing recognised'}.` + (st.notes ? ` Notes: ${st.notes}` : '');
    setStatus('Reference style applied');
  }

  async function analyzeRef(files) {
    const f = files[0];
    try {
      $('refMeta').textContent = 'Measuring the reference video…';
      const a = await MS.analyzeReferenceVideo(f, (x) => ($('refMeta').textContent = `Measuring the reference video… ${Math.round(x * 100)}%`));
      applyStyle(MS.styleFromAnalysis(a), f.name);
    } catch (e) {
      console.error(e);
      $('refMeta').textContent = e.message;
    }
  }

  /* ---------------- preview ---------------- */
  const pv = $('preview');
  const pctx = pv.getContext('2d', { alpha: false });
  const voiceEl = new Audio();
  const musicEl = new Audio();
  musicEl.loop = true;
  const sfxEl = new Audio();
  const autoPlayer = new MS.AutoMusicPlayer();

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
      $('nowPanel').textContent = `Panel ${i + 1} · ${MS.MOTIONS[p.motion]}${p.filter !== 'none' ? ' · ' + MS.FILTERS[p.filter] : ''}${p.narration ? ' · “' + p.narration.slice(0, 80) + (p.narration.length > 80 ? '…”' : '”') : ''}`;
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
      clock.last = state.time;
      syncAudioEls(true);
    }
    timeline.setTime(state.time, true);
    updateTimeLabel();
    drawPreview();
    if (scrollCard) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const clock = { start: 0, t0: 0, last: 0 };
  function syncAudioEls(force) {
    const V = state.voice;
    if (V && V.parts) {
      const t = state.time;
      const pi = V.parts.findIndex((p) => t >= p.offset && t < p.offset + p.duration);
      if (pi < 0) {
        if (!voiceEl.paused) voiceEl.pause();
      } else {
        const want = t - V.parts[pi].offset;
        if (state.vPart !== pi || voiceEl.src !== V.parts[pi].url) {
          state.vPart = pi;
          voiceEl.src = V.parts[pi].url;
          voiceEl.currentTime = want;
        } else if (force || Math.abs(voiceEl.currentTime - want) > 0.25) voiceEl.currentTime = want;
        if (voiceEl.paused) voiceEl.play().catch(() => {});
      }
    }
    const X = state.sfx;
    if (X && state.time < X.duration) {
      if (sfxEl.src !== X.url) { sfxEl.src = X.url; force = true; }
      if (force || Math.abs(sfxEl.currentTime - state.time) > 0.25) sfxEl.currentTime = state.time;
      if (sfxEl.paused) sfxEl.play().catch(() => {});
    } else if (!sfxEl.paused) sfxEl.pause();
    const f = Math.floor(state.time / MS.FRAME);
    const vol = state.env ? Math.min(1, state.env[Math.min(state.env.length - 1, f)]) : 0.25;
    const m = currentMusic();
    if (m && m.type === 'file') {
      if (force) musicEl.currentTime = state.time % m.duration;
      if (musicEl.paused) musicEl.play().catch(() => {});
      musicEl.volume = vol;
    } else if (!musicEl.paused) musicEl.pause();
    if (m && m.type === 'auto') {
      if (force) autoPlayer.stop();
      autoPlayer.update(m, state.time, vol);
    } else autoPlayer.stop();
  }

  function play() {
    if (!state.panels.length) return;
    if (state.time >= total() - 0.05) state.time = 0;
    state.playing = true;
    clock.start = performance.now();
    clock.t0 = state.time;
    clock.last = state.time;
    syncAudioEls(true);
    $('playIcon').setAttribute('d', 'M6 5h4v14H6zM14 5h4v14h-4z');
    const loop = () => {
      if (!state.playing) return;
      state.time = clock.t0 + (performance.now() - clock.start) / 1000;
      if (state.time >= total()) { pause(); state.time = total(); }
      syncAudioEls(false);
      clock.last = state.time;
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
    sfxEl.pause();
    autoPlayer.stop();
    $('playIcon').setAttribute('d', 'M8 5v14l11-7z');
  }

  MS.onPanelReady = () => {
    if (!state.playing && !state.exporting) drawPreview();
  };

  const timeline = new MS.Timeline($('tlScroll'), $('tlCanvas'), {
    onSeek: (t) => seek(t),
    canDrag: () => !(state.voice && state.voice.ai),
    onBoundaryChange: (i) => {
      // remember the dragged lengths so later re-timing keeps them
      state.panels[i - 1].manualDur = state.panels[i - 1].dur;
      state.panels[i].manualDur = state.panels[i].dur;
      updateCardTimes();
      refreshCaptions();
      drawPreview();
    },
    onDragRefused: () => setStatus('With the AI voiceover each panel lasts as long as its line. Edit the narration or the time weight instead.'),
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
    // trailer in front: built only for the export, the project itself is unchanged
    const trailerSec = +$('optTrailer').value;
    const tr = trailerSec ? MS.withTrailer(proj, state.voice, trailerSec) : { proj, voice: state.voice, total: total(), trailer: 0 };
    const dur = tr.total;
    let xpa = state.voice ? state.pa : null;
    if (tr.trailer && tr.voice && tr.voice.data) xpa = MS.findPauses(MS.analyzeVoice(tr.voice), +$('optPauseSens').value / 100);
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
    const t0 = performance.now();
    try {
      if (musicMode() === 'auto' && !state.autoMusic) { musicSeq++; state.autoMusic = await MS.buildAutoMusic(state.panels); }
      const music = currentMusic();
      rebuildSfx();
      // with a trailer the panels start later: lay the sounds on the trailer's timeline (trailer shots get theirs too)
      const trailerSfx = !tr.trailer ? state.sfx
        : $('sfxMode').value === 'off' ? null
        : MS.buildSfxTrack(tr.proj.panels, dur, +$('optSfxVol').value / 100);
      const audio = {
        voice: tr.voice,
        sfx: trailerSfx,
        music,
        envelope: music ? MS.duckEnvelope(xpa, Math.ceil((dur + 2) / MS.FRAME), +$('optMusicVol').value / 100) : null,
      };
      let blob, ext;
      const opts = { proj: tr.proj, W, H, fps, bitrate, audio, total: dur, onProgress, signal: ctrl.signal, fileHandle, estBytes };
      if (fast) {
        blob = await MS.exportMp4(opts);
        ext = 'mp4';
      } else {
        $('exportNote').textContent = 'Your browser has no fast encoder, so the video records in real time (WebM). Chrome or Edge exports MP4 much faster.';
        blob = await MS.exportRealtime(opts);
        ext = 'webm';
      }
      if (blob) {
        state.lastVideo = blob;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `manhwa-explainer.${ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      } else {
        state.lastVideo = null;
        $('exportNote').textContent = 'Saved to disk. To upload it, use "Upload a video file from this computer" in the YouTube section.';
      }
      const secs = Math.round((performance.now() - t0) / 1000);
      onProgress(1, `Done in ${fmt(secs)}`);
      setStatus(`Exported ${W}×${H} ${ext.toUpperCase()} (${fmt(dur)}${tr.trailer ? `, with a ${fmt(tr.trailer)} trailer first` : ''})`);
      state.exported = true;
      markSteps();
      if (blob && $('ytAuto').checked) uploadVideo(blob);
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

  /* ---------------- YouTube ---------------- */
  async function connectYouTube() {
    const id = $('ytClientId').value.trim();
    if (!id) { $('ytSetup').open = true; $('ytChannel').textContent = 'Add your Google OAuth client ID first (one-time setup above).'; return; }
    try {
      $('ytChannel').textContent = 'Connecting…';
      const ch = await MS.YT.connect(id);
      $('ytChannel').textContent = `Connected: ${ch.title}`;
      $('ytConnect').textContent = 'Reconnect';
    } catch (e) {
      console.error(e);
      $('ytChannel').textContent = e.message;
    }
  }

  function ytProgress(f, text) {
    $('ytProgressWrap').hidden = false;
    $('ytProgressBar').style.width = (f * 100).toFixed(1) + '%';
    $('ytProgressText').textContent = text;
  }

  async function uploadVideo(blob) {
    if (state.uploading) return;
    if (!MS.YT.connected()) {
      await connectYouTube();
      if (!MS.YT.connected()) return;
    }
    const title = $('ytTitle').value.trim();
    if (!title) { ytProgress(0, 'Add a title first (or let AI write it).'); return; }
    const sched = $('ytSchedule').value;
    const meta = {
      title,
      description: $('ytDesc').value,
      tags: $('ytTags').value.split(',').map((t) => t.trim()).filter(Boolean),
      categoryId: $('ytCategory').value,
      privacy: $('ytPrivacy').value,
      publishAt: sched ? new Date(sched).toISOString() : null,
      madeForKids: $('ytKids').checked,
      syntheticMedia: $('ytSynthetic').checked,
      language: { hinglish: 'hi', hindi: 'hi', english: 'en' }[$('aiLang').value],
    };
    const ctrl = new AbortController();
    state.uploading = ctrl;
    markSteps();
    try {
      ytProgress(0, 'Uploading…');
      const id = await MS.YT.upload(blob, meta, (f) => ytProgress(f, `Uploading… ${(f * 100).toFixed(0)}%`), ctrl.signal);
      state.uploadedId = id;
      let note = '';
      if (state.thumbReady) {
        try {
          const jpg = await new Promise((r) => $('thumbCanvas').toBlob(r, 'image/jpeg', 0.9));
          await MS.YT.setThumbnail(id, jpg);
          note = ' Thumbnail set.';
        } catch (e) {
          note = ' Thumbnail not set (' + e.message + ' — custom thumbnails need a verified channel).';
        }
      }
      ytProgress(1, `Uploaded! youtube.com/watch?v=${id}.${note}`);
      $('ytProgressText').innerHTML = `Uploaded! <a href="https://youtu.be/${encodeURIComponent(id)}" target="_blank" rel="noopener">youtu.be/${esc(id)}</a>.${esc(note)}`;
      setStatus('Uploaded to YouTube');
    } catch (e) {
      console.error(e);
      ytProgress(0, e.name === 'AbortError' ? 'Upload cancelled' : 'Upload failed: ' + e.message);
    } finally {
      state.uploading = null;
      markSteps();
    }
  }

  /* ---------------- step-by-step layout ---------------- */
  const STEPS = 6;
  function goStep(n) {
    n = Math.max(1, Math.min(STEPS, n));
    state.step = n;
    document.querySelectorAll('.side .step').forEach((el) => el.classList.toggle('active', +el.dataset.step === n));
    document.querySelectorAll('#steps button').forEach((b) => b.classList.toggle('current', +b.dataset.step === n));
    $('stepBack').hidden = n === 1;
    $('stepNext').hidden = n === STEPS;
    $('stepNext').textContent = `Next: ${['', 'Chapter', 'Script', 'Voice', 'Style', 'Export', 'YouTube'][n + 1] || ''} ▶`;
    if (n === 4) state.styleSeen = true;
    store.set('step', String(n));
    markSteps();
    const side = document.querySelector('.side');
    if (side.getBoundingClientRect().top < 0) side.scrollIntoView({ behavior: 'smooth' });
  }

  /* ---------------- save & restore work (this browser) ---------------- */
  // Saves the panel layout, script, effects and YouTube text per chapter, so a
  // reload or closed tab does not lose them. Voice clips are not saved (too big).
  function chapterKey() {
    if (!state.strip) return null;
    let h = 2166136261;
    for (const im of state.strip.images) {
      const s = im.name + ':' + (im.file && im.file.size);
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    }
    return 'proj.' + (h >>> 0).toString(36) + '.' + state.strip.images.length;
  }

  let saveTimer = 0;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveProject, 800);
  }

  function saveProject() {
    const key = chapterKey();
    if (!key || !state.panels.length) return;
    const data = {
      v: 1,
      savedAt: Date.now(),
      scripted: state.scripted,
      ownScript: !!state.ownScript,
      panels: state.panels.map((p) => ({
        y0: p.y0, y1: p.y1, x0: p.x0, x1: p.x1,
        motion: p.motion, filter: p.filter, transition: p.transition, weight: p.weight,
        locked: !!p.locked, narration: p.narration || '', mood: p.mood || null, sfx: p.sfx || 'auto',
      })),
      yt: { title: $('ytTitle').value, desc: $('ytDesc').value, tags: $('ytTags').value },
    };
    try {
      store.set(key, JSON.stringify(data));
      // keep only the 8 most recent projects
      const idx = JSON.parse(store.get('projects') || '[]').filter((k) => k !== key);
      idx.unshift(key);
      idx.slice(8).forEach((k) => { try { localStorage.removeItem('ms.' + k); } catch (e) {} });
      store.set('projects', JSON.stringify(idx.slice(0, 8)));
    } catch (e) { /* storage full or blocked */ }
  }

  /** If this chapter was worked on before, bring back its panels and script. */
  function restoreProject() {
    const key = chapterKey();
    let data = null;
    try { data = JSON.parse(store.get(key) || 'null'); } catch (e) { data = null; }
    if (!data || !data.panels || !data.panels.length) return false;
    MS.clearPanelCache();
    state.panels.length = 0;
    for (const sp of data.panels) {
      const p = makePanel(sp);
      Object.assign(p, {
        motion: sp.motion, filter: sp.filter, transition: sp.transition, weight: sp.weight,
        locked: sp.locked, narration: sp.narration, mood: sp.mood, sfx: sp.sfx || 'auto',
      });
      state.panels.push(p);
    }
    state.scripted = !!data.scripted;
    state.ownScript = !!data.ownScript;
    if (data.yt) {
      if (data.yt.title) $('ytTitle').value = data.yt.title;
      if (data.yt.desc) $('ytDesc').value = data.yt.desc;
      if (data.yt.tags) $('ytTags').value = data.yt.tags;
      updateTitleCount();
    }
    const when = new Date(data.savedAt).toLocaleString();
    $('chapterMeta').innerHTML += ` · <b>Restored your saved work</b> (${when}). <button class="link" id="startFresh" type="button">Start fresh</button>`;
    $('startFresh').addEventListener('click', () => {
      try { localStorage.removeItem('ms.' + key); } catch (e) {}
      detect(true);
    });
    return true;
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
  bindRange('optSfxVol', (v) => v + '%', () => { rebuildSfx(); if (state.playing) syncAudioEls(true); });
  bindRange('optMinDur', (v) => v + ' s', () => { state.aiDirty = true; applyTiming(); });
  $('optTarget').addEventListener('change', () => { state.aiDirty = true; applyTiming(); store.set('optTarget', $('optTarget').value); });
  if (store.get('optTarget')) $('optTarget').value = store.get('optTarget');
  bindRange('optMotion', (v) => (v === 0 ? 'still' : v + '%'));
  $('optMotion').addEventListener('input', () => { readStyle(); drawPreview(); });
  $('refCopy').addEventListener('click', () => {
    const link = $('refLink').value.trim();
    if (!link) { $('refMeta').textContent = 'Paste the YouTube link first.'; return; }
    copyText(MS.referencePrompt(link), 'Prompt copied. Paste it in Gemini, then paste its reply here.');
    $('refMeta').textContent = 'Prompt copied. Paste it in Gemini (gemini.google.com), then paste the reply above and press Apply style.';
  });
  $('refApply').addEventListener('click', () => {
    const st = MS.parseStyleReply($('refReply').value);
    if (!st) { $('refMeta').textContent = 'No style JSON found in that reply. Copy Gemini\'s whole answer and try again.'; return; }
    applyStyle(st, 'the reference video');
  });
  setupDrop('refDrop', 'refInput', analyzeRef);
  $('musicMode').addEventListener('change', () => {
    $('musicDrop').hidden = musicMode() !== 'file';
    $('musicMeta').textContent = musicMode() === 'file' && state.musicFile ? 'Your music file' : '';
    pause();
    rebuildEnvelope();
    refreshAutoMusic();
  });
  $('redetect').addEventListener('click', () => detect(true));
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
  // steps
  document.querySelectorAll('#steps button').forEach((b) => b.addEventListener('click', () => goStep(+b.dataset.step)));
  $('stepBack').addEventListener('click', () => goStep(state.step - 1));
  $('stepNext').addEventListener('click', () => goStep(state.step + 1));
  // subtitles
  ['subOn', 'subStyle', 'subSize'].forEach((id) => $(id).addEventListener('change', () => { readStyle(); drawPreview(); }));
  // preview box doubles as the upload target before a chapter is loaded
  $('previewEmpty').addEventListener('click', () => $('chapterInput').click());
  ['dragenter', 'dragover'].forEach((ev) => $('previewWrap').addEventListener(ev, (e) => { if (!state.panels.length) e.preventDefault(); }));
  $('previewWrap').addEventListener('drop', (e) => {
    if (state.panels.length || !e.dataTransfer.files.length) return;
    e.preventDefault();
    loadChapter(e.dataTransfer.files);
  });
  ['ytTitle', 'ytDesc', 'ytTags'].forEach((id) => $(id).addEventListener('change', scheduleSave));
  window.addEventListener('beforeunload', saveProject);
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

  // AI
  $('autoMake').addEventListener('click', () => runAi('all'));
  $('aiScript').addEventListener('click', () => runAi('script'));
  $('toHindi').addEventListener('click', toHindiClick);
  $('aiVoice').addEventListener('click', () => runAi('voice'));
  $('aiMeta').addEventListener('click', () => runAi('meta'));
  $('aiCancel').addEventListener('click', () => state.aiTask && state.aiTask.abort());
  $('ttsProvider').addEventListener('change', ttsHelp);
  // ---- Mirli ----
  $('mirliCheck').addEventListener('click', async () => {
    $('mirliMeta').textContent = 'Checking…';
    try {
      const cfg = mirliSettings();
      const voices = await MS.mirliVoices(cfg);
      let sfx = '';
      try { sfx = 'sound effects: ' + (await MS.mirliSfxModel(cfg)).name; } catch (e) { sfx = e.message; }
      let asr = '';
      try {
        const m = await (await MS.mirliFetch(cfg, '/v1/models')).json();
        const a = (m.data || []).filter((x) => x.task === 'transcription');
        asr = a.length ? `speech-to-text for Ears: ${a[0].name || a[0].id}` : 'no speech-to-text model (needed only for Ears → Mirli)';
      } catch (e) { asr = ''; }
      $('mirliMeta').textContent = `Mirli is running. Voices: ${voices.length ? voices.map((v) => v.name).slice(0, 6).join(', ') : 'none ready (download a voice model)'}; ${sfx}${asr ? '; ' + asr : ''}.`;
    } catch (e) {
      $('mirliMeta').textContent = e.message;
    }
  });
  $('mirliVoices').addEventListener('click', async () => {
    $('ttsHelp').textContent = 'Asking Mirli for your voices…';
    try {
      const voices = await MS.mirliVoices(mirliSettings());
      $('mirliVoiceList').innerHTML = voices.map((v) => `<option value="${esc(v.name || v.id)}">${esc(`${v.kind === 'clone' ? 'Your clone' : v.kind || 'voice'} · ${v.model || ''}`)}</option>`).join('');
      const bunty = voices.find((v) => /bunty/i.test(v.name || v.id || ''));
      const clone = voices.find((v) => v.kind === 'clone');
      const cur = $('ttsVoice').value.trim();
      const known = voices.some((v) => (v.name || v.id) === cur);
      const pick = bunty || (!known && clone);
      if (pick && (pick.name || pick.id) !== cur) { $('ttsVoice').value = pick.name || pick.id; $('ttsVoice').dispatchEvent(new Event('change')); }
      if (!bunty) { $('ttsHelp').textContent = `No voice named Bunty in Mirli yet (found: ${voices.map((v) => v.name).slice(0, 8).join(', ') || 'none'}). Clone Bunty in Mirli's Voice Lab and name it "Bunty", then press ⟳ again.`; return; }
      $('ttsHelp').textContent = voices.length
        ? `Mirli has ${voices.length} voice${voices.length === 1 ? '' : 's'}: ${voices.map((v) => v.name + (v.kind === 'clone' ? ' (clone)' : '')).slice(0, 8).join(', ')}. Click the Voice box to pick one.`
        : 'Mirli has no voice ready. Download a speech model in Mirli, or clone your voice in its Voice Lab.';
    } catch (e) {
      $('ttsHelp').textContent = e.message;
    }
  });
  $('mirliTest').addEventListener('click', () => $('ttsTest').click());
  // ---- sound effects / ears / review ----
  $('sfxMake').addEventListener('click', () => sfxButton(false));
  $('sfxRedo').addEventListener('click', () => sfxButton(true));
  $('sfxMode').addEventListener('change', () => { rebuildSfx(); $('sfxMeta').textContent = $('sfxMode').value === 'off' ? '' : sfxMetaText(); updateReady(); });
  $('earsMode').addEventListener('change', () => document.body.classList.toggle('ears-qwen', $('earsMode').value === 'qwen'));
  $('earsCheck').addEventListener('click', earsButton);
  $('earsRedo').addEventListener('click', earsRedo);
  $('optEars').addEventListener('change', updateReady);
  $('reviewSheet').addEventListener('click', () => {
    downloadJson(MS.timingSheet(state.panels, { title: $('ytTitle').value || '', language: $('aiLang').value, format: $('optFormat').value }), 'manhwa-timing.json');
    $('reviewMeta').textContent = 'Timing sheet saved. Put it in the same folder as the exported video, then run /manhwa-review in Claude Code.';
  });
  $('reviewFixes').addEventListener('change', (e) => { if (e.target.files[0]) applyReview(e.target.files[0]); e.target.value = ''; });
  // ---- clone my voice ----
  let cloneSample = null, cloneRec = null;
  const cloneReady = () => { $('cloneGo').disabled = !(cloneSample && $('cloneOk').checked); };
  async function setCloneSample(blob) {
    try {
      const { wav, seconds } = await MS.toWavSample(blob);
      cloneSample = wav;
      $('clonePreview').src = URL.createObjectURL(wav);
      $('clonePreview').hidden = false;
      $('cloneMeta').textContent = seconds < 10
        ? `Sample is only ${seconds.toFixed(0)} s. 20–60 s gives a much better clone.`
        : `Sample ready (${seconds.toFixed(0)} s). Listen to it, tick the box, then press Clone.`;
    } catch (e) {
      cloneSample = null;
      $('cloneMeta').textContent = 'Could not read that recording: ' + e.message;
    }
    cloneReady();
  }
  $('cloneRec').addEventListener('click', async () => {
    if (cloneRec) { cloneRec.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const parts = [];
      cloneRec = new MediaRecorder(stream);
      cloneRec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      cloneRec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        $('cloneRec').classList.remove('recording');
        $('cloneRec').textContent = '● Record again';
        const blob = new Blob(parts, { type: cloneRec.mimeType });
        cloneRec = null;
        setCloneSample(blob);
      };
      cloneRec.start();
      $('cloneRec').classList.add('recording');
      $('cloneRec').textContent = '■ Stop recording';
      $('cloneMeta').textContent = 'Recording… read the text above in your normal narration voice.';
    } catch (e) {
      $('cloneMeta').textContent = e.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in the address bar.' : 'Microphone error: ' + e.message;
    }
  });
  $('cloneFile').addEventListener('change', (e) => { if (e.target.files[0]) setCloneSample(e.target.files[0]); e.target.value = ''; });
  $('cloneOk').addEventListener('change', cloneReady);
  $('cloneGo').addEventListener('click', async () => {
    const t = ttsSettings();
    $('cloneGo').disabled = true;
    $('cloneMeta').textContent = 'Cloning your voice…';
    try {
      const id = await MS.cloneVoice({ provider: t.provider, key: t.key, wav: cloneSample, name: $('cloneName').value.trim(), language: $('aiLang').value });
      $('ttsVoice').value = id;
      $('ttsVoice').dispatchEvent(new Event('change'));
      $('cloneMeta').textContent = `Done! Your voice ID (${id}) is set above. Press ▶ Make voiceover to hear your script in your voice.`;
      setStatus('Your voice is cloned');
    } catch (e) {
      console.error(e);
      $('cloneMeta').textContent = 'Clone failed: ' + e.message;
    } finally {
      cloneReady();
    }
  });
  $('localTest').addEventListener('click', async () => {
    const t = ttsSettings();
    t.onStatus = (text) => ($('ttsHelp').textContent = text);
    const hindi = /^hi/.test(t.localVoice);
    const line = hindi ? 'Namaste dosto! Aaj hum ek zabardast manhwa ki kahani dekhenge.' : 'Hello friends! Today we look at an amazing manhwa story.';
    $('localTest').disabled = true;
    $('ttsHelp').textContent = 'Preparing the voice…';
    try {
      const url = await MS.testVoice(t, line);
      new Audio(url).play().catch(() => {});
      $('ttsHelp').textContent = 'It works! Playing a test line.';
    } catch (e) {
      $('ttsHelp').textContent = 'Test failed: ' + e.message;
    } finally {
      $('localTest').disabled = false;
    }
  });
  $('ttsTest').addEventListener('click', async () => {
    const t = ttsSettings();
    const line = $('aiLang').value === 'english' ? 'Hello! This is my voice, reading a manhwa recap.' : 'Namaste dosto! Ye meri aawaz hai, aaj ki manhwa recap mein aapka swagat hai.';
    $('ttsHelp').textContent = 'Testing your voice server…';
    try {
      const url = await MS.testVoice(t, line);
      const a = new Audio(url);
      a.play().catch(() => {});
      $('ttsHelp').textContent = 'It works! Playing a test line.';
    } catch (e) {
      $('ttsHelp').textContent = 'Test failed: ' + e.message;
    }
  });
  $('aiMode').addEventListener('change', setMode);
  $('freeSheets').addEventListener('click', downloadSheets);
  $('freeCopy').addEventListener('click', () => copyText(MS.freeScriptPrompt(proj, aiSettings()), 'Prompt copied. Paste it in the AI chat with the sheets attached.'));
  $('freeImport').addEventListener('click', importReply);
  $('freeMetaCopy').addEventListener('click', () => copyText(MS.freeMetaPrompt(proj, aiSettings()), 'YouTube prompt copied. Paste it in the AI chat, then paste the reply into box 3 and press Import.'));
  $('templateMeta').addEventListener('click', () => fillMeta(MS.templateMetadata(proj, aiSettings())));
  $('recVoice').addEventListener('click', openRecorder);
  $('oneClick').addEventListener('click', () => oneClick(false));
  const KEY_PAGES = { gemini: 'https://aistudio.google.com/app/apikey', glm: 'https://open.bigmodel.cn/', zai: 'https://z.ai/' };
  function compatHelp() {
    const pr = MS.COMPAT_PRESETS[$('compatPreset').value];
    $('compatHelp').textContent = pr ? pr.help : '';
    $('compatGetKey').href = KEY_PAGES[$('compatPreset').value] || KEY_PAGES.gemini;
  }
  $('compatPreset').addEventListener('change', () => {
    const pr = MS.COMPAT_PRESETS[$('compatPreset').value];
    $('compatBase').value = pr.base;
    $('compatModel').value = pr.model;
    ['compatBase', 'compatModel'].forEach((id) => $(id).dispatchEvent(new Event('change')));
    compatHelp();
    updateReady();
  });
  // the free AI was found on another port (e.g. FreeLLMAPI's desktop app at 31415): remember it
  MS.onCompatBase = (base) => {
    const id = Object.keys(MS.COMPAT_PRESETS).find((k) => MS.COMPAT_PRESETS[k].base === base);
    if (id && [...$('compatPreset').options].some((o) => o.value === id)) { $('compatPreset').value = id; store.set('compatPreset', id); compatHelp(); }
    $('compatBase').value = base;
    $('compatBase').dispatchEvent(new Event('change'));
    setStatus('Found your AI server at ' + base);
  };
  $('compatTest').addEventListener('click', async () => {
    $('compatHelp').textContent = 'Testing…';
    try {
      const t = await MS.compatChat(aiSettings().compat, 'Reply with exactly: OK, ready for manhwa!', null);
      $('compatHelp').textContent = 'It works! The AI replied: ' + (t || '(empty)').slice(0, 80);
    } catch (e) {
      $('compatHelp').textContent = 'Test failed: ' + e.message;
    }
  });
  ['aiMode', 'aiKey', 'compatBase', 'compatKey', 'compatModel', 'ttsProvider', 'ttsKey', 'ttsVoice', 'ttsUrl', 'optTarget', 'earsMode'].forEach((id) => $(id).addEventListener('input', updateReady));
  $('myScriptApply').addEventListener('click', useMyScript);
  $('myScriptFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $('myScript').value = await f.text();
    $('myScriptMeta').textContent = `${f.name} loaded. Press "Use my script".`;
    e.target.value = '';
  });
  ttsHelp();
  // new defaults: no background music, no subtitles (applied once over older saved settings)
  if (store.get('defaults') !== '2') {
    store.set('musicMode', 'none');
    store.set('subOn', '0');
    store.set('defaults', '2');
  }
  // remember settings in this browser only
  ['compatPreset', 'compatBase', 'compatKey', 'compatModel', 'optBest', 'optComedy', 'autoExport', 'autoRun', 'autoHindi', 'subOn', 'subStyle', 'subSize', 'optMotion', 'optMinDur', 'optBase', 'optMusicVol', 'aiMode', 'aiKey', 'aiLang', 'aiStyle', 'aiSeries', 'ttsProvider', 'localVoice', 'localSpeed', 'ttsEnergy', 'ttsKey', 'ttsVoice', 'ttsUrl', 'ttsBody', 'mirliUrl', 'earsMode', 'earsUrl', 'optEars', 'sfxMode', 'optSfxVol', 'ytClientId', 'musicMode', 'optFormat', 'optRes', 'optTrailer'].forEach((id) => {
    const el = $(id);
    const isBox = el.type === 'checkbox';
    const v = store.get(id);
    if (v != null) {
      if (isBox) el.checked = v === '1'; else el.value = v;
      if (el.type === 'range') el.dispatchEvent(new Event('input'));
    }
    el.addEventListener('change', () => store.set(id, isBox ? (el.checked ? '1' : '0') : el.value));
  });
  ttsHelp();
  document.body.classList.toggle('ears-qwen', $('earsMode').value === 'qwen');
  MS.loadSfxBank().then(() => { if (state.panels.length) { rebuildSfx(); if ($('sfxMode').value !== 'off') $('sfxMeta').textContent = sfxMetaText(); } });
  // script: Gemini free (automatic) or ChatGPT free (copy-paste); voice: Bunty (the Mirli clone) only
  $('aiMode').value = store.get('scriptMode') === 'free' ? 'free' : 'compat';
  $('aiMode').addEventListener('change', () => store.set('scriptMode', $('aiMode').value));
  const FREE_KEY = { gemini: MS.isGeminiBase, glm: MS.isGlmBase, zai: MS.isGlmBase };
  const savedPreset = store.get('compatPreset');
  if (!FREE_KEY[savedPreset] || !FREE_KEY[savedPreset]($('compatBase').value)) {
    // an old FreeLLMAPI / OpenRouter setup: switch to Gemini (its key is a different one)
    if (savedPreset && !FREE_KEY[savedPreset]) $('compatKey').value = '';
    $('compatPreset').value = 'gemini';
    $('compatBase').value = MS.COMPAT_PRESETS.gemini.base;
    $('compatModel').value = MS.COMPAT_PRESETS.gemini.model;
    ['compatPreset', 'compatBase', 'compatModel', 'compatKey'].forEach((id) => store.set(id, $(id).value));
  }
  if (store.get('ttsProvider') !== 'mirli') $('ttsVoice').value = ''; // an ElevenLabs / OpenAI id means nothing to Mirli
  $('ttsProvider').value = 'mirli';
  if (!$('ttsVoice').value.trim()) $('ttsVoice').value = MS.BUNTY;
  ttsHelp();
  if (!$('compatBase').value) { const pr = MS.COMPAT_PRESETS[$('compatPreset').value]; $('compatBase').value = pr.base; $('compatModel').value = pr.model; }
  // the old FreeLLMAPI default (3001) → the desktop app's port; 3001 is still found automatically
  if ($('compatPreset').value === 'freellmapi' && /:\/\/localhost:3001\/v1\/?$/.test($('compatBase').value)) {
    $('compatBase').value = MS.COMPAT_PRESETS.freellmapi.base;
    store.set('compatBase', $('compatBase').value);
  }
  compatHelp();
  setMode();
  $('musicDrop').hidden = musicMode() !== 'file';

  // YouTube
  $('ytConnect').addEventListener('click', connectYouTube);
  $('ytUpload').addEventListener('click', () => state.lastVideo && uploadVideo(state.lastVideo));
  $('ytPickFile').addEventListener('click', () => $('ytFile').click());
  $('ytFile').addEventListener('change', (e) => e.target.files[0] && uploadVideo(e.target.files[0]));
  $('ytCancel').addEventListener('click', () => state.uploading && state.uploading.abort());
  $('ytTitle').addEventListener('input', updateTitleCount);
  $('thumbRedo').addEventListener('click', () => drawThumb(state.thumbPanel || 0, $('thumbText').value));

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
  goStep(+store.get('step') || 1);
  drawPreview();
  timeline.resize();
  updateTitleCount();
  markSteps();

  // for debugging / automation
  window.MSApp = { state, proj, rebuildSfx, runEars, applyReview, detect, applyTiming, loadChapter, loadVoice, loadMusic, seek, doExport, runAi, uploadVideo };
})();
