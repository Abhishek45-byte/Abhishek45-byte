/*
 * puter-ai.js — free AI through Puter.js (https://developer.puter.com).
 *
 * No API key: whoever uses the website signs in with their own Puter account
 * (a popup, once) and the AI usage counts against that account's allowance.
 * Used for: the script (vision chat over panel images), the AI voice
 * (txt2speech) and the YouTube title / description.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const BATCH = 8; // panels per request

  const P = (MS.Puter = {});

  let loading = null;
  function addScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => (window.puter && window.puter.ai ? resolve(window.puter) : reject(new Error('Puter.js did not start.')));
      s.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }
  /** Load Puter.js once: the copy bundled with this site (npm @heyputer/puter.js), else the CDN. */
  P.load = function () {
    if (window.puter && window.puter.ai) return Promise.resolve(window.puter);
    if (location.protocol === 'file:') return Promise.reject(new Error('Puter needs the website online (GitHub Pages) or on http://localhost, not opened as a file.'));
    if (loading) return loading;
    loading = addScript('vendor/puter.js')
      .catch(() => addScript('https://js.puter.com/v2/'))
      .catch((e) => { loading = null; throw new Error('Could not load Puter.js (check your internet or ad-blocker). ' + e.message); });
    return loading;
  };

  /** Readable text for whatever Puter throws (Error, {error:{message,code}}, {msg}, string). */
  function errText(e) {
    if (!e) return 'unknown error';
    if (typeof e === 'string') return e;
    const parts = [];
    const m = e.message || e.msg || (e.error && (e.error.message || e.error.msg)) || (typeof e.error === 'string' ? e.error : '');
    if (m) parts.push(m);
    const code = e.code || (e.error && e.error.code);
    if (code) parts.push(`(code: ${code})`);
    if (!parts.length) { try { parts.push(JSON.stringify(e).slice(0, 300)); } catch (x) { parts.push(String(e)); } }
    return parts.join(' ');
  }
  P.errText = errText;

  P.isSignedIn = () => !!(window.puter && puter.auth && puter.auth.isSignedIn());

  /** Sign in with Puter if needed (opens Puter's popup; call from a button click). */
  P.ensureSignedIn = async function () {
    await P.load();
    if (P.isSignedIn()) return;
    if (location.protocol === 'file:') throw new Error('Puter sign-in needs the website to be opened over http(s) (GitHub Pages or http://localhost), not as a file.');
    try {
      await puter.auth.signIn();
    } catch (e) {
      throw new Error('sign-in failed: ' + errText(e) + '. If a popup was blocked, allow pop-ups for this site and try again.');
    }
    if (!P.isSignedIn()) throw new Error('Puter sign-in did not finish.');
  };

  P.userName = async function () {
    try { const u = await puter.auth.getUser(); return u && (u.username || u.email); } catch (e) { return null; }
  };

  /** Chat model ids from Puter, with preferred vision models first. */
  P.listModels = async function () {
    await P.load();
    const list = await puter.ai.listModels();
    const ids = [...new Set((list || []).map((m) => (typeof m === 'string' ? m : m && (m.id || m.name))).filter(Boolean))];
    const rank = (id) => {
      const s = id.toLowerCase();
      if (/claude.*sonnet/.test(s)) return 0;
      if (/claude.*opus/.test(s)) return 1;
      if (/gemini.*(pro|flash)/.test(s) && !/image|tts|audio|video|embed/.test(s)) return 2;
      if (/^gpt-5|gpt-4o/.test(s) && !/image|audio|tts|transcribe|realtime|nano/.test(s)) return 3;
      if (/claude|gemini|gpt/.test(s)) return 4;
      return 9;
    };
    return ids.filter((id) => !/image|tts|whisper|transcribe|embed|dall|video|realtime|moderation/i.test(id)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  };

  function textOf(res) {
    if (res == null) return '';
    if (typeof res === 'string') return res;
    const c = res.message && res.message.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : x && x.text ? x.text : '')).join('');
    if (res.choices && res.choices[0] && res.choices[0].message) return textOf(res.choices[0]);
    return typeof res.toString === 'function' ? String(res) : '';
  }

  async function chat(prompt, images, o) {
    const opts = { model: o.model || undefined, normalize: true, max_tokens: 8000 };
    if (o.signal) opts.signal = o.signal;
    let res;
    try {
      res = images && images.length ? await puter.ai.chat(prompt, images, opts) : await puter.ai.chat(prompt, opts);
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      console.error('Puter chat error', e);
      const msg = errText(e);
      if (/insufficient|funds|limit|quota|credit/i.test(msg)) throw new Error('Your free Puter AI allowance is used up for now. Try again later, or use the copy-paste free mode.');
      throw new Error(`Puter AI error with model ${o.model || 'default'}: ${msg}. Try another model in the list.`);
    }
    if (res && res.message && res.message.refusal) throw new Error('The AI declined: ' + res.message.refusal);
    return textOf(res);
  }

  /**
   * Write the narration for every panel with Puter's AI (vision), in batches.
   * o: { model, language, style, title, context, onProgress, signal }
   */
  MS.writeScriptPuter = async function (proj, o) {
    await P.ensureSignedIn();
    const Ps = proj.panels;
    let story = o.context ? `Background from the creator: ${o.context}` : '';
    let recent = [];
    for (let b = 0; b < Ps.length; b += BATCH) {
      if (o.signal && o.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const batch = Ps.slice(b, b + BATCH);
      o.onProgress && o.onProgress(b, Ps.length, `Writing script (Puter AI): panels ${b + 1}-${b + batch.length} of ${Ps.length}…`);
      const images = [];
      for (const p of batch) images.push('data:image/jpeg;base64,' + (await MS.panelJpeg(proj, p, 640)));
      const prompt = `${MS.scriptSystem(o)}

${o.title ? `Series / video: ${o.title}\n` : ''}${story ? `Story so far: ${story}\n` : 'This is the start of the video. Open with a strong hook.\n'}${recent.length ? `Your last lines were:\n${recent.map((l) => '- ' + l).join('\n')}\n` : ''}
The ${batch.length} attached images are panels ${b + 1} to ${b + batch.length} of ${Ps.length}, in this order.${b + batch.length >= Ps.length ? ' These are the final panels: end with a cliffhanger line.' : ''}

Reply with ONLY this JSON, no other text:
{"panels": [{"panel": ${b + 1}, "narration": "...", "mood": "calm"}, ...], "story_so_far": "names and key events so far, under 120 words"}
Exactly ${batch.length} items, panel numbers ${b + 1} to ${b + batch.length}.
mood is one of: ${MS.MOODS.join(', ')}`;
      let text = await chat(prompt, images, o);
      let { items } = MS.parseAiReply(text);
      if (!items.length) {
        // one retry with a stricter reminder
        text = await chat(prompt + '\n\nIMPORTANT: answer with the JSON object only.', images, o);
        items = MS.parseAiReply(text).items;
        if (!items.length) throw new Error(`The AI did not return a script for panels ${b + 1}-${b + batch.length}. Try again or pick another model.`);
      }
      // the model sometimes numbers panels 1..n inside each batch
      const nums = items.map((x) => +x.panel);
      if (Math.max(...nums) <= batch.length && b > 0) items.forEach((x) => (x.panel = +x.panel + b));
      MS.applyScriptItems(Ps, items);
      const withStory = MS.extractJson(text).find((x) => x && typeof x === 'object' && x.story_so_far);
      if (withStory) story = String(withStory.story_so_far);
      recent = batch.map((p) => p.narration).filter(Boolean).slice(-3);
    }
    o.onProgress && o.onProgress(Ps.length, Ps.length, 'Script ready');
  };

  /** YouTube title / description / tags with Puter's AI. */
  MS.writeMetadataPuter = async function (proj, o) {
    await P.ensureSignedIn();
    const text = await chat(MS.freeMetaPrompt(proj, o), null, o);
    const { meta } = MS.parseAiReply(text);
    if (!meta) throw new Error('The AI did not return a title and description. Try again.');
    return MS.cleanMetadata(meta);
  };

  /** Default voices per Puter TTS provider. */
  MS.PUTER_VOICES = {
    openai: { voice: 'onyx', help: 'Male: onyx (deep), ash, echo. Female: nova, shimmer, coral, sage. Speaks Hindi and Hinglish.' },
    elevenlabs: { voice: '', help: 'Male Hindi: pNInz6obpgDQGcFmaJgB (Adam). Or paste any ElevenLabs voice ID. Empty = default (female).' },
    'aws-polly': { voice: 'Kajal', help: 'Amazon Polly Hindi voices are female only: Kajal (neural), Aditi. For a male Hindi voice choose OpenAI, Gemini or ElevenLabs.' },
    gemini: { voice: 'Charon', help: 'Male: Charon, Fenrir, Puck, Orus. Female: Kore, Aoede, Leda. Good Hindi.' },
  };

  /** Speak one line with Puter's txt2speech; returns the audio bytes. */
  P.speak = async function (text, cfg) {
    await P.ensureSignedIn();
    const provider = cfg.puterProvider || 'openai';
    const opts = { provider };
    const voice = cfg.voice || (MS.PUTER_VOICES[provider] && MS.PUTER_VOICES[provider].voice);
    if (voice) opts.voice = voice;
    if (provider === 'aws-polly') {
      opts.engine = 'neural';
      opts.language = cfg.language === 'english' ? 'en-IN' : 'hi-IN';
      if (opts.voice === 'Aditi') opts.engine = 'standard';
    }
    if (provider === 'openai' || provider === 'gemini') {
      opts.instructions = 'Energetic YouTube storyteller narrating a manhwa recap. Natural, expressive, varied pace; build tension on dramatic lines.';
    }
    let audio;
    try {
      audio = await puter.ai.txt2speech(text.slice(0, 2900), opts);
    } catch (e) {
      console.error('Puter voice error', e);
      const msg = errText(e);
      const err = new Error(/insufficient|funds|limit|quota|credit/i.test(msg) ? 'Your free Puter AI allowance is used up for now.' : 'Puter voice error: ' + msg);
      err.status = 400; // do not retry
      throw err;
    }
    const src = audio && (audio.src || audio.currentSrc);
    if (!src) throw new Error('Puter returned no audio.');
    return (await fetch(src)).arrayBuffer();
  };
})();
