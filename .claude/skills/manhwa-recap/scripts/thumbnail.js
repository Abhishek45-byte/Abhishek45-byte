// YouTube thumbnail 1280x720 in the "big text + glowing panel" style.
// Usage: node thumbnail.js --left panels/p162.jpg --right panels/p159.jpg \
//          --big "1 vs 333" --badge "STATUS WINDOW ACTIVATED" --text "अकेले सबको|<b>खत्म</b> कर दिया!" --out thumb.jpg
// --left fills the left 2/3 (a close-up: eye, face, explosion); --right is a character, faded in from the right.
// --big: 1-4 words / numbers in yellow; --badge: short English tag in a blue system box; --text: up to 2 Hindi lines (| = new line, <b>word</b> = red).
// Optional: --leftpos "55% 45%" --rightpos "50% 62%" --rightzoom 170 to move/zoom the pictures.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const FONTS = path.join(require('os').homedir(), '.cache', 'manhwa-recap', 'fonts');
function font(pkg, file) {
  const dir = path.join(FONTS, pkg.replace('/', '_'));
  const f = path.join(dir, 'package', 'files', file);
  if (!fs.existsSync(f)) {
    fs.mkdirSync(dir, { recursive: true });
    const tgz = execFileSync('npm', ['pack', '-q', pkg], { cwd: dir }).toString().trim().split('\n').pop();
    execFileSync('tar', ['xzf', tgz], { cwd: dir });
  }
  return 'file://' + f;
}
const esc = (s) => String(s).replace(/[&"]/g, (c) => ({ '&': '&amp;', '"': '&quot;' })[c]);
const url = (p) => 'file://' + path.resolve(p);
(async () => {
  const out = opt('out', 'thumbnail.jpg');
  const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:M;src:url(${font('@fontsource/mukta', 'mukta-devanagari-800-normal.woff2')})}
@font-face{font-family:M;src:url(${font('@fontsource/mukta', 'mukta-latin-800-normal.woff2')});unicode-range:U+0000-00FF}
@font-face{font-family:A;src:url(${font('@fontsource/anton', 'anton-latin-400-normal.woff2')})}
*{margin:0;box-sizing:border-box}body{width:1280px;height:720px;overflow:hidden;background:#000;position:relative;font-family:M}
.l{position:absolute;left:-60px;top:-40px;width:880px;height:800px;background:url("${esc(url(opt('left')))}") ${opt('leftpos', '55% 45%')}/cover;filter:saturate(1.3) contrast(1.15)}
.r{position:absolute;right:0;top:0;width:560px;height:720px;background:url("${esc(url(opt('right', opt('left'))))}") ${opt('rightpos', '50% 62%')}/${opt('rightzoom', '170')}% auto no-repeat;filter:saturate(1.35) contrast(1.15);-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 22%)}
.g{position:absolute;inset:0;box-shadow:inset 0 0 120px rgba(255,0,40,.55)}
.big{position:absolute;left:34px;top:18px;font-family:A;font-size:150px;line-height:1;color:#ffe600;-webkit-text-stroke:6px #000;text-shadow:0 8px 0 #000,0 0 40px rgba(255,0,0,.8);letter-spacing:2px}
.badge{position:absolute;left:40px;top:205px;background:linear-gradient(180deg,#1aa3ff,#0060ff);color:#fff;font-family:A;font-size:46px;padding:6px 22px;border:4px solid #bfe8ff;box-shadow:0 0 30px #1aa3ff;transform:rotate(-3deg)}
.t{position:absolute;left:30px;bottom:40px;font-size:92px;line-height:1.05;color:#fff;-webkit-text-stroke:5px #000;text-shadow:0 7px 0 #000}.t b{color:#ff2a3d}
</style><div class="l"></div><div class="r"></div><div class="g"></div>
${opt('big') ? `<div class="big">${opt('big')}</div>` : ''}${opt('badge') ? `<div class="badge">${opt('badge')}</div>` : ''}
${opt('text') ? `<div class="t">${opt('text').split('|').join('<br>')}</div>` : ''}`;
  const tmp = path.join(path.dirname(path.resolve(out)), '.thumb.html');
  fs.writeFileSync(tmp, html);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto('file://' + tmp);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(400);
  await p.screenshot({ path: out, type: 'jpeg', quality: 92 });
  await b.close();
  fs.unlinkSync(tmp);
  console.log('thumbnail:', out);
})().catch((e) => { console.error(e); process.exit(1); });
