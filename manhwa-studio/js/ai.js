/*
 * ai.js — Claude writes the narration script from the panel images, picks a
 * mood for each panel, and writes the YouTube
 * title, description, tags and thumbnail text.
 *
 * Uses the official Anthropic SDK (vendor/anthropic-sdk.js) straight from the
 * browser with the user's own API key, which stays in this browser.
 */
(function () {
  const MS = (window.MS = window.MS || {});

  const MODEL = 'claude-opus-5-5';
  const BATCH = 14; // panels per request

  MS.MOODS = ['calm', 'funny', 'tense', 'action', 'sad', 'dark', 'mystery', 'epic', 'romantic'];

  /** Prompt for turning script lines into spoken Hindi (Devanagari). */
  MS.hindiPrompt = function (lines) {
    return `Rewrite each line below as natural spoken Hindi in Devanagari script, for a voiceover of a manhwa recap on YouTube.
- If a line is English, translate it. If it is Hinglish in English letters, write the same words in Devanagari.
- Make it sound like an energetic, funny Hindi YouTuber telling the story to friends: short punchy sentences, exclamations, the odd "भाई", rhetorical questions, comic timing on the punchlines. Natural spoken Hindi, never bookish.
- Common English words (hero, system, level, boss) may stay, but written in Devanagari.
- Keep names of people and places (write them in Devanagari). Keep the jokes, punchlines and the meaning. Do not add or drop lines.
- Numbers as words.

Reply with ONLY this JSON: {"lines": ["...", "..."]} with exactly ${lines.length} items, in the same order.

${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`;
  };

  /** Lines → Hindi (Devanagari) with Claude. */
  MS.toHindiClaude = async function (apiKey, lines, signal) {
    const { z } = AnthropicSDK;
    const c = client(apiKey);
    try {
      const out = await parse(c, {
        max_tokens: 16000,
        output_config: { effort: 'low', format: AnthropicSDK.betaZodOutputFormat(z.object({ lines: z.array(z.string()) })) },
        messages: [{ role: 'user', content: MS.hindiPrompt(lines) }],
      }, signal);
      return out.lines;
    } catch (e) {
      throw cancelOr(e, signal);
    }
  };

  MS.LANGUAGES = {
    hinglish: 'Hinglish (Hindi written in Roman letters, mixed with common English words, the way Indian YouTubers talk)',
    hindi: 'Hindi in Devanagari script',
    english: 'English',
  };

  function client(apiKey) {
    if (!window.AnthropicSDK) throw new Error('Anthropic SDK failed to load.');
    if (!apiKey) throw new Error('Add your Claude API key first.');
    return new AnthropicSDK.Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 4 });
  }

  function errorText(e) {
    const A = AnthropicSDK.Anthropic;
    if (e instanceof A.AuthenticationError) return 'Claude API key is not valid.';
    if (e instanceof A.PermissionDeniedError) return 'This Claude API key is not allowed to use this model.';
    if (e instanceof A.RateLimitError) return 'Claude rate limit hit. Wait a minute and try again.';
    if (e instanceof A.BadRequestError) return 'Claude rejected the request: ' + e.message;
    if (e instanceof A.APIConnectionError) return 'Could not reach Claude (network).';
    if (e instanceof A.APIError) return `Claude API error ${e.status}: ${e.message}`;
    return e.message || String(e);
  }
  MS.aiErrorText = errorText;

  /** A cancelled request becomes an AbortError (the SDK reports it as APIUserAbortError); anything else a readable error. */
  function cancelOr(e, signal) {
    const A = window.AnthropicSDK && AnthropicSDK.Anthropic;
    if (e.name === 'AbortError' || (signal && signal.aborted) || (A && A.APIUserAbortError && e instanceof A.APIUserAbortError))
      return new DOMException('Cancelled', 'AbortError');
    return new Error(errorText(e));
  }

  /** JPEG (base64, no prefix) of a panel, longest side <= maxSide. */
  MS.panelJpeg = (...a) => panelJpeg(...a);
  async function panelJpeg(proj, p, maxSide = 768) {
    const entry = await MS.preparePanel(proj.strip, p);
    const src = entry.canvas;
    const f = Math.min(1, maxSide / Math.max(src.width, src.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(src.width * f));
    cv.height = Math.max(1, Math.round(src.height * f));
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82).split(',')[1];
  }

  /** Rough cost (USD) of writing the script, for the confirm dialog. */
  MS.estimateScriptCost = function (nPanels) {
    const inTok = nPanels * 1250 + Math.ceil(nPanels / BATCH) * 1500;
    const outTok = nPanels * 140;
    return (inTok * 4 + outTok * 20) / 1e6;
  };

  MS.scriptSystem = scriptSystem;
  function scriptSystem(o) {
    return `You are the narrator of a popular manhwa / webtoon recap channel on YouTube. You turn chapter panels into a gripping spoken recap.

Write in ${MS.LANGUAGES[o.language] || o.language}.
Tone: ${o.style || 'energetic, dramatic storyteller who keeps viewers hooked'}.

For each panel you are shown, write the narration that plays while that panel is on screen:
- Tell the story: what happens, who says what (paraphrase dialogue in your own words, do not just read speech bubbles aloud), and why it matters.
- Usually 1-3 short spoken sentences (about 8-35 words). A big reveal or fight beat can be longer; a plain transition panel can be a few words or empty.
- Write for the ear: natural spoken rhythm, contractions, short sentences, occasional rhetorical questions and hooks. No stage directions, no emojis, no markdown, no "in this panel".
- Keep character names consistent with the story so far. If a name is unknown, describe the person ("the masked guy").
- Continue smoothly from the previous narration; never restart or re-introduce the story mid-chapter.

Also for each panel:
- mood: the feeling of the moment (used to pick background music and effects).
- keep: true if the panel belongs in the video. ${o.highlights
      ? 'Make the video ONLY the best parts: set keep=false (and narration "") for panels that add nothing: empty or near-empty panels, pure scenery or transitions, duplicates of the previous panel, tiny sound-effect or speech-bubble-only crops, and slow filler. Keep every panel needed to follow the story and every strong moment (reveals, fights, jokes, emotional beats). Usually 15-40% of panels are dropped.'
      : 'Keep every panel (keep=true).'}
${o.comedy
      ? `
Comedy: like a popular Hindi recap creator, add short punchlines and witty one-liners where they fit naturally, about one every 3-5 kept panels: relatable desi jokes, playful roasts of characters, funny comparisons ("system ne skill section mein likh diya None!", "court-martial baad mein dekh lenge, pehle zinda toh rahein!"). Punchlines go at the end of a panel's line. Never joke over truly tragic or serious moments; keep the story clear.`
      : ''}`;
  }

  function scriptSchema() {
    const { z } = AnthropicSDK;
    return z.object({
      panels: z.array(
        z.object({
          panel: z.number().int(),
          narration: z.string(),
          mood: z.enum(MS.MOODS),
          keep: z.boolean(),
        })
      ),
      story_so_far: z.string(),
    });
  }

  async function parse(c, params, signal) {
    const res = await c.beta.messages.parse(
      {
        model: MODEL,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        ...params,
      },
      { signal }
    );
    if (res.stop_reason === 'refusal') {
      const why = res.stop_details && res.stop_details.explanation;
      throw new Error('Claude declined this request' + (why ? `: ${why}` : '.'));
    }
    if (res.stop_reason === 'max_tokens') throw new Error('Claude ran out of output space; try again.');
    if (!res.parsed_output) throw new Error('Claude returned an unexpected format; try again.');
    return res.parsed_output;
  }

  /**
   * Write narration for every panel (in batches, carrying the story forward).
   * o: { apiKey, language, style, title, context, onProgress(done,total,text), signal }
   * Sets p.narration and p.mood on each panel.
   */
  MS.writeScript = async function (proj, o) {
    const c = client(o.apiKey);
    const P = proj.panels;
    const system = scriptSystem(o);
    let story = o.context ? `Background from the creator: ${o.context}` : '';
    let recent = [];
    for (let b = 0; b < P.length; b += BATCH) {
      if (o.signal && o.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const batch = P.slice(b, b + BATCH);
      o.onProgress && o.onProgress(b, P.length, `Writing script: panels ${b + 1}-${b + batch.length} of ${P.length}…`);
      const content = [];
      content.push({
        type: 'text',
        text:
          (o.title ? `Series / video: ${o.title}\n` : '') +
          (story ? `Story so far: ${story}\n` : 'This is the start of the video. Open with a strong hook.\n') +
          (recent.length ? `Your last lines were:\n${recent.map((l) => '- ' + l).join('\n')}\n` : '') +
          `Here are panels ${b + 1} to ${b + batch.length} of ${P.length}, in reading order.` +
          (b + batch.length >= P.length ? ' These are the final panels: end with a cliffhanger line that makes people want the next part.' : ''),
      });
      for (let k = 0; k < batch.length; k++) {
        content.push({ type: 'text', text: `Panel ${b + k + 1}:` });
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await panelJpeg(proj, batch[k]) } });
      }
      content.push({
        type: 'text',
        text: `Return exactly ${batch.length} items, panel numbers ${b + 1} to ${b + batch.length}, plus an updated story_so_far (under 120 words, names and key events).`,
      });
      let out;
      try {
        out = await parse(
          c,
          {
            max_tokens: 16000,
            output_config: { effort: 'medium', format: AnthropicSDK.betaZodOutputFormat(scriptSchema()) },
            system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
            messages: [{ role: 'user', content }],
          },
          o.signal
        );
      } catch (e) {
        throw cancelOr(e, o.signal);
      }
      const byNum = new Map(out.panels.map((x) => [x.panel, x]));
      batch.forEach((p, k) => {
        const x = byNum.get(b + k + 1) || out.panels[k];
        if (!x) return;
        p.narration = x.narration.trim();
        p.mood = x.mood;
        p.skip = x.keep === false;
        if (p.skip) p.narration = '';
      });
      story = out.story_so_far;
      recent = batch.map((p) => p.narration).filter(Boolean).slice(-3);
    }
    o.onProgress && o.onProgress(P.length, P.length, 'Script ready');
  };

  /**
   * YouTube metadata from the finished script.
   * Returns { title, description, tags[], hashtags[], niche, thumbnail_text, thumbnail_panel }
   */
  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  /** Chapter markers every ~ total/8 seconds (YouTube needs 0:00 first, >= 10 s apart). */
  MS.chapterMarks = function (P) {
    const total = P.length ? P[P.length - 1].start + P[P.length - 1].dur : 0;
    const off = MS.trailerSeconds ? MS.trailerSeconds(P) : 0; // the trailer plays first
    const marks = [];
    if (off) marks.push({ t: 0, line: 'Trailer: best moments of this video', panel: 0 });
    const step = Math.max(60, total / 8);
    for (let t = 0; t < total - 30; t += step) {
      const i = MS.findPanelIndex(P, t);
      marks.push({ t: Math.round(P[i].start + off), line: (P[i].narration || '').slice(0, 140), panel: i });
    }
    if (marks[0]) marks[0].t = 0;
    return marks;
  };
  MS.fmtTime = fmtTime;

  MS.metadataSystem = (o) =>
    `You are a YouTube growth expert for manhwa / webtoon recap channels. Write metadata that is accurate to the video (no clickbait that the video does not deliver), searchable, and in ${MS.LANGUAGES[o.language] || o.language} (tags may mix in English search terms).`;

  /** The metadata request text (shared by the API call and the free copy-paste prompt). */
  MS.metadataRequest = function (proj, o) {
    const P = proj.panels;
    const total = P.length ? P[P.length - 1].start + P[P.length - 1].dur : 0;
    const marks = MS.chapterMarks(P);
    let script = P.map((p, i) => `[${i + 1}] ${p.narration || ''}`).join('\n');
    if (script.length > 60000) script = script.slice(0, 30000) + '\n…\n' + script.slice(-30000);
    return `Video length: ${fmtTime(total)}. ${o.title ? `Series / topic: ${o.title}. ` : ''}${o.context ? `Creator notes: ${o.context}. ` : ''}${o.channel ? `Channel: ${o.channel}. ` : ''}
Narration script (panel number in brackets):
${script}

Suggested chapter points (time - narration at that point):
${marks.map((m) => `${fmtTime(m.t)} - ${m.line}`).join('\n')}

SEO (YouTube search): pick one main keyword, e.g. "<series name> manhwa recap in Hindi" (or "manhwa recap in Hindi" when the series is unknown), plus 3-5 related search phrases people really type (series name + "explained", "chapter", main character names, genre such as murim / regression / system / leveling). Use them naturally; never stuff or repeat a keyword list.

Write:
- title: under 70 characters so it is not cut off, main keyword near the start, curiosity-driven, includes the series name if known.
- description: 1500-3000 characters. The first 150 characters (shown in search) contain the main keyword and a hook. Then a short spoiler-light summary of 2-3 paragraphs that naturally uses the related phrases, character names and genre. Then a "Chapters" list using the time stamps above (rewrite each label in 2-6 words, first one 0:00). Then a call to like / subscribe / comment, one line saying what the next part will cover, and 3-5 hashtags on the last line.
- tags: 15-30 search tags (main keyword first, series name and its variants, genre, "manhwa recap", "manhwa explained", "manhwa recap in hindi", character names, language variants), total under 450 characters.
- hashtags: 3-5, each starting with #.
- niche: the channel niche in a few words (e.g. "Murim revenge manhwa recaps in Hinglish").
- thumbnail_text: 2-4 BIG words for the thumbnail.
- thumbnail_panel: the panel number with the most striking image for the thumbnail.`;
  };

  /**
   * YouTube metadata from the finished script.
   * Returns { title, description, tags[], hashtags[], niche, thumbnail_text, thumbnail_panel }
   */
  MS.writeMetadata = async function (proj, o) {
    const c = client(o.apiKey);
    const { z } = AnthropicSDK;
    const schema = z.object({
      title: z.string(),
      description: z.string(),
      tags: z.array(z.string()),
      hashtags: z.array(z.string()),
      niche: z.string(),
      thumbnail_text: z.string(),
      thumbnail_panel: z.number().int(),
    });
    try {
      const out = await parse(c, {
        max_tokens: 8000,
        output_config: { effort: 'medium', format: AnthropicSDK.betaZodOutputFormat(schema) },
        system: MS.metadataSystem(o),
        messages: [{ role: 'user', content: MS.metadataRequest(proj, o) }],
      }, o.signal);
      return MS.cleanMetadata(out);
    } catch (e) {
      throw cancelOr(e, o.signal);
    }
  };

  MS.cleanMetadata = function (m) {
    m.tags = trimTags(Array.isArray(m.tags) ? m.tags : String(m.tags || '').split(','));
    m.hashtags = Array.isArray(m.hashtags) ? m.hashtags : [];
    m.title = String(m.title || '').slice(0, 100);
    m.description = String(m.description || '');
    m.niche = m.niche || '';
    m.thumbnail_text = m.thumbnail_text || '';
    m.thumbnail_panel = +m.thumbnail_panel || 1;
    return m;
  };

  function trimTags(tags) {
    const out = [];
    let len = 0;
    for (const t of tags) {
      const s = t.replace(/[<>]/g, '').trim();
      if (!s || out.includes(s)) continue;
      const add = s.length + (s.includes(' ') ? 2 : 0) + (out.length ? 1 : 0);
      if (len + add > 480) break;
      out.push(s);
      len += add;
    }
    return out;
  }
})();
