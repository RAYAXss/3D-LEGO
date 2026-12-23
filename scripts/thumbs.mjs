// Vignettes des plans : ouvre le site construit et photographie chaque modèle.
//   npm run build && npm run thumbs        (nécessite Playwright ; ne refait pas les vignettes existantes)
//   FORCE=1 refait toutes les vignettes ; CHROMIUM_PATH choisit le navigateur.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { preview } from 'vite';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire('/')(process.env.PLAYWRIGHT_PATH ?? 'playwright'); }
const only = process.argv.slice(2);
const all = JSON.parse(fs.readFileSync('public/data/models.json', 'utf8'));
const models = all.filter((m) => (only.length ? only.includes(m.slug) : process.env.FORCE || !fs.existsSync(`public/data/thumbs/${m.slug}.webp`)));
fs.mkdirSync('public/data/thumbs', { recursive: true });
const known = new Set(all.map((m) => `${m.slug}.webp`));
for (const f of fs.readdirSync('public/data/thumbs')) if (!known.has(f)) fs.rmSync(`public/data/thumbs/${f}`); // plans retirés ou renommés
const until = Date.now() + (Number(process.env.MAX_SECONDS) || 86400) * 1000;
const server = await preview({ preview: { port: 4179 } });
const browser = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await Promise.all([0, 1, 2, 3].map(async () => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(String(e)));
  await page.goto('http://localhost:4179/#calibrage');
  await page.waitForFunction(() => window.brickforge);
  for (let m; Date.now() < until && (m = models.shift()); ) {
    const big = m.num === '10030';
    const url = await page.evaluate(([s, w, h]) => window.brickforge.shot(s, w, h), [m.slug, big ? 1280 : 560, big ? 960 : 420]);
    fs.writeFileSync(`public/data/thumbs/${m.slug}.webp`, Buffer.from(url.split(',')[1], 'base64'));
  }
}));
console.log(models.length ? `${models.length} vignettes restantes, relancer la commande` : 'Vignettes à jour');
await browser.close();
await server.close();
process.exit(0);
