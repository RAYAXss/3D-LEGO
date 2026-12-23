// Prépare les données statiques du site à partir de la bibliothèque LDraw.
//   public/data/models/<slug>.bin  un pack par plan (géométries + étapes)
//   public/data/common.bin          géométries utilisées par au moins COMMON plans
//   public/data/fits.bin            surfaces d'emboîtement de chaque pièce (voir src/core/fit.ts)
//   public/data/parts.bin          index de toutes les pièces (référence, nom, dimensions)
//   public/data/models.json, colors.json
// Plans : models/ (les tiens), puis le dépôt officiel OMR, puis le miroir ; kits : scripts/kits.txt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { bounds, flattenPart, parseColors, parseModel, type Model } from '../src/core/ldraw.ts';
import { isFlex, joinHoses } from '../src/core/hose.ts';
import { encodeFits, encodePack, type PartMeta } from '../src/core/pack.ts';
import { COLORS, ROOT, VENDOR, openLibrary, table, titleOf } from './library.ts';
import { readKits, type Kit } from './kits.ts';

const COMMON = 15;
const OUT = path.join(ROOT, 'public/data');
const slugify = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f']/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const FR: Record<string, string> = { Castle: 'Château', 'Classic Town': 'Town', Adventurers: 'Aventuriers', 'LEGO Ideas and CUUSOO': 'Ideas', 'Creator Expert': 'Creator', Icons: 'Creator', 'Sculptures': 'Creator', 'Modular Buildings': 'Creator' };

function category(name: string) {
  return name.replace(/^[~=_]+/, '').split(' ')[0] || 'Autre';
}

if (isMainThread) {
  fs.mkdirSync(path.join(OUT, 'models'), { recursive: true });
  for (const f of fs.readdirSync(path.join(OUT, 'models'))) if (f.endsWith('.bin')) fs.rmSync(path.join(OUT, 'models', f));
  const themes = new Map(table('themes').map((t) => [t.id, t]));
  const rootTheme = (id: string): string => {
    const t = themes.get(id);
    return !t ? 'Divers' : t.parent_id ? rootTheme(t.parent_id) : (FR[t.name] ?? t.name);
  };
  const sets = new Map(table('sets').map((r) => [r.set_num, { ...r, theme: rootTheme(r.theme_id) } as Record<string, string>]));
  const dirs = [path.join(ROOT, 'models'), path.join(VENDOR, 'omr'), path.join(VENDOR, 'mirror/models')].filter((d) => fs.existsSync(d));
  const taken = new Set<string>();
  const jobs: any[] = [];
  for (const d of dirs) {
    const found = fs.readdirSync(d).filter((f) => /\.(mpd|ldr)$/i.test(f)).map((f) => {
      const m = /^(\d{1,8})(?:-(\d+))?(?=\D)/.exec(f);
      const key = m ? `${m[1]}-${m[2] ?? 1}` : f;
      return { model: path.join(d, f), key, set: sets.get(key), size: fs.statSync(path.join(d, f)).size };
    }).filter((j) => !taken.has(j.key));
    for (const j of found) taken.add(j.key);
    jobs.push(...found);
  }
  jobs.sort((a, b) => b.size - a.size);
  const { files, partFiles } = openLibrary();
  const list = fs.readFileSync(path.join(ROOT, 'scripts/kits.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && l[0] !== '#');
  for (const kit of readKits(list, (r) => files.has(r + '.dat'), parseColors(fs.readFileSync(COLORS, 'utf8')))) jobs.unshift({ kit: { ...kit, theme: sets.get(kit.num)!.theme } });
  for (let i = 0; i < partFiles.length; i += 400) jobs.push({ parts: partFiles.slice(i, i + 400) });

  const models: any[] = [];
  const parts: any[] = [];
  const uses = new Map<string, number>();
  const fits = new Map<string, Float32Array>();
  let next = 0, joined = 0;
  // Premier passage : compter les plans qui utilisent chaque pièce.
  const all = jobs.splice(0);
  jobs.push(...all.filter((j) => j.model).map((j) => ({ scan: j.model })));
  for (const j of all) if (j.kit) for (const r of new Set<string>(j.kit.lines.map((l: any) => l.ref))) uses.set(r, (uses.get(r) ?? 0) + 1);
  const run = () =>
    new Promise<void>((ok, ko) => {
      const w = new Worker(new URL(import.meta.url), { workerData: {} });
      const feed = () => (next < jobs.length ? w.postMessage(jobs[next++]) : (w.postMessage(null), ok()));
      w.on('message', (r) => {
        if (r?.model) models.push(r.model);
        for (const x of r?.uses ?? []) uses.set(x, (uses.get(x) ?? 0) + 1);
        joined += r?.joined ?? 0;
        for (const [k, f] of r?.fits ?? []) fits.set(k, f);
        if (r?.parts) parts.push(...r.parts);
        if (r?.skip) console.log('ignoré :', r.skip);
        feed();
      });
      w.on('error', ko);
      feed();
    });
  const pool = () => Promise.all(Array.from({ length: Math.max(1, Math.min(os.availableParallelism(), 8)) }, run));
  await pool();
  const common = [...uses].filter(([, n]) => n >= COMMON).map(([r]) => r).sort();
  jobs.splice(0, jobs.length, { common }, ...all.map((j) => ({ ...j, common })));
  next = 0;
  await pool();

  models.sort((a, b) => b.pieces - a.pieces || (a.slug < b.slug ? -1 : 1));
  // Pour le catalogue : le plus petit pack qui contient la géométrie de chaque pièce.
  const where = new Map<string, number>();
  for (const [slug, n] of models.reduce((m, x) => m.set(x.slug, (m.get(x.slug) ?? 0) + 1), new Map<string, number>())) if (n > 1) throw new Error(`Nom en double : ${slug}`);
  models.forEach((m, i) => { for (const r of m.refs) where.set(r, i); });
  for (const m of models) delete m.refs;
  // Les thèmes d'un seul plan encombreraient les filtres.
  const per = new Map<string, number>();
  for (const m of models) per.set(m.theme, (per.get(m.theme) ?? 0) + 1);
  for (const m of models) if (per.get(m.theme)! < 3) m.theme = 'Divers';
  parts.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (const p of parts) p.push(where.get(p[0]) ?? -1);
  fs.writeFileSync(path.join(OUT, 'models.json'), '[\n' + models.map((m) => JSON.stringify(m)).join(',\n') + '\n]\n');
  fs.writeFileSync(path.join(OUT, 'parts.bin'), gzipSync(JSON.stringify(parts), { level: 9 }));
  fs.writeFileSync(path.join(OUT, 'fits.bin'), gzipSync(encodeFits(fits), { level: 9 }));
  fs.writeFileSync(path.join(OUT, 'colors.json'), JSON.stringify(parseColors(fs.readFileSync(COLORS, 'utf8'))));
  console.log(`${common.length} pièces communes, ${models.length} plans, ${parts.length} pièces, ${joined} segments de tuyau regroupés`);
} else {
  void workerData;
  const lib = openLibrary();
  let shared = new Set<string>();
  const sent = new Set<string>();
  // On ne republie que ce que la licence autorise explicitement (CC BY).
  const free = (m: Model) => /Redistributable under|CC[ _-]?BY|CC0/i.test(m.license);
  parentPort!.on('message', (job) => {
    if (!job) process.exit(0);
    if (job.scan) {
      const m = parseModel(fs.readFileSync(job.scan, 'utf8'), (n) => lib.files.has(n));
      if (free(m)) joinHoses(m, lib.src);
      parentPort!.postMessage({ uses: free(m) ? [...new Set(m.items.map((i) => i.ref))].filter((r) => !m.inline.has(r + '.dat')) : [] });
      return;
    }
    shared = new Set(job.common);
    if (!job.model && !job.kit && !job.parts) {
      const refs = [...shared].filter((r) => flattenPart(r + '.dat', lib.src).index.length);
      fs.writeFileSync(path.join(OUT, 'common.bin'), gzipSync(encodePack({
        title: '', author: '', theme: '', steps: [], parts: refs.map((ref) => ({ ref, canon: ref, name: '', size: [0, 0, 0] })),
        geoms: refs.map((r) => flattenPart(r + '.dat', lib.src)), items: new Uint32Array(), mats: new Float32Array(),
      }), { level: 9 }));
      parentPort!.postMessage({});
      return;
    }
    parentPort!.postMessage(job.parts ? { parts: bakeParts(job.parts) } : job.kit ? bakeKit(job.kit) : bakeModel(job.model, job.key, job.set));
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

  function bakeModel(file: string, key: string, set?: Record<string, string>) {
    const base = path.basename(file).replace(/\.(mpd|ldr)$/i, '');
    const text = fs.readFileSync(file, 'utf8');
    const m = parseModel(text, (n) => lib.files.has(n));
    if (!free(m)) return { skip: `${base} (licence non précisée)` };
    const joined = joinHoses(m, lib.src);
    const src = (n: string) => m.inline.get(n) ?? lib.src(n);
    const num = /^\d+-\d+$/.test(key) ? key.replace(/-1$/, '') : '';
    const title = set?.name || base.replace(/^\d+(-\d+)?\s*-?\s*/, '').replace(/[_-]+/g, ' ').trim() || m.title;
    return pack(m, src, { num, title, year: set ? +set.year : 0, theme: set?.theme || 'Divers', kit: false }, joined);
  }

  /** Inventaire seul : les pièces sont rangées à plat, une couleur après l'autre. */
  function bakeKit(kit: Kit) {
    const box = new Map<string, ReturnType<typeof bounds>>();
    for (const l of kit.lines) if (!box.has(l.ref)) box.set(l.ref, bounds(flattenPart(l.ref + '.dat', lib.src).pos));
    const size = (l: { ref: string }) => { const b = box.get(l.ref)!; return [b.max[0] - b.min[0] + 12, b.max[2] - b.min[2] + 12]; };
    const lines = kit.lines.filter((l) => Number.isFinite(size(l)[0]));
    const total = new Map<number, number>();
    for (const l of lines) total.set(l.color, (total.get(l.color) ?? 0) + l.qty);
    lines.sort((a, b) => total.get(b.color)! - total.get(a.color)! || a.color - b.color || size(b)[1] - size(a)[1] || size(b)[0] - size(a)[0]);
    const width = Math.sqrt(lines.reduce((s, l) => s + size(l)[0] * size(l)[1] * l.qty, 0)) * 1.35;
    const names = new Map(parseColors(fs.readFileSync(COLORS, 'utf8')).map((c) => [c.code, c.name]));
    const m: Model = { title: kit.title, author: '', license: '', theme: '', steps: [], items: [], inline: new Map() };
    let x = 0, z = 0, row = 0;
    for (const l of lines) {
      const b = box.get(l.ref)!, [w, d] = size(l);
      m.steps.push(names.get(l.color) ?? `Couleur ${l.color}`);
      for (let i = 0; i < l.qty; i++) {
        if (x + w > width && x) { x = 0; z += row; row = 0; }
        m.items.push({ ref: l.ref, color: l.color, step: m.steps.length - 1, m: [x - b.min[0], -b.max[1], z - b.min[2], 1, 0, 0, 0, 1, 0, 0, 0, 1] });
        x += w;
        row = Math.max(row, d);
      }
    }
    return pack(m, lib.src, { num: kit.num.replace(/-1$/, ''), title: kit.title, year: kit.year, theme: kit.theme ?? 'Divers', kit: true, absent: kit.absent });
  }

  function pack(m: Model, src: (n: string) => string | null | undefined, info: { num: string; title: string; year: number; theme: string; kit: boolean; absent?: Kit['absent'] }, joined = 0) {
    const { num, title, theme } = info;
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
      parts.push({ ref: refs[i], canon, name: name.replace(/^[~=_]+/, ''), flex: isFlex(refs[i]) || undefined, size: [0, 1, 2].map((k) => +(b.max[k] - b.min[k]).toFixed(1)) as any });
      return true;
    });
    const items = m.items.filter((i) => keep.has(i.ref));
    const it = new Uint32Array(items.length * 3);
    const mats = new Float32Array(items.length * 12);
    items.forEach((x, i) => {
      it.set([keep.get(x.ref)!, x.color, x.step], i * 3);
      mats.set(x.m, i * 12);
    });
    const slug = slugify((num ? num + '-' : '') + title + (info.kit ? ' kit' : ''));
    const bin = gzipSync(encodePack({ title, author: m.author, theme, steps: m.steps, parts, geoms: kept.map((g, i) => (shared.has(parts[i].ref) && !m.inline.has(parts[i].ref + '.dat') ? null : g)), items: it, mats }), { level: 9 });
    fs.writeFileSync(path.join(OUT, 'models', slug + '.bin'), bin);
    const fits: [string, Float32Array][] = [];
    parts.forEach((p, i) => {
      const own = m.inline.has(p.ref + '.dat');
      const key = own ? `${slug}/${p.ref}` : p.ref;
      if (p.flex || sent.has(key) || (!own && !kept[i].fits?.length)) return;
      sent.add(key);
      fits.push([key, kept[i].fits!]);
    });
    return {
      fits, joined,
      model: {
        slug, num, title, theme, year: info.year, kit: info.kit || undefined, absent: info.absent?.length ? info.absent : undefined, author: m.author.replace(/\s*\[.*/, ''), pieces: items.length,
        refs: parts.map((p) => p.ref), kinds: parts.length, steps: m.steps.length, bytes: bin.length,
        missing: m.items.length - items.length || undefined,
      },
    };
  }
}
