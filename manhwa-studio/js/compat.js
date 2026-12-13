/*
 * compat.js — free AI through any OpenAI-compatible endpoint:
 *   - FreeLLMAPI (github.com/tashfeenahmed/freellmapi), self-hosted, which
 *     routes across the official free tiers of many providers (your own free
 *     keys), model "auto"
 *   - OpenRouter (free models), Google Gemini's OpenAI-compatible endpoint, …
 *   - OmniRoute (github.com/cheaper-inference/OmniRoute), self-hosted gateway
 *     over many providers, model "auto/vision"
 * Used for the script (panel images → narration, keep / drop, comedy) and the
 * YouTube title / description.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const BATCH = 8;

  MS.COMPAT_PRESETS = {
    freellmapi: { base: 'http://127.0.0.1:31415/v1', model: 'auto', help: 'FreeLLMAPI on your computer: the desktop app is at port 31415, a server started with npm or Docker at 3001 (the app finds either). Key = the unified key from its Keys page. It must allow this website: set DASHBOARD_ORIGINS (see README), then quit FreeLLMAPI fully and open it again.' },
    omniroute: { base: 'http://localhost:20128/v1', model: 'auto/vision', help: 'OmniRoute running on your computer (npm install -g omniroute, then omniroute). Key = an OmniRoute API key from its dashboard. Allow this website in its CORS setting: CORS_ALLOWED_ORIGINS (see README).' },
    freemodel: { base: 'https://freemodel.in/v1', model: 'claude-haiku-5.5', help: 'FreeModel (freemodel.in): paste your fm_… key. claude-haiku-5.5 reads panels well; gpt-6.2-astra, grok-4.7 and deepseek-v4.1-flash-1017 also read images (glm-5.3-flash does not).' },
    gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'auto', help: 'Free key (no credit card): aistudio.google.com → Get API key → Create API key, then paste it in "API key" and press Test. Model "auto" picks the newest free Flash model for your key.' },
    glm: { base: 'https://open.bigmodel.cn/api/paas/v4', model: 'auto', help: 'Zhipu GLM (bigmodel.cn): paste your API key (it looks like xxxx.yyyy) in "API key" and press Test. Model "auto" uses the free vision model glm-4.6v-flash (then glm-4.1v-thinking-flash, glm-4v-flash). A Z.ai key also works: the app tries Z.ai if bigmodel.cn rejects the key.' },
    zai: { base: 'https://api.z.ai/api/paas/v4', model: 'auto', help: 'Z.ai (international GLM): paste your API key in "API key" and press Test. Model "auto" uses the free vision model glm-4.6v-flash.' },
    openrouter: { base: 'https://openrouter.ai/api/v1', model: '', help: 'Free key from openrouter.ai. Pick a free vision model (its name ends in :free) in the Model box.' },
  };

  function textOf(j) {
    const m = j && j.choices && j.choices[0] && j.choices[0].message;
    if (!m) return '';
    let t = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((x) => (typeof x === 'string' ? x : x.text || '')).join('') : '';
    // thinking models (e.g. glm-4.1v-thinking-flash) may put their reasoning in the reply; GLM also wraps answers in box tokens
    t = t.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\|begin_of_box\|>|<\|end_of_box\|>/g, '');
    return t.trim();
  }

  /* ---------------- servers on this computer ---------------- */
  const isLocal = (base) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(base || '');
  // FreeLLMAPI: desktop app 31415, npm / Docker 3001. OmniRoute: 20128.
  const LOCAL_PORTS = [31415, 3001, 20128];
  const portOf = (base) => { try { const u = new URL(base); return +u.port || (u.protocol === 'https:' ? 443 : 80); } catch (e) { return 0; } };
  const withPort = (base, port) => { const u = new URL(base); u.hostname = '127.0.0.1'; u.port = String(port); return u.toString().replace(/\/+$/, ''); };

  /**
   * Why a server on this computer cannot be used. Returns
   *   { kind: 'cors', base }     running, but it does not allow this website
   *   { kind: 'ok', base }       works at this address (another port than the one set)
   *   { kind: 'down' }           nothing answers on the usual ports
   */
  async function diagnoseLocal(base, signal) {
    const ports = [portOf(base), ...LOCAL_PORTS.filter((p) => p !== portOf(base))];
    let cors = null;
    for (const port of ports) {
      const b = withPort(base, port);
      // readable answer (any status, even 401): running and this website is allowed
      try {
        await fetch(b + '/models', { signal });
        return { kind: 'ok', base: b };
      } catch (e) { if (e.name === 'AbortError') throw e; }
      // opaque answer: running, but CORS blocks this website
      try {
        await fetch(b + '/models', { mode: 'no-cors', signal });
        if (!cors) cors = { kind: 'cors', base: b };
      } catch (e) { if (e.name === 'AbortError') throw e; }
    }
    return cors || { kind: 'down' };
  }
  MS.diagnoseLocalAi = diagnoseLocal;

  function localHelp(d, base) {
    const site = location.origin;
    const port = d.base ? portOf(d.base) : 0;
    const name = port === 20128 ? 'OmniRoute' : 'FreeLLMAPI';
    if (d.kind === 'cors') {
      return name === 'OmniRoute'
        ? `OmniRoute is running at ${d.base}, but it does not allow this website yet. Set CORS_ALLOWED_ORIGINS=${site} (or add the site in its CORS setting), restart it, and press Test again.`
        : `FreeLLMAPI is running at ${d.base}, but it does not allow this website yet. In Command Prompt run:  setx DASHBOARD_ORIGINS ${site}  — then QUIT FreeLLMAPI completely (tray icon → Quit; closing the window is not enough), open it again, and press Test again.`;
    }
    return `Nothing answers at ${base}${[31415, 3001].filter((p) => p !== portOf(base)).map((p) => ' or on port ' + p).join('')}. Open the FreeLLMAPI app (or start its server), keep it running, and press Test again. If Chrome asks to let this site reach devices on your local network, press Allow. No server? Choose "Google Gemini (free key)" instead.`;
  }

  /* ---------------- Gemini: pick the model for this key ---------------- */
  const isGemini = (base) => /generativelanguage\.googleapis\.com/i.test(base || '');
  MS.isGeminiBase = isGemini;
  let geminiPick = null; // { key, model }

  /** Best model from Gemini's model list: the newest plain "flash" (not lite / preview / tts / image). */
  MS.pickGeminiModel = function (ids) {
    const clean = ids.map((id) => String(id).replace(/^models\//, ''));
    const ver = (id) => { const m = id.match(/^gemini-(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
    const plainFlash = clean.filter((id) => /^gemini-\d+(\.\d+)?-flash$/.test(id));
    const anyFlash = clean.filter((id) => /^gemini-[\d.]+-flash/.test(id) && !/lite|tts|image|audio|live|embedding|thinking/.test(id));
    const list = plainFlash.length ? plainFlash : anyFlash.length ? anyFlash : clean.filter((id) => /^gemini-/.test(id) && !/tts|image|embedding|audio|live/.test(id));
    list.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
    return list[0] || null;
  };

  /** The model to use with Gemini: the one set in the Model box, or (for "auto") the best one this key can use. */
  async function geminiModel(cfg, signal, fresh) {
    const want = (cfg.model || '').trim();
    if (want && want !== 'auto' && !fresh) return want;
    if (!cfg.key) throw new Error('Add your free Gemini API key first (Script step → API key). Get one at aistudio.google.com → Get API key.');
    if (geminiPick && geminiPick.key === cfg.key && !fresh) return geminiPick.model;
    let res;
    try {
      res = await fetch(cfg.base.replace(/\/+$/, '') + '/models', { signal, headers: { Authorization: `Bearer ${cfg.key}` } });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error('Could not reach Google Gemini (network).');
    }
    const body = await res.text();
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error('Google rejected this Gemini API key. Copy it again from aistudio.google.com → Get API key.');
    if (!res.ok) throw new Error(`Gemini model list failed (${res.status}): ${body.slice(0, 200)}`);
    let ids = [];
    try { const j = JSON.parse(body); ids = (j.data || j.models || []).map((m) => m.id || m.name); } catch (e) { /* not json */ }
    const model = MS.pickGeminiModel(ids);
    if (!model) throw new Error('No Gemini model is available for this key.');
    geminiPick = { key: cfg.key, model };
    return model;
  }
  MS.geminiModel = geminiModel;

  /* ---------------- Zhipu GLM / Z.ai ---------------- */
  const GLM_HOSTS = ['https://open.bigmodel.cn/api/paas/v4', 'https://api.z.ai/api/paas/v4'];
  const isGlm = (base) => /open\.bigmodel\.cn|bigmodel\.cn\/api|api\.z\.ai/i.test(base || '');
  MS.isGlmBase = isGlm;
  /** Free GLM vision models, best first. */
  MS.GLM_MODELS = ['glm-4.6v-flash', 'glm-4.1v-thinking-flash', 'glm-4v-flash'];
  let glmPick = 0; // index into GLM_MODELS that last worked
  let glmRawImages = false; // send images as bare base64 (older GLM vision models want that)
  /** Services that only work with a key. */
  MS.compatNeedsKey = (base) => isGemini(base) || isGlm(base);
  MS.compatServiceName = (base) => (isGemini(base) ? 'Gemini' : /z\.ai/i.test(base || '') ? 'Z.ai GLM' : isGlm(base) ? 'GLM' : 'AI');
  const glmModelGone = (status, msg) => (status === 400 || status === 404) && /1211|1221|1222|model|模型/i.test(msg) && !/image|图片|1210/i.test(msg);
  const glmBadImage = (status, msg) => status === 400 && /image|图片|1210|base64|url/i.test(msg);

  /** One chat completion; images are data: URLs. Returns the reply text. */
  MS.compatChat = async function (cfg, prompt, images, signal, retried) {
    if (!cfg.base) throw new Error('Add the AI endpoint URL first (Script step).');
    const gem = isGemini(cfg.base);
    const glm = isGlm(cfg.base);
    if (glm && !cfg.key) throw new Error('Add your GLM API key first (Script step → API key).');
    const glmAuto = glm && (!cfg.model || cfg.model === 'auto');
    const model = gem ? await geminiModel(cfg, signal, retried === 'model') : glmAuto ? MS.GLM_MODELS[glmPick] : cfg.model || 'auto';
    const content = [{ type: 'text', text: prompt }];
    for (const url of images || []) {
      // { audio: base64, format: 'wav' } = a sound clip (Gemini can listen; used by the video dubber)
      if (url && typeof url === 'object' && url.audio) content.push({ type: 'input_audio', input_audio: { data: url.audio, format: url.format || 'wav' } });
      else content.push({ type: 'image_url', image_url: { url: glm && glmRawImages ? url.replace(/^data:[^,]*,/, '') : url } });
    }
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.key) headers.Authorization = `Bearer ${cfg.key}`;
    let res;
    try {
      res = await fetch(cfg.base.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: images && images.length ? content : prompt }],
          temperature: 0.8,
          max_tokens: glm && model === 'glm-4v-flash' ? 1024 : 8000,
        }),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (!isLocal(cfg.base)) throw new Error(`Could not reach ${cfg.base} (network or the service does not allow browser requests).`);
      const d = await diagnoseLocal(cfg.base, signal);
      if (d.kind === 'ok' && !retried && d.base.replace(/\/+$/, '') !== cfg.base.replace(/\/+$/, '')) {
        // found it on the other port: use that from now on
        cfg.base = d.base;
        if (MS.onCompatBase) MS.onCompatBase(d.base);
        return MS.compatChat(cfg, prompt, images, signal, true);
      }
      throw new Error(localHelp(d, cfg.base));
    }
    const body = await res.text();
    if (!res.ok) {
      let msg = body.slice(0, 300);
      try { const j = JSON.parse(body); msg = (j.error && (j.error.message || j.error)) || j.message || msg; } catch (e) { /* not json */ }
      // the model in the box (or an old saved one) no longer exists: pick one from this key's list and try once more
      if (gem && res.status === 404 && retried !== 'model') return MS.compatChat({ ...cfg, model: 'auto' }, prompt, images, signal, 'model');
      if (glm) {
        const left = retried || {};
        // the free model was renamed or retired: try the next free vision model
        if (glmAuto && glmModelGone(res.status, msg) && glmPick < MS.GLM_MODELS.length - 1) { glmPick++; return MS.compatChat(cfg, prompt, images, signal, left); }
        // this model wants bare base64 images instead of data: URLs
        if (images && images.length && !glmRawImages && glmBadImage(res.status, msg)) { glmRawImages = true; return MS.compatChat(cfg, prompt, images, signal, left); }
        // a Z.ai key on bigmodel.cn (or the other way round): try the other GLM site once
        if (res.status === 401 && !left.otherHost) {
          const other = GLM_HOSTS.find((h) => h.replace(/\/+$/, '') !== cfg.base.replace(/\/+$/, ''));
          try {
            const t = await MS.compatChat({ ...cfg, base: other }, prompt, images, signal, { ...left, otherHost: true });
            cfg.base = other;
            if (MS.onCompatBase) MS.onCompatBase(other);
            return t;
          } catch (e) {
            if (e.name === 'AbortError') throw e;
            /* fall through to the first site's error */
          }
        }
        if (res.status === 401) throw new Error('GLM rejected this API key (bigmodel.cn and Z.ai). Copy the key again from your API keys page, or make a new one.');
        if (res.status === 429 && /1113|balance|余额/i.test(msg)) throw new Error('GLM says the account has no balance for this model. Use Model "auto" (free flash models) or check your GLM account.');
      }
      if (gem && (res.status === 400 || res.status === 401 || res.status === 403) && /api key|API_KEY/i.test(msg)) throw new Error('Google rejected this Gemini API key. Copy it again from aistudio.google.com → Get API key.');
      if (res.status === 401 || res.status === 403) throw new Error(`The AI endpoint rejected the key (${res.status}): ${msg}`);
      if (res.status === 422 && /vision/i.test(body)) throw new Error('No vision model is enabled. In FreeLLMAPI add a Google (Gemini) key or enable a Vision model in its Fallback Chain.');
      if (res.status === 429) throw new Error('Free-tier rate limit reached. Wait a minute and press the button again; finished panels are kept.');
      throw new Error(`AI endpoint error ${res.status}: ${msg}`);
    }
    let j;
    try { j = JSON.parse(body); } catch (e) { throw new Error('The AI endpoint did not answer with JSON.'); }
    return textOf(j);
  };

  /**
   * Script for every panel, in batches, carrying the story forward.
   * Panels that already have a line are skipped (so a rate-limited run can be resumed).
   */
  MS.writeScriptCompat = async function (proj, o) {
    const cfg = o.compat;
    const P = proj.panels;
    let story = o.context ? `Background from the creator: ${o.context}` : '';
    let recent = [];
    for (let b = 0; b < P.length; b += BATCH) {
      if (o.signal && o.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const batch = P.slice(b, b + BATCH);
      if (batch.every((p) => p.narration || p.skip)) { recent = batch.map((p) => p.narration).filter(Boolean).slice(-3); continue; }
      o.onProgress && o.onProgress(b, P.length, `Writing script (free AI): panels ${b + 1}-${b + batch.length} of ${P.length}…`);
      const images = [];
      for (const p of batch) images.push('data:image/jpeg;base64,' + (await MS.panelJpeg(proj, p, 640)));
      const prompt = `${MS.scriptSystem(o)}

${o.title ? `Series / video: ${o.title}\n` : ''}${story ? `Story so far: ${story}\n` : 'This is the start of the video. Open with a strong hook.\n'}${recent.length ? `Your last lines were:\n${recent.map((l) => '- ' + l).join('\n')}\n` : ''}
The ${batch.length} attached images are panels ${b + 1} to ${b + batch.length} of ${P.length}, in this order.${b + batch.length >= P.length ? ' These are the final panels: end with a cliffhanger line.' : ''}

Reply with ONLY this JSON, no other text:
{"panels": [{"panel": ${b + 1}, "narration": "...", "mood": "calm", "keep": true}, ...], "story_so_far": "names and key events so far, under 120 words"}
Exactly ${batch.length} items, panel numbers ${b + 1} to ${b + batch.length}.
mood is one of: ${MS.MOODS.join(', ')}`;
      let text = await MS.compatChat(cfg, prompt, images, o.signal);
      let items = MS.parseAiReply(text).items;
      if (!items.length) {
        text = await MS.compatChat(cfg, prompt + '\n\nIMPORTANT: answer with the JSON object only.', images, o.signal);
        items = MS.parseAiReply(text).items;
        if (!items.length) throw new Error(`The AI did not return a script for panels ${b + 1}-${b + batch.length}. Try again or choose another model.`);
      }
      const nums = items.map((x) => +x.panel);
      if (b > 0 && Math.max(...nums) <= batch.length) items.forEach((x) => (x.panel = +x.panel + b)); // numbered 1..n per batch
      MS.applyScriptItems(P, items);
      const withStory = MS.extractJson(text).find((x) => x && typeof x === 'object' && x.story_so_far);
      if (withStory) story = String(withStory.story_so_far);
      recent = batch.map((p) => p.narration).filter(Boolean).slice(-3);
    }
    o.onProgress && o.onProgress(P.length, P.length, 'Script ready');
  };

  /** Lines → Hindi (Devanagari) with the free AI endpoint. */
  MS.toHindiCompat = async function (cfg, lines, signal) {
    let text = await MS.compatChat(cfg, MS.hindiPrompt(lines), null, signal);
    let got = MS.extractJson(text).find((x) => x && Array.isArray(x.lines));
    if (!got) {
      text = await MS.compatChat(cfg, MS.hindiPrompt(lines) + '\n\nIMPORTANT: answer with the JSON object only.', null, signal);
      got = MS.extractJson(text).find((x) => x && Array.isArray(x.lines));
    }
    if (!got) throw new Error('The AI did not return the Hindi lines. Try again or choose another model.');
    return got.lines.map(String);
  };

  MS.writeMetadataCompat = async function (proj, o) {
    const text = await MS.compatChat(o.compat, MS.freeMetaPrompt(proj, o), null, o.signal);
    const { meta } = MS.parseAiReply(text);
    if (!meta) throw new Error('The AI did not return a title and description. Try again.');
    return MS.cleanMetadata(meta);
  };
})();
