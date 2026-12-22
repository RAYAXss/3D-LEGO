// Vignettes des plans : ouvre le site construit et photographie chaque modèle.
//   npm run build && npm run thumbs        (nécessite Playwright ; ne refait pas les vignettes existantes)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { preview } from 'vite';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire('/')(process.env.PLAYWRIGHT_PATH ?? 'playwright'); }
const only = process.argv.slice(2);
const models = JSON.parse(fs.readFileSync('public/data/models.json', 'utf8')).filter((m) => (only.length ? only.includes(m.slug) : !fs.existsSync(`public/data/thumbs/${m.slug}.webp`)));
fs.mkdirSync('public/data/thumbs', { recursive: true });
const server = await preview({ preview: { port: 4179 } });
const browser = await pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await Promise.all([0, 1, 2, 3].map(async () => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(String(e)));
  await page.goto('http://localhost:4179/#calibrage');
  await page.waitForFunction(() => window.brickforge);
  for (let m; (m = models.shift()); ) {
    const big = m.num === '10030';
    const url = await page.evaluate(([s, w, h]) => window.brickforge.shot(s, w, h), [m.slug, big ? 1280 : 560, big ? 960 : 420]);
    fs.writeFileSync(`public/data/thumbs/${m.slug}.webp`, Buffer.from(url.split(',')[1], 'base64'));
  }
}));
await browser.close();
await server.close();
process.exit(0);
