/*
 * ears.js — listens to every panel's voice line and flags the bad ones, so
 * only those are made again.
 *
 *   basic: on this computer, no server. Silence, clipping, a line far too
 *          short or too long for its words (cut off, or a voice model that
 *          rambled).
 *   mirli: the basic check, plus Mirli's speech-to-text on each line, compared
 *          word by word with the script (Hindi letters are compared with
 *          Hinglish in English letters).
 *   qwen:  the basic check, plus Qwen2-Audio (tools/ears_server.py on Kaggle),
 *          which hears the line and says whether it matches the script.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  /* ---------------- basic check ---------------- */
  function basicIssue(clip, text) {
    const sr = MS.SAMPLE_RATE;
    const sec = clip.length / sr;
    const chars = (text || '').replace(/\s+/g, '').length;
    if (sec < 0.25) return 'almost no sound';
    let clipped = 0, loud = 0, run = 0, longest = 0;
    const thr = 500;
    for (let i = 0; i < clip.length; i++) {
      const a = Math.abs(clip[i]);
      if (a >= 32600) clipped++;
      if (a > thr) { loud++; run = 0; } else if (++run > longest) longest = run;
    }
    if (loud / clip.length < 0.03) return 'it is silent';
    if (clipped / clip.length > 0.004) return 'it is distorted (too loud)';
    if (longest / sr > 2.2) return `it stops for ${(longest / sr).toFixed(1)} s in the middle`;
    const cps = chars / sec; // normal narration: about 10–18 letters a second
    if (chars >= 12 && cps > 32) return 'it is too short for its words (cut off or rushed)';
    if (chars >= 6 && cps < 4.5 && sec > 4) return 'it is far too long for its words (extra sounds or rambling)';
    return null;
  }

  /* ---------------- comparing what was heard with the script ---------------- */
  const CONS = {
    क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
    त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh',
    ष: 'sh', स: 's', ह: 'h', क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f', ळ: 'l',
  };
  const VOW = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o' };
  const SIGN = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o' };
  /** Hindi letters → rough English letters ("लेकिन" → "lekin"). */
  function romanize(t) {
    const s = t.normalize('NFC').replace(/[़]/g, '');
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i], nx = s[i + 1];
      if (CONS[c]) {
        out += CONS[c];
        if (nx === '्') { i++; continue; }
        if (SIGN[nx]) { out += SIGN[nx]; i++; continue; }
        // inherent "a", dropped at the end of a word as spoken Hindi does
        if (nx && /[ऀ-ॿ]/.test(nx) && !/[ंँः]/.test(nx)) out += 'a';
        else if (/[ंँ]/.test(nx || '')) out += 'a';
      } else if (VOW[c]) out += VOW[c];
      else if (SIGN[c]) out += SIGN[c];
      else if (c === 'ं' || c === 'ँ') out += 'n';
      else if (c === 'ः') out += 'h';
      else if (c === '।') out += '.';
      else out += c;
    }
    return out;
  }
  /** A spelling-proof skeleton of a word: Hinglish is written many ways. */
  function skel(w) {
    return w.toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .replace(/w/g, 'v').replace(/ph/g, 'f').replace(/z/g, 'j').replace(/q/g, 'k').replace(/c(?!h)/g, 'k')
      .replace(/([a-z])h/g, '$1').replace(/[aeiouy]+/g, (m, o) => (o === 0 ? 'a' : ''))
      .replace(/(.)\1+/g, '$1');
  }
  function words(t) {
    return romanize(String(t || '')).toLowerCase().split(/[^a-z0-9']+/).map(skel).filter(Boolean);
  }
  function close(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    // one edit apart (only for words of 3+ letters)
    if (Math.min(a.length, b.length) < 3) return false;
    let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++d > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  }
  /** Share of the script's words that were heard, 0–1, and how many were heard. */
  MS.earsScore = function (expected, heard) {
    const E = words(expected), H = words(heard);
    if (!E.length) return { score: 1, heard: H.length, expected: 0 };
    const pool = H.slice();
    let hit = 0;
    for (const w of E) {
      const k = pool.findIndex((h) => close(w, h));
      if (k >= 0) { hit++; pool.splice(k, 1); }
    }
    return { score: hit / E.length, heard: H.length, expected: E.length };
  };
  function judgeText(expected, heard) {
    const r = MS.earsScore(expected, heard);
    if (!r.heard) return 'nothing could be heard';
    if (r.expected >= 4 && r.heard < r.expected * 0.5) return `only ${r.heard} of ${r.expected} words were heard (cut off?)`;
    if (r.expected >= 4 && r.heard > r.expected * 1.8 + 3) return 'it says much more than the script';
    if (r.expected >= 3 && r.score < 0.45) return `it does not say the script (${Math.round(r.score * 100)}% of the words match)`;
    return null;
  }

  /* ---------------- servers ---------------- */
  function wav16k(clip) {
    // 48 kHz → 16 kHz (every 3rd sample after a small average): a third of the upload, all speech models want 16 kHz
    const n = Math.floor(clip.length / 3);
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) out[i] = (clip[i * 3] + clip[i * 3 + 1] + clip[i * 3 + 2]) / 3;
    return MS.makeWav(out, 16000);
  }

  async function hearMirli(cfg, clip, language, signal) {
    const fd = new FormData();
    fd.append('file', wav16k(clip), 'line.wav');
    fd.append('language', language === 'english' ? 'en' : 'hi');
    fd.append('response_format', 'json');
    const res = await MS.mirliFetch(cfg, '/v1/audio/transcriptions', { method: 'POST', body: fd, signal });
    const j = await res.json();
    return { heard: j.text || '' };
  }

  async function hearQwen(cfg, clip, text, language, signal) {
    let url = (cfg.earsUrl || '').trim();
    if (!url || /xxxx/.test(url)) throw Object.assign(new Error('Paste the Ears server link your Kaggle notebook printed (…trycloudflare.com/listen).'), { fatal: true });
    if (!/\/listen\/?$/.test(url)) url = url.replace(/\/+$/, '') + '/listen';
    const buf = new Uint8Array(await wav16k(clip).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio: btoa(bin), text, language: language === 'english' ? 'en' : 'hi' }),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw Object.assign(new Error(`Could not reach the Ears server at ${url}. Is the Kaggle cell still running, and is the link current?`), { fatal: true });
    }
    if (!res.ok) throw new Error(`Ears server error ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return res.json(); // { heard, ok, problem }
  }

  /**
   * Check every voiced panel. Sets p.voiceIssue (text) or null.
   * cfg: { ears: 'basic'|'mirli'|'qwen', earsUrl, mirliUrl, language }
   * Returns { checked, flagged: [panel numbers], error }.
   */
  MS.checkVoices = async function (panels, cfg, onProgress, signal) {
    const todo = panels.map((p, i) => i).filter((i) => panels[i].clip && panels[i].clipText === panels[i].narration && panels[i].narration);
    let done = 0, error = null, serverDown = false;
    for (const i of todo) {
      if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const p = panels[i];
      onProgress && onProgress(done / Math.max(1, todo.length), `Ears: listening to panel ${i + 1} (${done + 1}/${todo.length})…`);
      let issue = basicIssue(p.clip, p.narration);
      if (!issue && cfg.ears !== 'basic' && !serverDown) {
        try {
          if (cfg.ears === 'mirli') {
            const r = await hearMirli(cfg, p.clip, cfg.language, signal);
            p.heard = r.heard;
            issue = judgeText(p.narration, r.heard);
          } else {
            const r = await hearQwen(cfg, p.clip, p.narration, cfg.language, signal);
            p.heard = r.heard || '';
            issue = r.ok === false ? (r.problem || 'Qwen2-Audio says it does not match the script') : r.ok === true ? null : judgeText(p.narration, p.heard);
          }
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          error = error || e;
          // the server is not there: keep doing the basic check for the rest
          if (e.fatal || (e.status && e.status !== 500 && e.status !== 429)) serverDown = true;
        }
      }
      p.voiceIssue = issue;
      done++;
    }
    const flagged = todo.filter((i) => panels[i].voiceIssue).map((i) => i + 1);
    onProgress && onProgress(1, flagged.length ? `Ears flagged ${flagged.length} of ${todo.length} lines` : `Ears: all ${todo.length} lines sound right`);
    return { checked: todo.length, flagged, error, serverDown };
  };

  /** Forget the clips of flagged panels so the next voiceover remakes only those. */
  MS.dropFlaggedClips = function (panels) {
    let n = 0;
    panels.forEach((p) => {
      if (p.voiceIssue && p.clipSource !== 'mic') { p.clip = null; p.clipText = null; n++; }
    });
    return n;
  };

  MS._earsTest = { romanize, words, basicIssue, judgeText };
})();
