/*
 * sfx.js — sound effects under the panels, made by Mirli (formerly Soundbox),
 * a free app that runs sound-effect models on your own computer.
 *
 * Each panel gets a sound from its effects (an impact panel gets a hit, a
 * white-flash or slide transition a whoosh, a tense red panel a rumble…), or
 * the one picked in its panel card. Each kind of sound is made once and kept
 * in this browser, so later chapters reuse it without Mirli.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.SFX_KINDS = {
    auto: 'Auto (from the effects)',
    none: 'None',
    impact: 'Impact hit',
    whoosh: 'Whoosh',
    rumble: 'Low boom / rumble',
    riser: 'Tension riser',
    shimmer: 'Power-up shimmer',
    heartbeat: 'Heartbeat',
    system: 'Game system blip',
    crowd: 'Crowd gasp',
  };

  // Written the way Mirli's prompting guide asks: material + action + space.
  const SOUNDS = {
    impact: { prompt: 'single heavy cinematic punch impact, deep thud with a sharp crack, dry, close-mic', dur: 1.6, gain: 0.6, takes: 2, lead: 0 },
    whoosh: { prompt: 'fast air whoosh passing close by, clean swish, short tail', dur: 1.2, gain: 0.45, takes: 2, lead: 0.3 },
    rumble: { prompt: 'deep low cinematic boom with a rumbling sub bass tail', dur: 2.8, gain: 0.5, takes: 1, lead: 0 },
    riser: { prompt: 'short dark tension riser swelling up, airy noise, no melody', dur: 3, gain: 0.32, takes: 1, lead: 0 },
    shimmer: { prompt: 'bright magical sparkle shimmer, power-up chime with glittering tail', dur: 2.2, gain: 0.35, takes: 1, lead: 0 },
    heartbeat: { prompt: 'two slow heavy heartbeats, muffled and close, low thumps', dur: 2.2, gain: 0.55, takes: 1, lead: 0 },
    system: { prompt: 'digital sci-fi game interface window popping up, short clean blip', dur: 1, gain: 0.4, takes: 1, lead: 0 },
    crowd: { prompt: 'small crowd gasping in surprise, indoor hall, short', dur: 1.8, gain: 0.4, takes: 1, lead: 0 },
  };
  const NEGATIVE = 'music, melody, singing, speech, talking, words';

  /** The sound a panel gets when its card says "Auto". */
  MS.autoSfxOf = function (p) {
    if (p.motion === 'impact') return 'impact';
    if (p.filter === 'rage' || p.motion === 'shake') return 'rumble';
    if (p.filter === 'glow') return 'shimmer';
    if (p.transition === 'flash' || p.transition === 'zoom' || p.transition === 'slide') return 'whoosh';
    if (p.mood === 'action' || p.mood === 'epic') return 'whoosh';
    if (p.mood === 'tense' || p.mood === 'mystery' || p.filter === 'cold') return 'riser';
    return 'none';
  };

  /** [{at (s), kind, take}] for the whole video; auto sounds are spaced out so they never pile up. */
  MS.sfxEvents = function (panels) {
    const out = [];
    let lastAuto = -1e9;
    panels.forEach((p, i) => {
      const chosen = p.sfx && p.sfx !== 'auto';
      const kind = chosen ? p.sfx : MS.autoSfxOf(p);
      if (!SOUNDS[kind] || p.start == null) return;
      // auto: at most one every 4 s (hits every 2.5 s), and calmer sounds less often
      const gap = kind === 'impact' ? 2.5 : kind === 'riser' || kind === 'heartbeat' ? 12 : 4;
      if (!chosen && p.start - lastAuto < gap) return;
      if (!chosen) lastAuto = p.start;
      out.push({ at: Math.max(0, p.start - SOUNDS[kind].lead), kind, take: i, panel: i });
    });
    return out;
  };

  /* ---------------- kept in this browser (IndexedDB) ---------------- */
  const DB = 'ms-sfx', STORE = 'sounds';
  function db() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idb(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction(STORE, mode);
      const q = fn(tx.objectStore(STORE));
      tx.oncomplete = () => res(q && q.result);
      tx.onerror = () => rej(tx.error);
    });
  }

  /** kind → [Int16Array take, …] at MS.SAMPLE_RATE, mono. */
  MS.sfxBank = {};
  MS.loadSfxBank = async function () {
    try {
      const all = await idb('readonly', (s) => s.getAll());
      const keys = await idb('readonly', (s) => s.getAllKeys());
      keys.forEach((k, i) => { if (SOUNDS[k] && all[i] && all[i].prompt === SOUNDS[k].prompt) MS.sfxBank[k] = all[i].takes; });
    } catch (e) { /* private mode: made again next time */ }
    return MS.sfxBank;
  };
  async function keep(kind, takes) {
    try { await idb('readwrite', (s) => s.put({ prompt: SOUNDS[kind].prompt, takes }, kind)); } catch (e) { /* not kept */ }
  }

  let ctx = null;
  async function decode(ab) {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: MS.SAMPLE_RATE });
    const buf = await ctx.decodeAudioData(ab);
    const c0 = buf.getChannelData(0), c1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
    let peak = 1e-4;
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(c1 ? (c0[i] + c1[i]) / 2 : c0[i]));
    const g = Math.min(8, 0.89 / peak); // every take peaks at the same level, the gain table sets the mix
    const out = new Int16Array(buf.length);
    const fade = Math.min(buf.length, Math.round(0.04 * buf.sampleRate));
    for (let i = 0; i < buf.length; i++) {
      let v = (c1 ? (c0[i] + c1[i]) / 2 : c0[i]) * g;
      if (i > buf.length - fade) v *= (buf.length - i) / fade; // no click at the end
      out[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
    }
    return out;
  }

  /** The sound-effect model Mirli should use: ready, free, preferring the one in memory. */
  MS.mirliSfxModel = async function (cfg) {
    const models = await (await MS.mirliFetch(cfg, '/api/models')).json();
    const list = (Array.isArray(models) ? models : models.models || []).filter((m) => m.task === 'gen' && m.category === 'sfx' && !m.metered);
    const ready = list.filter((m) => m.status === 'loaded' || m.status === 'installed');
    ready.sort((a, b) => (b.status === 'loaded') - (a.status === 'loaded'));
    if (!ready.length) {
      const names = list.map((m) => m.name).slice(0, 3).join(', ');
      throw new Error(`Mirli has no sound-effects model downloaded. Open Mirli → Models and download one${names ? ' (' + names + ')' : ''}.`);
    }
    return ready[0];
  };

  /**
   * Make the sounds the panels need (and only those not kept already).
   * fresh: make new takes of every kind used.
   */
  MS.makeSfx = async function (panels, cfg, { fresh = false, onProgress, signal } = {}) {
    await MS.loadSfxBank();
    const used = [...new Set(MS.sfxEvents(panels).map((e) => e.kind))];
    const todo = used.filter((k) => fresh || !(MS.sfxBank[k] && MS.sfxBank[k].length));
    if (!todo.length) return { made: 0, used };
    const model = await MS.mirliSfxModel(cfg);
    const maxDur = model.max_duration_s || 10;
    let made = 0;
    for (const kind of todo) {
      const S = SOUNDS[kind];
      const takes = [];
      for (let t = 0; t < S.takes; t++) {
        if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        onProgress && onProgress(made / todo.length, `Mirli is making "${MS.SFX_KINDS[kind]}"${S.takes > 1 ? ` (take ${t + 1}/${S.takes})` : ''} with ${model.name}… (on a computer without a GPU this takes minutes)`);
        const res = await MS.mirliFetch(cfg, '/api/render', {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            task: 'generate',
            model: model.id,
            prompt: S.prompt,
            negative_prompt: NEGATIVE,
            duration_s: Math.min(S.dur, maxDur),
            tags: ['manhwa-studio', kind],
            keep: true,
          }),
        });
        takes.push(await decode(await res.arrayBuffer()));
      }
      MS.sfxBank[kind] = takes;
      await keep(kind, takes);
      made++;
    }
    onProgress && onProgress(1, `Made ${made} sound${made === 1 ? '' : 's'} with ${model.name}`);
    return { made, used, model: model.name };
  };

  /** Lay the sounds on one mono track the length of the video. null when there is nothing to play. */
  MS.buildSfxTrack = function (panels, totalSec, volume = 0.55) {
    const sr = MS.SAMPLE_RATE;
    const events = MS.sfxEvents(panels).filter((e) => MS.sfxBank[e.kind] && MS.sfxBank[e.kind].length);
    if (!events.length || volume <= 0) return null;
    const len = Math.ceil((totalSec + 0.5) * sr);
    const mix = new Float32Array(len);
    for (const e of events) {
      const takes = MS.sfxBank[e.kind];
      const clip = takes[e.take % takes.length];
      const g = SOUNDS[e.kind].gain * volume * 2;
      const at = Math.round(e.at * sr);
      const n = Math.min(clip.length, len - at);
      for (let i = 0; i < n; i++) mix[at + i] += clip[i] * g;
    }
    const data = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const v = mix[i];
      data[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : Math.round(v);
    }
    return { data, events, length: len, duration: len / sr, file: MS.makeWav(data, sr) };
  };
})();
