// Format « pack » : en-tête JSON + tableaux binaires, le tout compressé en gzip.
import type { PartGeom } from './ldraw.ts';

export interface PartMeta {
  ref: string;
  /** Référence actuelle si la pièce a été renumérotée. */
  canon: string;
  name: string;
  /** Dimensions en LDU : largeur, hauteur, profondeur. */
  size: [number, number, number];
}
export interface PackModel {
  title: string;
  author: string;
  theme: string;
  steps: string[];
  parts: PartMeta[];
  geoms: PartGeom[];
  /** Par instance : indice de pièce, couleur, étape. */
  items: Uint32Array;
  /** Par instance : 12 flottants x y z a…i. */
  mats: Float32Array;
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

export function encodePack(m: PackModel): Uint8Array {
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
    n: m.items.length / 3, items: put(m.items), mats: put(m.mats),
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

export function decodePack(buf: Uint8Array): PackModel {
  const b = buf.byteOffset % 4 ? buf.slice() : buf;
  const jl = new DataView(b.buffer, b.byteOffset).getUint32(0, true);
  const h = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + jl)));
  const base = b.byteOffset + 4 + jl;
  const geoms: PartGeom[] = h.geoms.map((g: any) => {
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
    items: new Uint32Array(b.buffer, base + h.items, h.n * 3),
    mats: new Float32Array(b.buffer, base + h.mats, h.n * 12),
  };
}
