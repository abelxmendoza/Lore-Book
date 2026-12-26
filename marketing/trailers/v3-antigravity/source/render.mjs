#!/usr/bin/env node
/**
 * Zero-dependency 1920x1080 frame renderer for LoreBook trailer v3 (Antigravity).
 * Drives local Google Chrome (--headless=new) via native Node 24 WebSocket CDP.
 *
 * Usage:
 *   node render.mjs <outDir> [fps|stills] [sceneId ...]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('Could not find Chrome/Chromium. Set CHROME_PATH.');
  process.exit(1);
}

const SCENES = [
  { id: 'amnesia', dur: 4.65, overlay: false },
  { id: 'wisp_wake', dur: 4.30, overlay: true },
  { id: 'gather', dur: 2.80, overlay: true },
  { id: 'workspace', dur: 6.30, overlay: false },
  { id: 'mcp_arc', dur: 4.80, overlay: true },
  { id: 'payoff', dur: 5.80, overlay: false },
  { id: 'trust', dur: 3.50, overlay: false },
  { id: 'end_card', dur: 4.55, overlay: false },
];

const outDir = process.argv[2];
const mode = process.argv[3] || '30';
const only = new Set(process.argv.slice(4));
if (!outDir) {
  console.error('Usage: node render.mjs <outDir> [fps|stills] [sceneId ...]');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

const port = 9330 + Math.floor(Math.random() * 400);
const userDataDir = path.join(outDir, '.chrome-profile');
fs.mkdirSync(userDataDir, { recursive: true });

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${userDataDir}`,
  '--window-size=1920,1080',
  '--hide-scrollbars',
  '--disable-gpu-sandbox',
  '--no-first-run',
  '--no-default-browser-check',
  '--force-device-scale-factor=1',
  '--allow-file-access-from-files',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

async function waitForTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for Chrome DevTools endpoint');
}

function connectCDP(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('open', () => {
      const send = (method, params = {}) => new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
      resolve({ ws, send });
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(`${msg.error.code}: ${msg.error.message}`));
        else res(msg.result);
      }
    });
    ws.addEventListener('error', reject);
  });
}

try {
  const wsUrl = await waitForTarget();
  const { ws, send } = await connectCDP(wsUrl);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const htmlUrl = 'file://' + path.join(__dirname, 'trailer.html');
  await send('Page.navigate', { url: htmlUrl });

  // Wait for fonts + logo image to be ready
  for (let i = 0; i < 60; i++) {
    const r = await send('Runtime.evaluate', {
      expression: 'window.__READY__ === true',
      returnByValue: true,
    });
    if (r.result?.value === true) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const evalAsync = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || 'Page eval failed');
    }
    return r.result?.value;
  };

  const targetScenes = SCENES.filter((s) => only.size === 0 || only.has(s.id));

  for (const scene of targetScenes) {
    if (scene.overlay) {
      await send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 0, g: 0, b: 0, a: 0 },
      });
    } else {
      await send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 7, g: 4, b: 13, a: 1 },
      });
    }

    if (mode === 'stills') {
      const points = [0.22, 0.55, 0.85].map((f) => +(f * scene.dur).toFixed(2));
      for (const t of points) {
        await evalAsync(`window.renderAt(${JSON.stringify(scene.id)}, ${t})`);
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        const fn = path.join(outDir, `${scene.id}-${t.toFixed(2)}.png`);
        fs.writeFileSync(fn, Buffer.from(shot.data, 'base64'));
      }
      console.log('stills:', scene.id);
      continue;
    }

    const fps = Number(mode);
    const dir = path.join(outDir, scene.id);
    fs.mkdirSync(dir, { recursive: true });
    const total = Math.round(scene.dur * fps);
    const fmt = scene.overlay ? 'png' : 'jpeg';
    const ext = scene.overlay ? 'png' : 'jpg';

    for (let f = 0; f < total; f++) {
      const t = f / fps;
      await evalAsync(`window.renderAt(${JSON.stringify(scene.id)}, ${t})`);
      const shot = await send('Page.captureScreenshot',
        fmt === 'jpeg' ? { format: 'jpeg', quality: 92 } : { format: 'png' },
      );
      fs.writeFileSync(
        path.join(dir, `${String(f).padStart(4, '0')}.${ext}`),
        Buffer.from(shot.data, 'base64'),
      );
    }
    console.log(`rendered ${scene.id}: ${total} ${ext} frames`);
  }

  ws.close();
} finally {
  chrome.kill('SIGTERM');
  await new Promise((r) => {
    chrome.once('exit', r);
    setTimeout(r, 1500);
  });
  try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
}
