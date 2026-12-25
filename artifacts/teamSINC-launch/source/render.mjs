// Saves the frames of the film.
// node render.mjs <folder for the frames> [seconds ...]   (with seconds: only these moments)
// Needs Playwright with Chromium. PLAYWRIGHT = path of the package, CHROME = path of the browser, both optional.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';

const FPS = 30; const LENGTH = 64; const PAGES = 4; const HERE = import.meta.dirname;
const [folder, ...only] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { const file = path.join(HERE, path.normalize(new URL(req.url, 'http://x').pathname)); if (!file.startsWith(HERE) || !fs.existsSync(file)) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream'); fs.createReadStream(file).pipe(res); });
await new Promise((done) => server.listen(0, '127.0.0.1', done));
fs.mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROME && { executablePath: process.env.CHROME }) });
const wanted = only.length ? only.map(Number) : Array.from({ length: LENGTH * FPS }, (_, i) => i / FPS); let next = 0;
await Promise.all(Array.from({ length: Math.min(PAGES, wanted.length) }, async () => {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } }); page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
  await page.goto(`http://127.0.0.1:${server.address().port}/film.html?frames`); await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
  while (next < wanted.length) { const i = next; next += 1; await page.evaluate((t) => window.render(t), wanted[i]); await page.screenshot({ path: path.join(folder, only.length ? `t${wanted[i]}.jpg` : `f${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 96 }); if (i % 300 === 0) console.log(`${i} of ${wanted.length}`); }
}));
await browser.close(); server.close();
