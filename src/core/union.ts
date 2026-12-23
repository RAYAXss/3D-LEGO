// Une pièce LDraw refermée est souvent faite de plusieurs coques qui se touchent (corps, tenons, tubes) :
// leurs arêtes communes portent quatre facettes, ce que les slicers signalent comme « non-manifold ».
// On sépare d'abord les coques arête par arête, puis la bibliothèque Manifold en fait l'union exacte.
import type { Mesh } from './brick.ts';

type Wasm = Awaited<ReturnType<typeof import('manifold-3d').default>>;
let wasm: Wasm | null = null;

/** À appeler une fois avant `preparePart` ; sans elle, les coques restent séparées. */
export async function initUnion(wasmUrl?: string) {
  if (wasm) return;
  // Chargée à la demande : la bibliothèque ne pèse rien tant qu'on ne prépare pas d'impression.
  const { default: Module } = await import('manifold-3d');
  const w = await Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
  w.setup();
  wasm = w;
}

/**
 * Apparie les demi-arêtes d'une arête partagée par plus de deux facettes : chaque facette va avec
 * la plus proche du côté de la matière. Renvoie, pour chaque facette, le numéro de sa coque.
 */
function shells(pos: Float32Array, index: Uint32Array) {
  const nt = index.length / 3;
  const half = new Map<string, number[]>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const key = `${index[t * 3 + k]}_${index[t * 3 + ((k + 1) % 3)]}`;
      const l = half.get(key);
      if (l) l.push(t);
      else half.set(key, [t]);
    }
  const parent = Int32Array.from({ length: nt }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  const join = (a: number, b: number) => { parent[find(a)] = find(b); };
  let open = 0;
  for (const [key, fwd] of half) {
    const [a, b] = key.split('_').map(Number);
    if (a > b) continue;
    const back = half.get(`${b}_${a}`) ?? [];
    if (fwd.length !== back.length) { open++; continue; }
    if (fwd.length === 1) { join(fwd[0], back[0]); continue; }
    // Angle de chaque facette autour de l'arête a→b ; la matière d'une facette a→b est du côté des angles décroissants.
    const A = [pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2]];
    const e = [pos[b * 3] - A[0], pos[b * 3 + 1] - A[1], pos[b * 3 + 2] - A[2]];
    const el = Math.hypot(e[0], e[1], e[2]) || 1;
    e.forEach((_, i) => (e[i] /= el));
    const r = Math.abs(e[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const d = r[0] * e[0] + r[1] * e[1] + r[2] * e[2];
    const u = r.map((x, i) => x - d * e[i]);
    const ul = Math.hypot(u[0], u[1], u[2]);
    u.forEach((_, i) => (u[i] /= ul));
    const v = [e[1] * u[2] - e[2] * u[1], e[2] * u[0] - e[0] * u[2], e[0] * u[1] - e[1] * u[0]];
    const angle = (t: number) => {
      let c = 0;
      for (let k = 0; k < 3; k++) if (index[t * 3 + k] !== a && index[t * 3 + k] !== b) c = index[t * 3 + k];
      const w = [pos[c * 3] - A[0], pos[c * 3 + 1] - A[1], pos[c * 3 + 2] - A[2]];
      return Math.atan2(w[0] * v[0] + w[1] * v[1] + w[2] * v[2], w[0] * u[0] + w[1] * u[1] + w[2] * u[2]);
    };
    const pairs: [number, number, number][] = [];
    for (const f of fwd) for (const g of back) {
      let gap = angle(f) - angle(g);
      while (gap <= 0) gap += 2 * Math.PI;
      pairs.push([gap, f, g]);
    }
    pairs.sort((x, y) => x[0] - y[0]);
    const used = new Set<number>();
    for (const [, f, g] of pairs) if (!used.has(f) && !used.has(g)) { used.add(f); used.add(g); join(f, g); }
  }
  return { of: Int32Array.from({ length: nt }, (_, t) => find(t)), open };
}

/** Une seule coque fermée et 2-variétée, ou `null` si le maillage ne s'y prête pas (il reste alors tel quel). */
export function unionShells(m: Mesh): Mesh | null {
  if (!wasm) return null;
  const { of, open } = shells(m.pos, m.index);
  if (open) return null;
  const groups = new Map<number, number[]>();
  of.forEach((s, t) => { const l = groups.get(s); if (l) l.push(t); else groups.set(s, [t]); });
  const solids: InstanceType<Wasm['Manifold']>[] = [];
  try {
    for (const tris of groups.values()) {
      const map = new Map<number, number>();
      const vp: number[] = [];
      const tv = new Uint32Array(tris.length * 3);
      tris.forEach((t, i) => {
        for (let k = 0; k < 3; k++) {
          const o = m.index[t * 3 + k];
          let n = map.get(o);
          if (n === undefined) { map.set(o, (n = map.size)); vp.push(m.pos[o * 3], m.pos[o * 3 + 1], m.pos[o * 3 + 2]); }
          tv[i * 3 + k] = n;
        }
      });
      const s = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(vp), triVerts: tv }));
      if (!s.isEmpty()) solids.push(s);
      else s.delete();
    }
    if (!solids.length) return null;
    const all = solids.length > 1 ? wasm.Manifold.union(solids) : solids[0];
    const out = all.getMesh();
    if (all !== solids[0]) all.delete();
    const np = out.numProp, nv = out.vertProperties.length / np;
    const pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) pos.set(out.vertProperties.subarray(i * np, i * np + 3), i * 3);
    return { pos, index: Uint32Array.from(out.triVerts) };
  } catch {
    return null;
  } finally {
    for (const s of solids) s.delete();
  }
}
