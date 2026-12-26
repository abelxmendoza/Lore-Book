// Renders the motion-graphics scenes of the LoreBook trailer to image frames.
// Usage: node render.js <outDir> [fps] [sceneId ...]
//        node render.js <outDir> stills   (one still per scene, for review)
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const SCENES = ['forget', 'eras', 'ask', 'control', 'end'];
const OVERLAYS = ['lt1', 'lt2', 'lt3'];

(async () => {
  const out = process.argv[2];
  const mode = process.argv[3] || '30';
  const only = process.argv.slice(4);
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto('file://' + path.join(__dirname, 'trailer.html'));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);

  for (const id of OVERLAYS) {
    await page.evaluate((i) => window.show(i, true), id);
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(out, `${id}.png`), omitBackground: true });
  }

  for (const id of only.length ? only : SCENES) {
    await page.evaluate((i) => window.show(i, false), id);
    await page.waitForTimeout(200);
    const dur = Number(await page.$eval('#' + id, (el) => el.dataset.dur));
    if (mode === 'stills') {
      for (const t of [0.25, 0.5, 0.75].map((f) => f * dur)) {
        await page.evaluate(([i, s]) => window.seek(i, s), [id, t]);
        await page.screenshot({ path: path.join(out, `${id}-${t.toFixed(2)}.png`) });
      }
      continue;
    }
    const fps = Number(mode);
    const dir = path.join(out, id);
    fs.mkdirSync(dir, { recursive: true });
    const n = Math.round(dur * fps);
    for (let f = 0; f < n; f++) {
      await page.evaluate(([i, s]) => window.seek(i, s), [id, f / fps]);
      await page.screenshot({ path: path.join(dir, `${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
    }
    console.log('rendered', id, n, 'frames');
  }
  await browser.close();
})();
