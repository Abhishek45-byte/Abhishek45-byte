/*
 * localvoice.js — free voiceover that runs inside the browser: no server URL, no key.
 * Piper neural voices (github.com/rhasspy/piper, MIT; voice data from its
 * datasets) run with onnxruntime-web. The voice model is downloaded once
 * (~60 MB) from Hugging Face and kept in the browser cache.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/';
  const PIPER = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/';
  const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/';
  const CACHE = 'ms-local-voice-v1';

  MS.LOCAL_VOICES = {
    'hi_IN-pratham-medium': { label: 'Hindi, male (Pratham)', path: 'hi/hi_IN/pratham/medium/' },
    'hi_IN-priyamvada-medium': { label: 'Hindi, female (Priyamvada)', path: 'hi/hi_IN/priyamvada/medium/' },
    'en_US-ryan-medium': { label: 'English, male (Ryan)', path: 'en/en_US/ryan/medium/' },
  };
  MS.LOCAL_VOICE_DEFAULT = 'hi_IN-pratham-medium';

  const loaded = {};
  function loadScript(src) {
    return (loaded[src] = loaded[src] || new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = src;
      s.crossOrigin = 'anonymous';
      s.onload = ok;
      s.onerror = () => { delete loaded[src]; fail(new Error('Could not download the voice engine. Check your internet connection and try again.')); };
      document.head.appendChild(s);
    }));
  }

  /** fetch with the browser Cache Storage, so big files download only once. */
  async function cachedFetch(url, onProgress) {
    let cache = null;
    try { cache = await caches.open(CACHE); } catch (e) { /* no cache in this context */ }
    if (cache) {
      const hit = await cache.match(url);
      if (hit) return hit.arrayBuffer();
    }
    let res;
    try { res = await fetch(url); } catch (e) { throw new Error('Could not download the voice. Check your internet connection and try again.'); }
    if (!res.ok) throw new Error(`Could not download the voice (${res.status}).`);
    const total = +res.headers.get('content-length') || 0;
    let buf;
    if (res.body && onProgress) {
      const reader = res.body.getReader();
      const parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        onProgress(got, total);
      }
      const all = new Uint8Array(got);
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      buf = all.buffer;
    } else {
      buf = await res.arrayBuffer();
    }
    if (cache) {
      try { await cache.put(url, new Response(buf.slice(0), { headers: { 'content-type': 'application/octet-stream' } })); } catch (e) { /* quota: fine, just not cached */ }
    }
    return buf;
  }

  let enginePromise = null;
  function engine(onStatus) {
    if (!enginePromise) {
      enginePromise = (async () => {
        onStatus && onStatus('Loading the voice engine (first time only)…');
        await loadScript(ORT + 'ort.wasm.min.js');
        await loadScript(PIPER + 'piper_phonemize.js');
        window.ort.env.wasm.wasmPaths = ORT;
        window.ort.env.wasm.numThreads = 1; // GitHub Pages is not cross-origin isolated
        const [wasm, data] = await Promise.all([
          cachedFetch(PIPER + 'piper_phonemize.wasm'),
          cachedFetch(PIPER + 'piper_phonemize.data', (g, t) => onStatus && onStatus(`Downloading the voice engine… ${Math.round(g / 1e6)}${t ? ' / ' + Math.round(t / 1e6) : ''} MB`)),
        ]);
        return { wasm, data };
      })().catch((e) => { enginePromise = null; throw e; });
    }
    return enginePromise;
  }

  const voices = {};
  function voice(id, onStatus) {
    const v = MS.LOCAL_VOICES[id] || MS.LOCAL_VOICES[MS.LOCAL_VOICE_DEFAULT];
    const key = MS.LOCAL_VOICES[id] ? id : MS.LOCAL_VOICE_DEFAULT;
    if (!voices[key]) {
      voices[key] = (async () => {
        await engine(onStatus);
        const base = HF + v.path + key;
        const config = JSON.parse(new TextDecoder().decode(await cachedFetch(base + '.onnx.json')));
        const model = await cachedFetch(base + '.onnx', (g, t) => onStatus && onStatus(`Downloading the ${v.label} voice (first time only)… ${Math.round(g / 1e6)}${t ? ' / ' + Math.round(t / 1e6) : ''} MB`));
        onStatus && onStatus('Starting the voice…');
        const session = await window.ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
        return { config, session };
      })().catch((e) => { delete voices[key]; throw e; });
    }
    return voices[key];
  }

  async function phonemeIds(lang, text) {
    const { wasm, data } = await engine();
    let out = null;
    const errs = [];
    const mod = await window.createPiperPhonemize({
      wasmBinary: wasm,
      getPreloadedPackage: () => data,
      locateFile: (u) => PIPER + u,
      print: (d) => { out = d; },
      printErr: (e) => errs.push(e),
    });
    mod.callMain(['-l', lang, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
    if (!out) throw new Error('The voice could not read this line' + (errs.length ? ': ' + errs[0] : '.'));
    return JSON.parse(out).phoneme_ids;
  }

  /* ---------- Hinglish (Roman letters) → Devanagari, so the Hindi voice reads it as Hindi ---------- */
  const WORDS = {
    hai: 'है', hain: 'हैं', ho: 'हो', hu: 'हूँ', hoon: 'हूँ', hun: 'हूँ', tha: 'था', thi: 'थी', the: 'थे', main: 'मैं', mai: 'मैं', mein: 'में', me: 'में',
    ki: 'की', ka: 'का', ke: 'के', ko: 'को', se: 'से', ne: 'ने', par: 'पर', pe: 'पे', aur: 'और', ya: 'या', na: 'ना', nahi: 'नहीं', nahin: 'नहीं', nhi: 'नहीं',
    kya: 'क्या', kyun: 'क्यों', kyu: 'क्यों', kyon: 'क्यों', kaise: 'कैसे', kaisa: 'कैसा', kab: 'कब', kahan: 'कहाँ', kaha: 'कहा', jab: 'जब', tab: 'तब', ab: 'अब',
    yeh: 'यह', ye: 'ये', woh: 'वो', wo: 'वो', vo: 'वो', voh: 'वो', yahan: 'यहाँ', wahan: 'वहाँ', isse: 'इससे', usse: 'उससे', uske: 'उसके', uska: 'उसका', uski: 'उसकी', usne: 'उसने', use: 'उसे', unhe: 'उन्हें',
    hum: 'हम', tum: 'तुम', aap: 'आप', mera: 'मेरा', meri: 'मेरी', mere: 'मेरे', tera: 'तेरा', teri: 'तेरी', apna: 'अपना', apni: 'अपनी', apne: 'अपने', sab: 'सब', kuch: 'कुछ', bhi: 'भी', hi: 'ही',
    bhai: 'भाई', dosto: 'दोस्तों', doston: 'दोस्तों', lekin: 'लेकिन', magar: 'मगर', phir: 'फिर', fir: 'फिर', toh: 'तो', to: 'तो', bahut: 'बहुत', bohot: 'बहुत', bht: 'बहुत', ek: 'एक', do: 'दो', teen: 'तीन',
    gaya: 'गया', gayi: 'गई', gaye: 'गए', raha: 'रहा', rahi: 'रही', rahe: 'रहे', kar: 'कर', karo: 'करो', karta: 'करता', karti: 'करती', karte: 'करते', kiya: 'किया', diya: 'दिया', liya: 'लिया', hua: 'हुआ', hui: 'हुई', hue: 'हुए',
    sakta: 'सकता', sakti: 'सकती', sakte: 'सकते', wala: 'वाला', wali: 'वाली', wale: 'वाले', chahiye: 'चाहिए', jaise: 'जैसे', jaisa: 'जैसा', aisa: 'ऐसा', aise: 'ऐसे', abhi: 'अभी', sirf: 'सिर्फ', bas: 'बस',
    aaj: 'आज', kal: 'कल', din: 'दिन', raat: 'रात', log: 'लोग', ladka: 'लड़का', ladki: 'लड़की', baat: 'बात', saath: 'साथ', sath: 'साथ', pehle: 'पहले', baad: 'बाद', andar: 'अंदर', bahar: 'बाहर', upar: 'ऊपर', neeche: 'नीचे',
    acha: 'अच्छा', achha: 'अच्छा', accha: 'अच्छा', thik: 'ठीक', theek: 'ठीक', zinda: 'ज़िंदा', samajh: 'समझ', dekho: 'देखो', dekh: 'देख', chalo: 'चलो', chaliye: 'चलिए', shuru: 'शुरू', khatam: 'ख़त्म',
    // English words that come up a lot in manhwa recaps
    hero: 'हीरो', system: 'सिस्टम', normal: 'नॉर्मल', level: 'लेवल', power: 'पावर', powerful: 'पावरफुल', quest: 'क्वेस्ट', monster: 'मॉन्स्टर', boss: 'बॉस',
    skill: 'स्किल', skills: 'स्किल्स', dungeon: 'डंजन', hunter: 'हंटर', rank: 'रैंक', game: 'गेम', player: 'प्लेयर', story: 'स्टोरी', chapter: 'चैप्टर', episode: 'एपिसोड',
    manhwa: 'मनह्वा', video: 'वीडियो', channel: 'चैनल', subscribe: 'सब्सक्राइब', like: 'लाइक', comment: 'कमेंट', school: 'स्कूल', class: 'क्लास', teacher: 'टीचर',
    company: 'कंपनी', office: 'ऑफिस', team: 'टीम', plan: 'प्लान', fight: 'फाइट', attack: 'अटैक', master: 'मास्टर', king: 'किंग', demon: 'डीमन', villain: 'विलेन',
    money: 'मनी', car: 'कार', phone: 'फ़ोन', time: 'टाइम', life: 'लाइफ', twist: 'ट्विस्ट', scene: 'सीन', ok: 'ओके', okay: 'ओके', sorry: 'सॉरी', please: 'प्लीज़', thanks: 'थैंक्स',
    and: 'एंड', but: 'बट', so: 'सो', really: 'रियली', just: 'जस्ट', wow: 'वाओ', super: 'सुपर', full: 'फुल', next: 'नेक्स्ट', last: 'लास्ट', end: 'एंड', start: 'स्टार्ट',
  };
  const CONS = [
    ['chh', 'छ'], ['ksh', 'क्ष'], ['shh', 'ष'], ['kh', 'ख'], ['gh', 'घ'], ['ch', 'च'], ['jh', 'झ'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'], ['sh', 'श'],
    ['ck', 'क'], ['k', 'क'], ['g', 'ग'], ['c', 'क'], ['j', 'ज'], ['t', 'ट'], ['d', 'ड'], ['n', 'न'], ['p', 'प'], ['b', 'ब'], ['m', 'म'], ['y', 'य'], ['r', 'र'], ['l', 'ल'], ['v', 'व'], ['w', 'व'],
    ['s', 'स'], ['h', 'ह'], ['f', 'फ़'], ['z', 'ज़'], ['q', 'क'], ['x', 'क्स'],
  ];
  // [roman, independent vowel, matra]
  const VOW = [['aa', 'आ', 'ा'], ['ai', 'ऐ', 'ै'], ['au', 'औ', 'ौ'], ['ee', 'ई', 'ी'], ['ii', 'ई', 'ी'], ['oo', 'ऊ', 'ू'], ['uu', 'ऊ', 'ू'], ['ei', 'ए', 'े'], ['ou', 'औ', 'ौ'], ['a', 'अ', ''], ['e', 'ए', 'े'], ['i', 'इ', 'ि'], ['o', 'ओ', 'ो'], ['u', 'उ', 'ु']];
  const DENTAL = { 'ट': 'त', 'ड': 'द' }; // Hinglish "t"/"d" are mostly dental (tha, dekh, baat)

  function translitWord(w) {
    const lower = w.toLowerCase();
    if (WORDS[lower]) return WORDS[lower];
    let out = '';
    let i = 0;
    let prevCons = false;
    const s = lower;
    while (i < s.length) {
      let m = VOW.find(([r]) => s.startsWith(r, i));
      if (m) {
        // a word-final "a" after a consonant is long in Hinglish: tha, gaya, ladka
        const fin = m[0] === 'a' && prevCons && i + 1 === s.length && s.length > 1;
        out += fin ? 'ा' : prevCons ? m[2] : m[1];
        i += m[0].length;
        prevCons = false;
        continue;
      }
      m = CONS.find(([r]) => s.startsWith(r, i));
      if (m) {
        let d = m[1];
        if (DENTAL[d]) d = DENTAL[d];
        if (prevCons) out += '्';
        out += d;
        i += m[0].length;
        prevCons = true;
        continue;
      }
      out += s[i];
      i++;
      prevCons = false;
    }
    return out;
  }

  /** Roman-letter Hindi/Hinglish → Devanagari. Text already in Devanagari is left alone. */
  MS.hinglishToDevanagari = function (text) {
    return String(text).replace(/[A-Za-z]+/g, (w) => {
      // keep obvious English acronyms (CEO, AI) spelled out
      if (w.length > 1 && w === w.toUpperCase()) return w.split('').join(' ');
      return translitWord(w);
    });
  };

  function speakable(text, lang) {
    let t = String(text || '').replace(/[*_#~`]/g, ' ').replace(/\s+/g, ' ').trim();
    if (lang === 'hi') {
      t = MS.hinglishToDevanagari(t).replace(/\.\s/g, '। ').replace(/\.$/, '।');
    }
    return t;
  }

  /** Split long lines at sentence ends so each inference stays small. */
  function chunks(text, max = 300) {
    const parts = text.match(/[^.!?।\n]+[.!?।]*\s*/g) || [text];
    const out = [];
    let cur = '';
    for (const p of parts) {
      if ((cur + p).length > max && cur) { out.push(cur.trim()); cur = ''; }
      cur += p;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function wav(float32, sr) {
    const pcm = new Int16Array(float32.length);
    let peak = 0;
    for (let i = 0; i < float32.length; i++) peak = Math.max(peak, Math.abs(float32[i]));
    const gain = peak > 0 ? Math.min(4, 0.9 / peak) : 1; // even loudness across panels
    for (let i = 0; i < float32.length; i++) {
      const v = float32[i] * gain;
      pcm[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
    }
    return MS.makeWav(pcm, sr);
  }

  /** Speak one line in the browser. Returns WAV bytes (ArrayBuffer). */
  MS.synthLocal = async function (cfg, text, signal, onStatus) {
    const id = cfg.localVoice || MS.LOCAL_VOICE_DEFAULT;
    const { config, session } = await voice(id, onStatus);
    const lang = config.espeak && config.espeak.voice ? config.espeak.voice : 'hi';
    const isHindi = /^hi/.test(lang);
    const speed = Math.max(0.6, Math.min(1.6, +cfg.localSpeed || 1));
    const inf = config.inference || {};
    const sr = config.audio.sample_rate;
    const pcm = [];
    const pause = new Float32Array(Math.round(sr * 0.18));
    for (const c of chunks(speakable(text, isHindi ? 'hi' : 'en'))) {
      if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const ids = await phonemeIds(lang, c);
      const ort = window.ort;
      const feeds = {
        input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
        input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
        scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / speed, inf.noise_w ?? 0.8]), [3]),
      };
      if (config.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
      const res = await session.run(feeds);
      const out = res.output || res[session.outputNames[0]];
      if (pcm.length) pcm.push(pause);
      pcm.push(out.data);
    }
    if (!pcm.length) throw Object.assign(new Error('Empty line.'), { status: 400 });
    const n = pcm.reduce((a, x) => a + x.length, 0);
    const all = new Float32Array(n);
    let o = 0;
    for (const x of pcm) { all.set(x, o); o += x.length; }
    const blob = wav(all, sr);
    return blob instanceof Blob ? blob.arrayBuffer() : blob;
  };

  /** Download the engine + voice ahead of time (shows progress). */
  MS.prepareLocalVoice = async function (cfg, onStatus) {
    await voice(cfg.localVoice || MS.LOCAL_VOICE_DEFAULT, onStatus);
  };
})();
