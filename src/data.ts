import { isFlex, joinHoses } from './core/hose.ts';
import { gunzipSync } from 'fflate';
import type { LColor, PartGeom } from './core/ldraw.ts';
import { flattenPart, normName, parseModel, refOf, bounds } from './core/ldraw.ts';
import { attachFits, commonGeoms, decodeFits, decodePack, resolvePack, type PackModel, type PartMeta } from './core/pack.ts';

export interface ModelInfo {
  slug: string; num: string; title: string; theme: string; author: string;
  year: number; kit?: boolean; absent?: { ref: string; qty: number }[];
  missing?: number;
  /** Voir scripts/enrich.ts : couleurs, pièces impossibles (hard) ou délicates (soft) en PLA, grammes de PLA imprimé. */
  colors?: number; hard?: number; soft?: number; grams?: number;
  pieces: number; kinds: number; steps: number; bytes: number;
}
/** référence, nom, catégorie, largeur, hauteur, profondeur (LDU), plan contenant la géométrie */
export type PartRow = [string, string, string, number, number, number, number];

const url = (p: string) => new URL(`data/${p}`, document.baseURI).href;
const get = async (p: string) => {
  const r = await fetch(url(p));
  if (!r.ok) throw new Error(`Fichier introuvable : ${p}`);
  return r;
};
const once = <T>(f: () => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= f().catch((e) => { p = undefined; throw e; }));
};

export const loadModels = once(async () => (await get('models.json')).json() as Promise<ModelInfo[]>);
export const loadColors = once(async () => new Map(((await (await get('colors.json')).json()) as LColor[]).map((c) => [c.code, c])));
export const loadParts = once(async () => JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(await (await get('parts.bin')).arrayBuffer())))) as PartRow[]);
export const thumbUrl = (slug: string) => url(`thumbs/${slug}.webp`);

const bin = async (p: string) => decodePack(gunzipSync(new Uint8Array(await (await get(p)).arrayBuffer())));
/** Géométries partagées par beaucoup de plans : chargées une seule fois. */
const loadCommon = once(async () => commonGeoms(await bin('common.bin')));
const loadFits = once(async () => decodeFits(gunzipSync(new Uint8Array(await (await get('fits.bin')).arrayBuffer()))));
const packs = new Map<string, Promise<PackModel>>();
export function loadPack(slug: string): Promise<PackModel> {
  let p = packs.get(slug);
  if (!p) {
    p = Promise.all([bin(`models/${slug}.bin`), loadCommon(), loadFits()]).then(([f, common, fits]) => attachFits(resolvePack(f, common), slug, fits));
    p.catch(() => packs.delete(slug));
    if (packs.size > 3) packs.delete(packs.keys().next().value!);
    packs.set(slug, p);
  }
  return p;
}

// ------------------------------------------------ bibliothèque en ligne (pièces hors plans)

const REMOTE = 'https://raw.githubusercontent.com/gkjohnson/ldraw-parts-library/master/complete/ldraw/';
const texts = new Map<string, Promise<string | null>>();
function remote(name: string): Promise<string | null> {
  let p = texts.get(name);
  if (!p) {
    const prim = /^(48|8)\//.test(name) || /^(stud|ring|disc|edge|cyl|\d+-\d+|box|rect|t\d|con)/.test(name);
    p = (async () => {
      for (const d of prim ? ['p/', 'parts/'] : ['parts/', 'p/']) {
        const r = await fetch(REMOTE + d + name.split('/').map(encodeURIComponent).join('/'));
        if (r.ok) return r.text();
        if (r.status !== 404) throw new Error(`Bibliothèque en ligne : erreur ${r.status}`);
      }
      return null;
    })();
    p.catch(() => texts.delete(name));
    texts.set(name, p);
  }
  return p;
}
/** Télécharge un fichier et toutes ses dépendances. */
async function closure(names: string[], local: Map<string, string>, onTick?: (n: number) => void) {
  const got = new Map<string, string>(local);
  const seen = new Set<string>();
  const queue = [...names];
  let count = 0;
  const work = async (n: string): Promise<void> => {
    if (seen.has(n)) return;
    seen.add(n);
    const t = local.get(n) ?? (await remote(n));
    onTick?.(++count);
    if (t == null) return;
    got.set(n, t);
    const kids = t.split('\n').filter((l) => /^\s*1\s/.test(l)).map((l) => normName(l.trim().split(/\s+/).slice(14).join(' ')));
    await Promise.all([...new Set(kids)].map(work));
  };
  for (let i = 0; i < queue.length; i += 12) await Promise.all(queue.slice(i, i + 12).map(work));
  return got;
}

const single = new Map<string, Promise<PartGeom>>();
export function loadPartGeom(row: PartRow): Promise<PartGeom> {
  let p = single.get(row[0]);
  if (!p) {
    p = (async () => {
      if (row[6] >= 0) {
        const pack = await loadPack((await loadModels())[row[6]].slug);
        const i = pack.parts.findIndex((m) => m.ref === row[0]);
        if (i >= 0) return pack.geoms[i];
      }
      const files = await closure([row[0] + '.dat'], new Map());
      const g = flattenPart(row[0] + '.dat', (n) => files.get(n));
      if (!g.index.length) throw new Error('Géométrie introuvable en ligne.');
      return g;
    })();
    p.catch(() => single.delete(row[0]));
    single.set(row[0], p);
  }
  return p;
}

/** Ouvre un fichier .mpd / .ldr de l'utilisateur. */
export async function importModel(name: string, text: string, onTick: (n: number) => void): Promise<PackModel> {
  const m = parseModel(text, () => false);
  if (!m.items.length) throw new Error('Aucune pièce trouvée : le fichier doit être au format LDraw (.mpd, .ldr) ou BrickLink Studio (.io).');
  const files = await closure([...new Set(m.items.map((i) => i.ref + '.dat'))], m.inline, onTick);
  joinHoses(m, (n) => files.get(n));
  for (const [n, t] of m.inline) files.set(n, t);
  const refs = [...new Set(m.items.map((i) => i.ref))];
  const keep = new Map<string, number>();
  const parts: PartMeta[] = [];
  const geoms: PartGeom[] = [];
  const titleOf = (n: string) => (files.get(n) ?? '').split('\n')[0].replace(/^\uFEFF?\s*0\s+/, '').replace(/\s+/g, ' ').trim();
  for (const ref of refs) {
    const g = flattenPart(ref + '.dat', (n) => files.get(n));
    if (!g.index.length) continue;
    let t = titleOf(ref + '.dat'), canon = ref;
    const mv = /^~Moved to (\S+)/i.exec(t);
    if (mv) { canon = refOf(mv[1]); t = titleOf(canon + '.dat') || t; }
    const b = bounds(g.pos);
    keep.set(ref, parts.length);
    parts.push({ ref, canon, name: t.replace(/^[~=_]+/, ''), flex: isFlex(ref) || undefined, size: [0, 1, 2].map((k) => +(b.max[k] - b.min[k]).toFixed(1)) as [number, number, number] });
    geoms.push(g);
  }
  const items = m.items.filter((i) => keep.has(i.ref));
  const absent = [...m.items.filter((i) => !keep.has(i.ref)).reduce((c, i) => c.set(i.ref, (c.get(i.ref) ?? 0) + 1), new Map<string, number>())].map(([ref, qty]) => ({ ref, qty }));
  if (!items.length) throw new Error('Aucune des pièces du fichier n’existe dans la bibliothèque.');
  return {
    title: name.replace(/\.(mpd|ldr|io)$/i, ''), author: m.author, theme: '', steps: m.steps, parts, geoms, absent: absent.length ? absent : undefined,
    items: Uint32Array.from(items.flatMap((i) => [keep.get(i.ref)!, i.color, i.step])),
    mats: Float32Array.from(items.flatMap((i) => i.m)),
  };
}
