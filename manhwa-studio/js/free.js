/*
 * free.js — AI script and YouTube details without an API key.
 *
 * The app makes numbered "panel sheets" (several panels per image) and a ready
 * prompt. You attach the sheets in a free AI chat (ChatGPT, Gemini, Claude.ai),
 * send the prompt, and paste the reply back; the narration lands on each panel.
 * There is also a template-based title / description / tags maker that needs
 * no AI at all.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  MS.SHEET_COLS = 3;
  MS.SHEET_ROWS = 3;
  MS.PER_SHEET = MS.SHEET_COLS * MS.SHEET_ROWS;

  /** JPEG Blobs, PER_SHEET panels each, every panel labelled with its number. */
  MS.makePanelSheets = async function (proj, onProgress) {
    const P = proj.panels;
    const cellW = 600, cellH = 720, pad = 14;
    const sheets = [];
    for (let s = 0; s < P.length; s += MS.PER_SHEET) {
      const items = P.slice(s, s + MS.PER_SHEET);
      const cv = document.createElement('canvas');
      cv.width = MS.SHEET_COLS * cellW;
      cv.height = Math.ceil(items.length / MS.SHEET_COLS) * cellH;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      for (let k = 0; k < items.length; k++) {
        const p = items[k];
        const entry = await MS.preparePanel(proj.strip, p);
        const img = entry.canvas;
        const x = (k % MS.SHEET_COLS) * cellW, y = Math.floor(k / MS.SHEET_COLS) * cellH;
        const f = Math.min((cellW - pad * 2) / img.width, (cellH - pad * 2 - 10) / img.height);
        const w = img.width * f, h = img.height * f;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, x + (cellW - w) / 2, y + pad + 10 + (cellH - pad * 2 - 10 - h) / 2, w, h);
        ctx.strokeStyle = '#999';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, cellW - 2, cellH - 2);
        // big panel number
        const label = String(s + k + 1);
        ctx.font = 'bold 44px system-ui, sans-serif';
        const lw = ctx.measureText(label).width + 26;
        ctx.fillStyle = '#ffd60a';
        ctx.fillRect(x + 6, y + 6, lw, 56);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 6, y + 6, lw, 56);
        ctx.fillStyle = '#000';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + 19, y + 35);
      }
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.85));
      sheets.push({ blob, from: s + 1, to: s + items.length });
      onProgress && onProgress(sheets.length, Math.ceil(P.length / MS.PER_SHEET));
    }
    return sheets;
  };

  /** Prompt to paste into a free AI chat together with the panel sheets. */
  MS.freeScriptPrompt = function (proj, o) {
    const n = proj.panels.length;
    const sheets = Math.ceil(n / MS.PER_SHEET);
    return `${MS.scriptSystem(o)}

${o.title ? `Series: ${o.title}\n` : ''}${o.context ? `Notes from me: ${o.context}\n` : ''}
I am attaching ${sheets} image(s) ("panel sheets"). Together they show ${n} manhwa panels in reading order. Each panel has its number in a yellow box at its top-left corner. Read the sheets in order: left to right, top to bottom.
If I send the sheets in several parts, answer each part with only the panels in it and keep the story going.

Reply with ONLY a JSON array, no other text, one item per panel:
[{"panel": 1, "narration": "...", "mood": "calm", "keep": true}, ...]
mood is one of: ${MS.MOODS.join(', ')}`;
  };

  /** Prompt for title / description / tags, from the script already on the panels. */
  MS.freeMetaPrompt = function (proj, o) {
    return `${MS.metadataSystem(o)}

${MS.metadataRequest(proj, o)}

Reply with ONLY a JSON object, no other text:
{"title": "...", "description": "...", "tags": ["..."], "hashtags": ["#..."], "niche": "...", "thumbnail_text": "...", "thumbnail_panel": 1}`;
  };

  /** Find every JSON object / array in a chat reply (handles ``` fences and extra text). */
  function extractJson(text) {
    const found = [];
    const t = text.replace(/```(?:json)?/gi, '\n');
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (ch !== '[' && ch !== '{') continue;
      // scan for the matching bracket, respecting strings
      let depth = 0, inStr = false, esc = false, j = i;
      for (; j < t.length; j++) {
        const c = t[j];
        if (inStr) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === '"') inStr = false;
          continue;
        }
        if (c === '"') inStr = true;
        else if (c === '[' || c === '{') depth++;
        else if (c === ']' || c === '}') { depth--; if (depth === 0) break; }
      }
      if (depth !== 0) continue;
      const chunk = t.slice(i, j + 1);
      try {
        found.push(JSON.parse(chunk));
        i = j;
      } catch (e) {
        try { found.push(JSON.parse(chunk.replace(/,\s*([\]}])/g, '$1'))); i = j; } catch (e2) { /* keep scanning */ }
      }
    }
    return found;
  }

  MS.extractJson = extractJson;

  /**
   * Read a pasted AI reply. Returns { items: [...script items], meta: {...} | null }.
   */
  MS.parseAiReply = function (text) {
    const items = [];
    let meta = null;
    const take = (v) => {
      if (Array.isArray(v)) { v.forEach(take); return; }
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v.panels)) { v.panels.forEach(take); }
      if ('panel' in v && ('narration' in v || 'text' in v)) items.push(v);
      if ('title' in v && ('description' in v || 'tags' in v)) meta = v;
    };
    extractJson(text).forEach(take);
    return { items, meta };
  };

  /** Put pasted script items onto the panels. Returns how many panels were filled. */
  MS.applyScriptItems = function (panels, items) {
    let n = 0;
    for (const x of items) {
      const i = parseInt(x.panel, 10) - 1;
      const p = panels[i];
      if (!p) continue;
      p.narration = String(x.narration != null ? x.narration : x.text || '').trim();
      p.mood = MS.MOODS.includes(x.mood) ? x.mood : p.mood || null;
      p.skip = x.keep === false;
      if (p.skip) p.narration = '';
      n++;
    }
    return n;
  };

  /* ---------------- no-AI template ---------------- */
  const T = {
    hinglish: {
      title: (s, hook) => (s ? `${s} Manhwa Recap in Hindi: ${hook}` : `${hook} | Manhwa Recap in Hindi`),
      lead: (s) => (s ? `${s} manhwa recap in Hindi — poori kahani aasaan Hinglish mein, ek hi video mein.` : 'Manhwa recap in Hindi — poori kahani aasaan Hinglish mein, ek hi video mein.'),
      seo: (s) => `Agar aap ${s ? s + ' manhwa explained in Hindi, ' + s + ' chapter recap' : 'manhwa explained in Hindi, webtoon story Hindi'} ya ek dhamakedaar manhwa story dhundh rahe ho, toh yeh video aapke liye hai.`,
      next: 'Agla part jaldi aa raha hai — channel subscribe karke bell 🔔 on karo taaki miss na ho.',
      intro: 'Is video mein hum dekhenge',
      chapters: 'Chapters',
      cta: 'Video achhi lagi toh LIKE karo, channel SUBSCRIBE karo aur comment mein batao aage kya hoga! 🔔',
      tags: ['manhwa recap in hindi', 'manhwa recap', 'manhwa recap hindi', 'manhwa explained in hindi', 'manhwa hindi', 'webtoon recap hindi', 'manhwa story hindi', 'anime recap hindi', 'manhwa summary hindi', 'new manhwa recap'],
      hash: ['#manhwa', '#manhwarecap', '#manhwahindi', '#hindi'],
      niche: 'Manhwa recaps in Hinglish',
    },
    hindi: {
      title: (s, hook) => (s ? `${s} Manhwa Recap in Hindi | ${hook}` : `${hook} | Manhwa Recap in Hindi`),
      lead: (s) => `${s ? s + ' ' : ''}manhwa recap in Hindi — पूरी कहानी आसान हिंदी में, एक ही वीडियो में।`,
      seo: (s) => `अगर आप ${s ? s + ' manhwa explained in Hindi या ' + s + ' chapter recap' : 'manhwa explained in Hindi या webtoon story Hindi'} ढूंढ रहे हैं, तो यह वीडियो आपके लिए है।`,
      next: 'अगला पार्ट जल्द आ रहा है — चैनल सब्सक्राइब करें और बेल 🔔 दबाएं।',
      intro: 'इस वीडियो में देखिए',
      chapters: 'चैप्टर',
      cta: 'वीडियो पसंद आए तो LIKE करें, चैनल SUBSCRIBE करें और कमेंट में बताएं आगे क्या होगा! 🔔',
      tags: ['manhwa recap in hindi', 'manhwa recap hindi', 'manhwa explained in hindi', 'manhwa hindi', 'मनह्वा', 'webtoon hindi', 'manhwa story hindi', 'new manhwa recap'],
      hash: ['#manhwa', '#manhwarecap', '#hindi'],
      niche: 'Manhwa recaps in Hindi',
    },
    english: {
      title: (s, hook) => (s ? `${s} Manhwa Recap: ${hook}` : `${hook} | Manhwa Recap`),
      lead: (s) => `${s ? s + ' ' : ''}manhwa recap — the full story explained in one video.`,
      seo: (s) => `If you are looking for ${s ? s + ' explained, a ' + s + ' chapter recap' : 'manhwa explained, a webtoon story recap'} or a great new manhwa to follow, this video is for you.`,
      next: 'The next part is coming soon — subscribe and turn on the bell 🔔 so you do not miss it.',
      intro: 'In this video',
      chapters: 'Chapters',
      cta: 'If you enjoyed it, LIKE, SUBSCRIBE and tell me in the comments what happens next! 🔔',
      tags: ['manhwa recap', 'manhwa explained', 'webtoon recap', 'manhwa summary', 'manhwa story', 'manga recap'],
      hash: ['#manhwa', '#manhwarecap', '#webtoon'],
      niche: 'Manhwa recaps in English',
    },
  };

  const firstWords = (s, n) => (s || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, n).join(' ');

  /** Title, description and tags from a template plus the script (no AI). */
  MS.templateMetadata = function (proj, o) {
    const L = T[o.language] || T.hinglish;
    const P = proj.panels;
    const lines = P.map((p) => p.narration).filter(Boolean);
    const hookSrc = lines[0] || o.title || 'Ek naya twist';
    const hook = firstWords(hookSrc.replace(/[.!?।].*$/, ''), 7);
    const title = L.title(o.title, hook).slice(0, 100);
    const marks = MS.chapterMarks(P);
    const summary = lines.slice(0, 4).join(' ').slice(0, 600);
    const chapters = marks
      .map((m, k) => `${MS.fmtTime(m.t)} ${firstWords(P[m.panel].narration, 6) || `Part ${k + 1}`}`)
      .join('\n');
    const seriesTag = o.title ? [`${o.title} manhwa recap in hindi`, o.title, `${o.title} recap`, `${o.title} manhwa`, `${o.title} hindi`, `${o.title} explained`] : [];
    const hashtags = [...(o.title ? ['#' + o.title.replace(/[^\p{L}\p{N}]+/gu, '')] : []), ...L.hash].slice(0, 5);
    const description = [
      L.lead(o.title), // the first ~150 characters show in search: main keyword first
      '',
      summary ? `${L.intro}: ${summary}${summary.length >= 600 ? '…' : ''}` : '',
      '',
      L.seo(o.title),
      '',
      marks.length > 2 ? `${L.chapters}:\n${chapters}` : '',
      '',
      L.cta,
      L.next,
      '',
      hashtags.join(' '),
    ].filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n').trim();
    // most "impactful" panel for the thumbnail
    let best = 0, bestV = -1;
    P.forEach((p, i) => {
      const v = (p.feats ? p.feats.edge * 2 + p.feats.sat + p.feats.contrast : 0) + (p.motion === 'impact' ? 0.5 : 0);
      if (v > bestV) { bestV = v; best = i; }
    });
    return MS.cleanMetadata({
      title,
      description,
      tags: [...seriesTag, ...L.tags],
      hashtags,
      niche: L.niche,
      thumbnail_text: firstWords(hook, 3).toUpperCase(),
      thumbnail_panel: best + 1,
    });
  };
})();

/*
 * Your own script (plain text). Three ways it is matched to panels:
 *  - numbered:  lines starting with "1.", "1)", "[1]", "#1", "Panel 1:" go to that panel
 *  - lines:     one line / paragraph per panel, in order (when the counts are close)
 *  - split:     any other text is split into sentences and spread across the
 *               panels in order, busier / taller panels getting a bit more
 */
(function () {
  const MS = window.MS;

  // "Panel 3: …", "#3 …", "[3] …"  or  "3. …", "3) …", "3: …", "3 - …"
  const PREFIXED_RE = /^\s*(?:panel\s*|#|\[)\s*(\d{1,4})\s*\]?\s*[.):\-–]?\s*(.*)$/i;
  const BARE_RE = /^\s*(\d{1,4})\s*(?:[.):\-–]|\s+-)\s*(.*)$/;
  const numMatch = (l) => l.match(PREFIXED_RE) || l.match(BARE_RE);

  function sentences(text) {
    const out = [];
    const re = /[^.!?।\n]+(?:[.!?।]+["'”’)]*|\n|$)/g;
    let m;
    while ((m = re.exec(text))) {
      const s = m[0].replace(/\s+/g, ' ').trim();
      if (s) out.push(s);
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    return out;
  }

  /** Returns { mode, filled } */
  MS.applyPlainScript = function (panels, text, mode = 'auto') {
    const clean = String(text || '').replace(/\r/g, '').trim();
    if (!clean || !panels.length) return { mode: 'none', filled: 0 };
    const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
    const numbered = lines.map(numMatch).filter(Boolean);

    // 1) numbered lines
    if ((mode === 'auto' && numbered.length >= Math.max(2, lines.length * 0.6)) || mode === 'numbered') {
      const by = new Map();
      let cur = null;
      for (const l of lines) {
        const m = numMatch(l);
        if (m) { cur = +m[1]; by.set(cur, (by.get(cur) ? by.get(cur) + ' ' : '') + m[2].trim()); }
        else if (cur != null) by.set(cur, by.get(cur) + ' ' + l); // continuation line
      }
      let filled = 0;
      panels.forEach((p, i) => {
        if (by.has(i + 1)) { p.narration = by.get(i + 1).trim(); filled++; }
        else p.narration = '';
      });
      return { mode: 'numbered', filled };
    }

    // 2) one paragraph / line per panel
    const paras = clean.split(/\n\s*\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const units = paras.length > 1 ? paras : lines;
    if ((mode === 'auto' && Math.abs(units.length - panels.length) <= Math.max(1, panels.length * 0.1)) || mode === 'lines') {
      panels.forEach((p, i) => (p.narration = units[i] || ''));
      if (units.length > panels.length) panels[panels.length - 1].narration += ' ' + units.slice(panels.length).join(' ');
      return { mode: 'lines', filled: Math.min(units.length, panels.length) };
    }

    // 3) spread sentences over the panels by weight
    const sents = sentences(clean);
    const weights = panels.map((p) => Math.max(0.2, +p.weight || 1));
    const wsum = weights.reduce((a, b) => a + b, 0);
    const totalChars = sents.reduce((a, s) => a + s.length + 1, 0);
    const out = panels.map(() => []);
    let k = 0, used = 0, acc = 0;
    for (let i = 0; i < panels.length; i++) {
      acc += weights[i];
      const target = (totalChars * acc) / wsum;
      const panelsLeft = panels.length - i - 1;
      // at least one sentence per panel while sentences remain; leave enough for the rest
      while (k < sents.length && (out[i].length === 0 || used + sents[k].length / 2 < target) && sents.length - k > (out[i].length ? panelsLeft : 0) - 0) {
        if (out[i].length && sents.length - k <= panelsLeft) break;
        out[i].push(sents[k]);
        used += sents[k].length + 1;
        k++;
      }
    }
    while (k < sents.length) out[panels.length - 1].push(sents[k++]);
    let filled = 0;
    panels.forEach((p, i) => { p.narration = out[i].join(' '); if (p.narration) filled++; });
    return { mode: 'split', filled };
  };
})();
