// Mesure la part de pièces directement imprimables, sur toutes les pièces des plans livrés.
// Usage : node scripts/audit.ts [part/total] [jeu en mm] ; part/total répartit le travail.
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { attachFits, commonGeoms, decodeFits, decodePack, resolvePack } from '../src/core/pack.ts';
import { preparePart } from '../src/core/print.ts';
import { initUnion } from '../src/core/union.ts';

// Fusion des coques (Manifold), comme dans le site.
await initUnion();
const [part, total] = (process.argv[2] ?? '0/1').split('/').map(Number);
const mine = (ref: string) => [...ref].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % total === part;
const read = (f: string) => decodePack(gunzipSync(fs.readFileSync('public/data/' + f)));
const fits = decodeFits(gunzipSync(fs.readFileSync('public/data/fits.bin')));
const common = commonGeoms(read('common.bin'));
const fit = Number(process.argv[3] ?? 0.1);
const seen = new Map<string, string>();
const kinds: Record<string, number> = {}, pieces: Record<string, number> = {};
const fitted = new Set<string>();
let adjusted = 0;
const bad: string[] = [];
for (const f of fs.readdirSync('public/data/models')) {
  const p = attachFits(resolvePack(read('models/' + f), common), f.replace('.bin', ''), fits);
  p.parts.forEach((m, i) => {
    if (m.flex || seen.has(m.ref) || !mine(m.ref)) return;
    const t = performance.now();
    const r = preparePart(m.name, p.geoms[i], fit);
    const q = r.quality;
    if (r.fitted) fitted.add(m.ref);
    if (performance.now() - t > 2000) console.log(`lente : ${m.ref} ${m.name}, ${p.geoms[i].index.length / 3} facettes, ${((performance.now() - t) / 1000).toFixed(1)} s`);
    seen.set(m.ref, q);
    kinds[q] = (kinds[q] ?? 0) + 1;
    if (q === 'a-verifier') bad.push(`${m.ref} ${m.name}`);
  });
  for (let i = 0; i < p.items.length; i += 3) {
    const q = p.parts[p.items[i]].flex ? undefined : seen.get(p.parts[p.items[i]].ref);
    if (!q) continue;
    if (fitted.has(p.parts[p.items[i]].ref)) adjusted++;
    pieces[q] = (pieces[q] ?? 0) + 1;
  }
}
console.log('références', kinds, 'pièces', pieces, 'avec jeu réglable', fitted.size, 'références', adjusted, 'pièces');
console.log(bad.slice(0, 14).join('\n'));
