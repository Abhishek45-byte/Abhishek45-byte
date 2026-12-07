// Cut a chapter (folder of page images) into panels with Manhwa Studio's own detector.
// Usage: node panels.js <chapter_dir> <out_dir> [width=1280]
// Writes <out_dir>/panels/p001.jpg … and <out_dir>/sheets/s01.jpg … (8 numbered panels per sheet).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { spawn, execFileSync } = require('child_process');
const { serveStudio } = require('./studio');

(async () => {
  const [chapterDir, outDir, width = '1280'] = process.argv.slice(2);
  if (!chapterDir || !outDir) throw new Error('usage: node panels.js <chapter_dir> <out_dir> [width]');
  const pdir = path.join(outDir, 'panels'), sdir = path.join(outDir, 'sheets');
  fs.mkdirSync(pdir, { recursive: true });
  fs.mkdirSync(sdir, { recursive: true });
  const { url, stop } = await serveStudio();
  const b = await chromium.launch();
  const page = await b.newPage();
  await page.addInitScript(() => localStorage.setItem('ms.autoRun', '0'));
  await page.goto(url);
  const files = fs.readdirSync(chapterDir).filter((f) => /\.(webp|jpe?g|png|avif)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(chapterDir, f));
  if (!files.length) throw new Error('no page images in ' + chapterDir);
  await page.setInputFiles('#chapterInput', files);
  await page.waitForFunction(() => MSApp.state.panels.length > 0, null, { timeout: 300000 });
  await page.waitForTimeout(2000);
  const n = await page.evaluate(() => MSApp.state.panels.length);
  for (let i = 0; i < n; i++) {
    const b64 = await page.evaluate(([i, w]) => MS.panelJpeg(MSApp.proj, MSApp.state.panels[i], w), [i, +width]);
    fs.writeFileSync(path.join(pdir, `p${String(i + 1).padStart(3, '0')}.jpg`), Buffer.from(b64, 'base64'));
  }
  await b.close();
  stop();
  execFileSync('python3', ['-I', path.join(__dirname, 'sheets.py'), pdir, sdir], { stdio: 'inherit' });
  console.log(`${files.length} pages -> ${n} panels in ${pdir}; sheets in ${sdir}`);
})().catch((e) => { console.error(e); process.exit(1); });
