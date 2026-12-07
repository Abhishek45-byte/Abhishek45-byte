// Build and export the recap video with Manhwa Studio (headless).
// Usage: node make_video.js <chapter_dir> <script.tsv> <voice_dir> <out.mp4> [options]
//   --res 1080            720 | 1080 | 1440 | 2160
//   --trailer 30          seconds of best moments first (0 = none)
//   --style recap         recap (full-height panel, zoomed background, punch-ins) | blur | black
//   --subs off            off | on
//   --music none          none | auto | <path to an mp3>
//   --motion 40           camera motion 0-100
//   --watermark "@chan"   small channel name in the corner
// Also writes <out>.json: panel start times (for YouTube chapters) and the trailer length.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { serveStudio } = require('./studio');

const args = process.argv.slice(2);
const pos = args.filter((x, i) => !x.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const [chapterDir, scriptFile, voiceDir, outFile] = pos;
if (!outFile) { console.error('usage: node make_video.js <chapter_dir> <script.tsv> <voice_dir> <out.mp4> [--res 1080 --trailer 30 --style recap --subs off --music none]'); process.exit(1); }

const rows = fs.readFileSync(scriptFile, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => {
  const [n, mood, ...t] = l.split('\t');
  return { panel: +n, mood: mood.trim(), narration: t.join('\t').trim() };
});
const wavFor = new Map(rows.map((r) => [r.narration, path.join(voiceDir, String(r.panel).padStart(3, '0') + '.wav')]));

(async () => {
  const { url, stop } = await serveStudio();
  const b = await chromium.launch();
  const ctx = await b.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('dialog', (d) => d.accept());
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  // the "voice server" is just the wav files made by voice.py
  await page.route('https://voice.local/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const f = wavFor.get(JSON.parse(req.postData()).text.trim());
    if (!f || !fs.existsSync(f)) return route.fulfill({ status: 404, headers: cors, body: 'no voice file' });
    route.fulfill({ status: 200, path: f, headers: { ...cors, 'content-type': 'audio/wav' } });
  });
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('ms.autoRun', '0');
    try { window.showSaveFilePicker = undefined; } catch (e) {} // no save dialog in headless: download instead
  });
  await page.goto(url);
  const pages = fs.readdirSync(chapterDir).filter((f) => /\.(webp|jpe?g|png|avif)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(chapterDir, f));
  await page.setInputFiles('#chapterInput', pages);
  await page.waitForFunction(() => MSApp.state.panels.length > 0, null, { timeout: 300000 });
  await page.waitForTimeout(2000);
  const N = await page.evaluate(() => MSApp.state.panels.length);

  // the script: kept panels get their line, every other panel is dropped
  const keep = new Set(rows.map((r) => r.panel));
  const items = rows.map((r) => ({ ...r, keep: true }));
  for (let i = 1; i <= N; i++) if (!keep.has(i)) items.push({ panel: i, narration: '', keep: false });
  await page.evaluate((txt) => {
    const t = document.querySelector('#freeReply');
    t.value = txt;
    t.dispatchEvent(new Event('input'));
    const bt = document.querySelector('#freeImport');
    bt.disabled = false;
    bt.click();
  }, JSON.stringify(items));
  await page.waitForFunction(() => document.querySelector('#freeImportMeta').textContent.length > 5, null, { timeout: 60000 });
  console.log('script:', await page.textContent('#freeImportMeta'));

  const music = opt('music', 'none');
  await page.evaluate((o) => {
    const set = (id, v) => { const e = document.querySelector('#' + id); e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); };
    const check = (id, v) => { const e = document.querySelector('#' + id); e.checked = v; e.dispatchEvent(new Event('change')); };
    set('ttsProvider', 'custom');
    set('ttsUrl', 'https://voice.local/tts');
    set('aiLang', 'hindi');
    check('autoHindi', false);
    set('optRes', o.res);
    set('optTrailer', o.trailer);
    set('optBg', o.style);
    check('optShadow', o.style !== 'recap');
    set('optMotion', o.motion);
    set('optWatermark', o.watermark);
    check('subOn', o.subs === 'on');
    set('musicMode', o.music === 'auto' ? 'auto' : o.music === 'none' ? 'none' : 'file');
  }, { res: opt('res', '1080'), trailer: opt('trailer', '30'), style: opt('style', 'recap'), motion: opt('motion', '40'), watermark: opt('watermark', ''), subs: opt('subs', 'off'), music: music === 'auto' || music === 'none' ? music : 'file' });
  if (music !== 'auto' && music !== 'none') await page.setInputFiles('#musicInput', music);

  await page.evaluate(() => MSApp.runAi('voice'));
  await page.waitForFunction(() => !MSApp.state.aiTask, null, { timeout: 1800000 });
  console.log('voice:', await page.textContent('#aiProgressText'));

  const info = await page.evaluate(() => {
    const P = MSApp.state.panels;
    return { trailer: MS.trailerSeconds(P), main: P.at(-1).start + P.at(-1).dur, panels: P.map((p) => ({ start: p.start, line: p.narration })) };
  });
  fs.writeFileSync(outFile.replace(/\.mp4$/i, '') + '.json', JSON.stringify(info, null, 1));
  console.log(`length ${(info.main + info.trailer).toFixed(0)} s (trailer ${info.trailer.toFixed(1)} s), ${info.panels.length} panels`);

  const dl = page.waitForEvent('download', { timeout: 7200000 });
  const t0 = Date.now();
  page.evaluate(() => MSApp.doExport());
  const d = await dl;
  await d.saveAs(outFile);
  console.log(`exported in ${((Date.now() - t0) / 1000).toFixed(0)} s:`, await page.textContent('#status'));
  if (errs.length) console.log('page errors:', errs);
  await b.close();
  stop();
})().catch((e) => { console.error(e); process.exit(1); });
