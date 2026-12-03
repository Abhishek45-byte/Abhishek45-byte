/*
 * reference.js — make your video in the style of a video you like.
 *
 *  - A YouTube link can't be downloaded by a web page, so the app writes a
 *    prompt for Gemini (gemini.google.com can watch YouTube links). Paste
 *    Gemini's reply back and the style is applied: pace, narration style,
 *    camera motion, transitions, memes, music.
 *  - Or upload the reference video file: the app measures how long each shot
 *    stays on screen, how much the picture moves, and the format, right here
 *    in the browser.
 *
 * Only the style is copied, never the other video's script or footage.
 */
(function () {
  const MS = (window.MS = window.MS || {});
  MS.stylePrefs = MS.stylePrefs || {};

  MS.referencePrompt = function (link) {
    return `Watch this YouTube video: ${link}
It is a manhwa / webtoon recap video. I want to make my own recap videos in a similar STYLE (not copy its script). Study how it is made and describe the style.

Reply with ONLY this JSON, no other text:
{
  "seconds_per_panel": <average seconds one image/panel stays on screen, a number>,
  "narration_style": "<how the narrator talks, written as instructions for a narrator: tone, energy, humour, slang, sentence length, how they address viewers. 1-3 sentences>",
  "hook_style": "<how the first 15 seconds grab attention, 1 sentence>",
  "language": "<hinglish | hindi | english>",
  "motion_strength": <0-100, how much zoom / shake / camera movement on the images>,
  "transitions": [<the transitions used, from: "fade", "cut", "slide", "zoom", "flash">],
  "meme_frequency": <0-100, how often meme / reaction clips or stickers appear>,
  "music_mood": "<calm | sad | mystery | tense | epic>",
  "music_volume": <0-100, background music loudness compared to the voice>,
  "format": "<landscape | portrait>",
  "notes": "<anything else distinctive: subtitles, sound effects, intro / outro>"
}`;
  };

  /** Pick the style object out of a chat reply. */
  MS.parseStyleReply = function (text) {
    const objs = MS.extractJson(text).filter((o) => o && typeof o === 'object' && !Array.isArray(o));
    return objs.find((o) => 'seconds_per_panel' in o || 'narration_style' in o || 'motion_strength' in o) || null;
  };

  /**
   * Measure a reference video file: shot lengths (cuts), motion, format.
   * Samples a few frames per second from up to the first 8 minutes.
   */
  MS.analyzeReferenceVideo = async function (file, onProgress) {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    try {
      await new Promise((res, rej) => {
        v.onloadedmetadata = res;
        v.onerror = () => rej(new Error('This video format cannot be read by the browser. Try an MP4.'));
      });
      const dur = v.duration;
      const span = Math.min(dur, 480);
      const step = 1 / 3;
      const w = 64, h = 36;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const seek = (t) => new Promise((res) => {
        const done = () => { v.removeEventListener('seeked', done); res(); };
        v.addEventListener('seeked', done);
        v.currentTime = t;
      });
      let prev = null;
      const diffs = [];
      const n = Math.floor(span / step);
      for (let k = 0; k < n; k++) {
        await seek(Math.min(dur - 0.05, k * step + 0.01));
        ctx.drawImage(v, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data;
        const g = new Float32Array(w * h * 3);
        for (let i = 0, j = 0; i < w * h; i++) { g[j++] = d[i * 4] / 255; g[j++] = d[i * 4 + 1] / 255; g[j++] = d[i * 4 + 2] / 255; }
        if (prev) {
          let s = 0;
          for (let i = 0; i < g.length; i++) s += Math.abs(g[i] - prev[i]);
          diffs.push(s / g.length);
        }
        prev = g;
        if (k % 15 === 0) onProgress && onProgress(k / n);
      }
      if (diffs.length < 6) throw new Error('The video is too short to measure.');
      const sorted = [...diffs].sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      // a cut is a frame change far bigger than the usual change between frames
      const thr = Math.max(0.06, med * 6);
      // cuts: big frame changes; a run of high values (a fade) counts once
      const cutTimes = [];
      for (let k = 0; k < diffs.length; k++) {
        if (diffs[k] > thr && !(k > 0 && diffs[k - 1] > thr)) cutTimes.push((k + 1) * step);
      }
      const shots = [];
      let last = 0;
      for (const t of cutTimes) { if (t - last > 0.4) shots.push(t - last); last = t; }
      shots.push(span - last);
      const sortedShots = [...shots].sort((a, b) => a - b);
      const medianShot = sortedShots[Math.floor(sortedShots.length / 2)];
      // motion = typical change between frames inside a shot
      const still = diffs.filter((x) => x < thr);
      const stillSorted = still.sort((a, b) => a - b);
      const motion = stillSorted[Math.floor(stillSorted.length * 0.6)] || 0;
      onProgress && onProgress(1);
      return {
        duration: dur,
        measured: span,
        width: v.videoWidth,
        height: v.videoHeight,
        cuts: cutTimes.length,
        medianShot,
        avgShot: span / Math.max(1, shots.length),
        motion,
      };
    } finally {
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    }
  };

  /** Turn measurements into the same style object Gemini returns. */
  MS.styleFromAnalysis = function (a) {
    const seconds = Math.max(1.5, Math.min(12, (a.medianShot * 0.6 + a.avgShot * 0.4)));
    const motion = Math.round(Math.max(0, Math.min(100, ((a.motion - 0.003) / 0.03) * 100)));
    return {
      seconds_per_panel: Math.round(seconds * 10) / 10,
      motion_strength: motion,
      format: a.height > a.width ? 'portrait' : 'landscape',
      notes: `Measured ${Math.round(a.measured)} s: ${a.cuts} cuts, about ${a.avgShot.toFixed(1)} s per shot.`,
    };
  };
})();
