// Format « pack » : en-tête JSON + tableaux binaires, le tout compressé en gzip.
import { FIT_STRIDE } from './fit.ts';
import type { PartGeom } from './ldraw.ts';

export interface PartMeta {
  ref: string;
  /** Référence actuelle si la pièce a été renumérotée. */
  canon: string;
  name: string;
  /** Tuyau, câble ou ficelle recollé (voir hose.ts) : exclu des planches. */
  flex?: boolean;
  /** Dimensions en LDU : largeur, hauteur, profondeur. */
  size: [number, number, number];
}
export interface PackFile {
  title: string;
  author: string;
  theme: string;
  steps: string[];
  parts: PartMeta[];
  /** Absente (null) si la pièce est dans le fichier commun. */
  geoms: (PartGeom | null)[];
  /** Par instance : indice de pièce, couleur, étape. */
  items: Uint32Array;
  /** Par instance : 12 flottants x y z a…i. */
  mats: Float32Array;
}

/** Pack complet : toutes les géométries sont résolues. */
export interface PackModel extends PackFile {
  geoms: PartGeom[];
  /** Fichier importé : pièces introuvables dans la bibliothèque, laissées de côté. */
  absent?: { ref: string; qty: number }[];
}

/** Complète un pack avec les géométries du fichier commun. */
export function resolvePack(p: PackFile, common: Map<string, PartGeom>): PackModel {
  const geoms = p.geoms.map((g, i) => {
    const r = g ?? common.get(p.parts[i].ref);
    if (!r) throw new Error(`Géométrie manquante : ${p.parts[i].ref}`);
    return r;
  });
  return { ...p, geoms };
}
export const commonGeoms = (p: PackFile) => new Map(p.parts.map((m, i) => [m.ref, p.geoms[i]!]));

/** Range un tableau colonne par colonne : les valeurs semblables se suivent, gzip s'en sert. */
function columns<T extends Uint32Array | Float32Array>(a: T, w: number, back = false): T {
  const out = new (a.constructor as new (n: number) => T)(a.length);
  const n = a.length / w;
  for (let i = 0; i < n; i++) for (let k = 0; k < w; k++) if (back) out[i * w + k] = a[k * n + i]; else out[k * n + i] = a[i * w + k];
  return out;
}

/** Delta (pas de 3) puis séparation octets forts/faibles : gzip compresse bien mieux. */
function squeeze(a: ArrayLike<number>, stride: number): Uint8Array {
  const n = a.length;
  const out = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const d = (a[i] - (i >= stride ? a[i - stride] : 0)) & 0xffff;
    const z = ((d << 1) ^ (d & 0x8000 ? 0xffff : 0)) & 0xffff; // zigzag
    out[i] = z & 255;
    out[n + i] = z >> 8;
  }
  return out;
}
function expand(b: Uint8Array, stride: number): Uint16Array {
  const n = b.length / 2;
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const z = b[i] | (b[n + i] << 8);
    const d = (z >>> 1) ^ (z & 1 ? 0xffff : 0);
    out[i] = d + (i >= stride ? out[i - stride] : 0);
  }
  return out;
}

export function encodePack(m: PackFile): Uint8Array {
  const chunks: Uint8Array[] = [];
  let off = 0;
  const put = (a: ArrayBufferView) => {
    const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const at = off;
    chunks.push(b);
    off += b.length;
    const pad = (4 - (off % 4)) % 4;
    if (pad) chunks.push(new Uint8Array(pad));
    off += pad;
    return at;
  };
  const geoms = m.geoms.map((g) => {
    if (!g) return 0;
    let max = 0;
    for (const v of g.pos) max = Math.max(max, Math.abs(v));
    const scale = max / 32767 || 1;
    const nv = g.pos.length / 3;
    const small = nv < 65536;
    const idx = (a: Uint32Array, stride: number) => put(small ? squeeze(a, stride) : a);
    return {
      s: scale, nv, gr: g.groups.map((x) => [x.color, x.start, x.count]),
      p: put(squeeze(Int16Array.from(g.pos, (v) => Math.round(v / scale)), 3)),
      i: idx(g.index, 1), ni: g.index.length, e: idx(g.edges, 1), ne: g.edges.length,
    };
  });
  const head = {
    title: m.title, author: m.author, theme: m.theme, steps: m.steps, parts: m.parts, geoms,
    n: m.items.length / 3, items: put(columns(m.items, 3)), mats: put(columns(m.mats, 12)),
  };
  const json = new TextEncoder().encode(JSON.stringify(head));
  const jl = Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(4 + jl + off).fill(32, 4, 4 + jl);
  new DataView(out.buffer).setUint32(0, jl, true);
  out.set(json, 4);
  let p = 4 + jl;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

export function decodePack(buf: Uint8Array): PackFile {
  const b = buf.byteOffset % 4 ? buf.slice() : buf;
  const jl = new DataView(b.buffer, b.byteOffset).getUint32(0, true);
  const h = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + jl)));
  const base = b.byteOffset + 4 + jl;
  const geoms: (PartGeom | null)[] = h.geoms.map((g: any) => {
    if (!g) return null;
    const small = g.nv < 65536;
    const idx = (at: number, n: number) =>
      small ? Uint32Array.from(expand(new Uint8Array(b.buffer, base + at, n * 2), 1)) : new Uint32Array(b.buffer, base + at, n);
    return {
      pos: Float32Array.from(new Int16Array(expand(new Uint8Array(b.buffer, base + g.p, g.nv * 6), 3).buffer), (v) => v * g.s),
      index: idx(g.i, g.ni),
      edges: idx(g.e, g.ne),
      groups: g.gr.map(([color, start, count]: number[]) => ({ color, start, count })),
    };
  });
  return {
    title: h.title, author: h.author, theme: h.theme, steps: h.steps, parts: h.parts, geoms,
    items: columns(new Uint32Array(b.buffer, base + h.items, h.n * 3), 3, true),
    mats: columns(new Float32Array(b.buffer, base + h.mats, h.n * 12), 12, true),
  };
}

/** Zones d'emboîtement de toutes les pièces livrées. Clé : référence, ou « plan/référence » si la pièce est propre à un plan. */
export type Fits = Map<string, Float32Array>;
export function encodeFits(fits: Fits): Uint8Array {
  const list = [...fits].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const all = new Float32Array(list.reduce((n, [, f]) => n + f.length, 0));
  let at = 0;
  for (const [, f] of list) { all.set(f, at); at += f.length; }
  const json = new TextEncoder().encode(JSON.stringify(list.map(([k, f]) => [k, f.length / FIT_STRIDE])));
  const jl = Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(4 + jl + all.byteLength).fill(32, 4, 4 + jl);
  new DataView(out.buffer).setUint32(0, jl, true);
  out.set(json, 4);
  out.set(new Uint8Array(columns(all, FIT_STRIDE).buffer), 4 + jl);
  return out;
}
export function decodeFits(buf: Uint8Array): Fits {
  const b = buf.byteOffset % 4 ? buf.slice() : buf;
  const jl = new DataView(b.buffer, b.byteOffset).getUint32(0, true);
  const list: [string, number][] = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + jl)));
  const all = columns(new Float32Array(b.buffer, b.byteOffset + 4 + jl, (b.byteLength - 4 - jl) / 4), FIT_STRIDE, true);
  let at = 0;
  return new Map(list.map(([k, n]) => [k, all.subarray(at, (at += n * FIT_STRIDE))]));
}
/** Rattache les zones aux géométries d'un plan. */
export function attachFits(p: PackModel, slug: string, fits: Fits): PackModel {
  return { ...p, geoms: p.geoms.map((g, i) => ({ ...g, fits: fits.get(`${slug}/${p.parts[i].ref}`) ?? fits.get(p.parts[i].ref) })) };
}
