// Mesure la part de pièces directement imprimables, sur toutes les pièces des plans livrés.
// Usage : node scripts/audit.ts [part/total] pour répartir le travail.
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { commonGeoms, decodePack, resolvePack } from '../src/core/pack.ts';
import { preparePart } from '../src/core/print.ts';
const [part, total] = (process.argv[2] ?? '0/1').split('/').map(Number);
const mine = (ref: string) => [...ref].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % total === part;
const read = (f: string) => decodePack(gunzipSync(fs.readFileSync('public/data/' + f)));
const common = commonGeoms(read('common.bin'));
const seen = new Map<string, string>();
const kinds: Record<string, number> = {}, pieces: Record<string, number> = {};
const bad: string[] = [];
for (const f of fs.readdirSync('public/data/models')) {
  const p = resolvePack(read('models/' + f), common);
  p.parts.forEach((m, i) => {
    if (seen.has(m.ref) || !mine(m.ref)) return;
    const t = performance.now();
    const q = preparePart(m.name, p.geoms[i], 0.1).quality;
    if (performance.now() - t > 2000) console.log(`lente : ${m.ref} ${m.name}, ${p.geoms[i].index.length / 3} facettes, ${((performance.now() - t) / 1000).toFixed(1)} s`);
    seen.set(m.ref, q);
    kinds[q] = (kinds[q] ?? 0) + 1;
    if (q === 'a-verifier') bad.push(`${m.ref} ${m.name}`);
  });
  for (let i = 0; i < p.items.length; i += 3) {
    const q = seen.get(p.parts[p.items[i]].ref);
    if (!q) continue;
    pieces[q] = (pieces[q] ?? 0) + 1;
  }
}
console.log('références', kinds, 'pièces', pieces);
console.log(bad.slice(0, 14).join('\n'));
