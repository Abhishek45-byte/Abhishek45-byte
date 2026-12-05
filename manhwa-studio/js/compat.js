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
    freellmapi: { base: 'http://localhost:3001/v1', model: 'auto', help: 'FreeLLMAPI running on your computer. Key = the unified key from its Keys page. Start it with DASHBOARD_ORIGINS set to this website\'s address (see README).' },
    omniroute: { base: 'http://localhost:20128/v1', model: 'auto/vision', help: 'OmniRoute running on your computer (npm install -g omniroute, then omniroute). Key = an OmniRoute API key from its dashboard. Allow this website in its CORS setting: CORS_ALLOWED_ORIGINS (see README).' },
    gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', help: 'Free key from aistudio.google.com → Get API key.' },
    openrouter: { base: 'https://openrouter.ai/api/v1', model: '', help: 'Free key from openrouter.ai. Pick a free vision model (its name ends in :free) in the Model box.' },
  };

  function textOf(j) {
    const m = j && j.choices && j.choices[0] && j.choices[0].message;
    if (!m) return '';
    if (typeof m.content === 'string') return m.content;
    if (Array.isArray(m.content)) return m.content.map((x) => (typeof x === 'string' ? x : x.text || '')).join('');
    return '';
  }

  /** One chat completion; images are data: URLs. Returns the reply text. */
  MS.compatChat = async function (cfg, prompt, images, signal) {
    if (!cfg.base) throw new Error('Add the AI endpoint URL first (Script step).');
    const content = [{ type: 'text', text: prompt }];
    for (const url of images || []) content.push({ type: 'image_url', image_url: { url } });
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.key) headers.Authorization = `Bearer ${cfg.key}`;
    let res;
    try {
      res = await fetch(cfg.base.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          model: cfg.model || 'auto',
          messages: [{ role: 'user', content: images && images.length ? content : prompt }],
          temperature: 0.8,
          max_tokens: 8000,
        }),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error(
        /localhost|127\.0\.0\.1/.test(cfg.base)
          ? `Could not reach ${cfg.base}. Is the server running, and does it allow this website? FreeLLMAPI: start it with DASHBOARD_ORIGINS=${location.origin}. OmniRoute: CORS_ALLOWED_ORIGINS=${location.origin}.`
          : `Could not reach ${cfg.base} (network or the service does not allow browser requests).`
      );
    }
    const body = await res.text();
    if (!res.ok) {
      let msg = body.slice(0, 300);
      try { const j = JSON.parse(body); msg = (j.error && (j.error.message || j.error)) || j.message || msg; } catch (e) { /* not json */ }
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
