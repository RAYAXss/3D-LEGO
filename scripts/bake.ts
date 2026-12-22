// Prépare les données statiques du site à partir de la bibliothèque LDraw.
//   public/data/models/<slug>.bin  un pack par plan (géométries + étapes)
//   public/data/parts.bin          index de toutes les pièces (référence, nom, dimensions)
//   public/data/models.json, colors.json
// Les fichiers .mpd/.ldr déposés dans models/ sont ajoutés aux plans de la bibliothèque.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { bounds, flattenPart, parseColors, parseModel } from '../src/core/ldraw.ts';
import { encodePack, type PartMeta } from '../src/core/pack.ts';
import { LDRAW_DIR, ROOT, openLibrary, titleOf } from './library.ts';

const OUT = path.join(ROOT, 'public/data');
const slugify = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f']/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Thèmes absents des fichiers d'origine.
const THEMES: [string, string][] = [
  ['Star Wars', '10143 10019 7181 75053 10227'],
  ['Pirates', '6285 6286 6235 6245 7410'],
  ['Creator', '10224 10182 10220 10213 10283 10156 40448'],
  ['Ideas', '21318 21311 21325 21309 21321 21307 21303'],
  ['Château', '6080 6066 6071'],
  ['Films', '70816 70814 7784 9476'],
  ['Western', '6755 6761 6799 6712 6716 6718'],
  ['Space', '6861'],
  ['Model Team', '5571 5542'],
];
const themeOf = (num: string, t: string) =>
  THEMES.find(([, l]) => l.split(' ').includes(num))?.[0] ?? (/Dino/.test(t) ? 'Aventuriers' : t || 'Divers');

function category(name: string) {
  return name.replace(/^[~=_]+/, '').split(' ')[0] || 'Autre';
}

if (isMainThread) {
  fs.mkdirSync(path.join(OUT, 'models'), { recursive: true });
  for (const f of fs.readdirSync(path.join(OUT, 'models'))) if (f.endsWith('.bin')) fs.rmSync(path.join(OUT, 'models', f));
  const dirs = [path.join(ROOT, 'models'), path.join(LDRAW_DIR, 'models')].filter((d) => fs.existsSync(d));
  const jobs: any[] = dirs.flatMap((d) =>
    fs.readdirSync(d).filter((f) => /\.(mpd|ldr)$/i.test(f)).map((f) => ({ model: path.join(d, f), size: fs.statSync(path.join(d, f)).size })),
  ).sort((a, b) => b.size - a.size);
  const { partFiles } = openLibrary();
  for (let i = 0; i < partFiles.length; i += 400) jobs.push({ parts: partFiles.slice(i, i + 400) });

  const models: any[] = [];
  const parts: any[] = [];
  let next = 0;
  const run = () =>
    new Promise<void>((ok, ko) => {
      const w = new Worker(new URL(import.meta.url), { workerData: {} });
      const feed = () => (next < jobs.length ? w.postMessage(jobs[next++]) : (w.postMessage(null), ok()));
      w.on('message', (r) => {
        if (r?.model) models.push(r.model);
        if (r?.parts) parts.push(...r.parts);
        if (r?.skip) console.log('ignoré :', r.skip);
        feed();
      });
      w.on('error', ko);
      feed();
    });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(os.availableParallelism(), 8)) }, run));

  models.sort((a, b) => b.pieces - a.pieces);
  // Pour le catalogue : le plus petit pack qui contient la géométrie de chaque pièce.
  const where = new Map<string, number>();
  models.forEach((m, i) => { for (const r of m.refs) where.set(r, i); });
  for (const m of models) delete m.refs;
  parts.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (const p of parts) p.push(where.get(p[0]) ?? -1);
  fs.writeFileSync(path.join(OUT, 'models.json'), JSON.stringify(models, null, 1));
  fs.writeFileSync(path.join(OUT, 'parts.bin'), gzipSync(JSON.stringify(parts), { level: 9 }));
  fs.writeFileSync(path.join(OUT, 'colors.json'), JSON.stringify(parseColors(fs.readFileSync(path.join(LDRAW_DIR, 'colors/ldconfig.ldr'), 'utf8'))));
  console.log(`${models.length} plans, ${parts.length} pièces`);
} else {
  void workerData;
  const lib = openLibrary();
  parentPort!.on('message', (job) => {
    if (!job) process.exit(0);
    parentPort!.postMessage(job.parts ? { parts: bakeParts(job.parts) } : bakeModel(job.model));
  });

  function bakeParts(list: string[]) {
    const out: any[] = [];
    for (const f of list) {
      const text = lib.src(f)!;
      const name = titleOf(text);
      if (/^[~=_|]/.test(name)) continue; // alias, pièces déplacées ou sous-pièces
      const g = flattenPart(f, lib.src);
      if (!g.index.length) continue;
      const b = bounds(g.pos);
      out.push([f.replace('.dat', ''), name, category(name), ...[0, 1, 2].map((i) => +(b.max[i] - b.min[i]).toFixed(1))]);
    }
    return out;
  }

  function bakeModel(file: string) {
    const base = path.basename(file).replace(/\.(mpd|ldr)$/i, '');
    const text = fs.readFileSync(file, 'utf8');
    const m = parseModel(text, (n) => lib.files.has(n));
    // On ne republie que ce que la licence autorise explicitement (CC BY).
    if (!/Redistributable under|CC[ _-]?BY|CC0/i.test(m.license)) return { skip: `${base} (licence non précisée)` };
    const src = (n: string) => m.inline.get(n) ?? lib.src(n);
    const refs = [...new Set(m.items.map((i) => i.ref))];
    const geoms = refs.map((r) => flattenPart(r + '.dat', src));
    const keep = new Map<string, number>();
    const parts: PartMeta[] = [];
    const kept = geoms.filter((g, i) => {
      if (!g.index.length) return false;
      const t = src(refs[i] + '.dat')!;
      let name = titleOf(t);
      let canon = refs[i];
      const mv = /^~Moved to (\S+)/i.exec(name);
      if (mv) {
        canon = mv[1].toLowerCase().replace(/\\/g, '/');
        name = titleOf(src(canon + '.dat') ?? name);
      }
      const b = bounds(g.pos);
      keep.set(refs[i], parts.length);
      parts.push({ ref: refs[i], canon, name: name.replace(/^[~=_]+/, ''), size: [0, 1, 2].map((k) => +(b.max[k] - b.min[k]).toFixed(1)) as any });
      return true;
    });
    const items = m.items.filter((i) => keep.has(i.ref));
    const it = new Uint32Array(items.length * 3);
    const mats = new Float32Array(items.length * 12);
    items.forEach((x, i) => {
      it.set([keep.get(x.ref)!, x.color, x.step], i * 3);
      mats.set(x.m, i * 12);
    });
    const num = /^(\d{3,6})/.exec(base)?.[1] ?? '';
    const title = base.replace(/^\d+(-\d+)?\s*(\d{4})?\s*-?\s*/, '').replace(/\s*Ult_\w+| Spa_\w+/g, '').trim() || m.title;
    const slug = slugify((num ? num + '-' : '') + title);
    const theme = themeOf(num, m.theme.split('/')[0].trim());
    const bin = gzipSync(encodePack({ title, author: m.author, theme, steps: m.steps, parts, geoms: kept, items: it, mats }), { level: 9 });
    fs.writeFileSync(path.join(OUT, 'models', slug + '.bin'), bin);
    return {
      model: {
        slug, num, title, theme, author: m.author.replace(/\s*\[.*/, ''), pieces: items.length,
        refs: parts.map((p) => p.ref), kinds: parts.length, steps: m.steps.length, bytes: bin.length,
        missing: m.items.length - items.length,
      },
    };
  }
}
