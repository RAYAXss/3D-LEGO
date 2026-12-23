// Jeu d'emboîtement des pièces LDraw. Les surfaces qui s'emboîtent (tenons, tubes, trous, tiges, axes)
// viennent de primitives nommées : on les repère à l'aplatissement, puis on déplace leurs sommets
// d'une fraction du jeu. La topologie ne change pas : un maillage fermé reste fermé.
import type { Mat } from './ldraw.ts';

/** Même jeu que les briques paramétriques (voir brick.ts). */
export const FIT = { solid: 1, hole: 2, tube: 3, post: 4, axle: 5, axleHole: 6 } as const;
/** Par zone : type, rayon, origine xyz, axe×longueur xyz, direction u xyz (axes en croix). En LDU, repère LDraw. */
export const FIT_STRIDE = 11;

type V = [number, number, number];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mad = (a: V, b: V, k: number): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const near = (a: number, b: number, e = 0.02) => Math.abs(a - b) < e;

interface Zone { hole: boolean; r: number; dir: V; foot: V; u: V; spans: [number, number][]; sectors: number; stud: '' | '3' | '4' }

const CYL = /(?:^|\/)(\d+)-(\d+)cyl(?:[ioc]\d?|s2?)\.dat$/;
export const isAxle = (file: string) => /^(?:p\/)?(?:48\/|8\/)?ax(?:le|l\d)(?!beam|connect|cap)/.test(file);

export class FitFinder {
  cyl = new Map<string, Zone>();
  axles = new Map<string, Zone & { score: number }>();

  private frame(m: Mat) {
    const X: V = [m[3], m[6], m[9]], Y: V = [m[4], m[7], m[10]], Z: V = [m[5], m[8], m[11]];
    const rx = Math.hypot(...X), h = Math.hypot(...Y), rz = Math.hypot(...Z);
    if (!h || !near(rx, rz) || Math.abs(dot(X, Y)) > 0.01 * rx * h || Math.abs(dot(X, Z)) > 0.01 * rx * rz || Math.abs(dot(Y, Z)) > 0.01 * rz * h) return null;
    let dir = Y.map((v) => v / h) as V;
    const lead = dir.find((v) => Math.abs(v) > 1e-3)!;
    if (lead < 0) dir = dir.map((v) => -v) as V;
    const o: V = [m[0], m[1], m[2]];
    const t = dot(o, dir), e = t + dot(Y, dir);
    return { X, Z, r: rx, dir, foot: mad(o, dir, -t), span: [Math.min(t, e), Math.max(t, e)] as [number, number] };
  }

  cylinder(file: string, m: Mat, hole: boolean, stud: Zone['stud']) {
    const c = CYL.exec(file);
    const f = c && this.frame(m);
    if (!f || ![4, 6, 6.5, 8].some((r) => near(r, f.r))) return;
    const key = [hole ? 'h' : 's', f.r.toFixed(1), ...f.dir.map((v) => Math.round(v * 200)), ...f.foot.map((v) => Math.round(v * 20))].join();
    let z = this.cyl.get(key);
    if (!z) this.cyl.set(key, (z = { hole, r: f.r, dir: f.dir, foot: f.foot, u: [0, 0, 0], spans: [], sectors: 0, stud: '' }));
    z.spans.push(f.span);
    if (stud) z.stud = stud;
    // Secteurs de 22,5° couverts, pour écarter les simples arrondis d'angle.
    const a: V = Math.abs(f.dir[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    const b1 = cross(f.dir, a), b2 = cross(f.dir, b1);
    const turn = +c![1] / +c![2], n = Math.max(1, Math.round(turn * 32));
    for (let i = 0; i < n; i++) {
      const w = ((i + 0.5) / n) * turn * Math.PI * 2;
      const p = f.X.map((v, k) => v * Math.cos(w) + f.Z[k] * Math.sin(w)) as V;
      const s = Math.floor(((Math.atan2(dot(p, b2), dot(p, b1)) / (Math.PI * 2) + 1) * 16) % 16);
      z.sectors |= 1 << s;
    }
  }

  /** Axe en croix ; `tris` = sommets (xyz × 3) des facettes émises, pour savoir si c'est un axe ou un trou. */
  axle(m: Mat, tris: number[]) {
    const f = this.frame(m);
    if (!f || !near(f.r, 1) || !tris.length) return;
    const u = f.X, v = f.Z;
    let score = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < tris.length; i += 9) {
      const p = [0, 3, 6].map((k) => mad(tris.slice(i + k, i + k + 3) as V, f.foot, -1));
      for (const q of p) { lo = Math.min(lo, dot(q, f.dir)); hi = Math.max(hi, dot(q, f.dir)); }
      const n = cross(mad(p[1], p[0], -1), mad(p[2], p[0], -1));
      if (Math.abs(dot(n, f.dir)) > 0.3 * Math.hypot(...n)) continue;
      const c = mad(mad(p[0], p[1], 1), p[2], 1);
      score += dot(n, u) * Math.sign(Math.round(dot(c, u))) + dot(n, v) * Math.sign(Math.round(dot(c, v)));
    }
    if (hi - lo < 1e-3) return;
    const key = [...f.dir.map((x) => Math.round(x * 200)), ...f.foot.map((x) => Math.round(x * 20))].join();
    let z = this.axles.get(key);
    if (!z) this.axles.set(key, (z = { hole: false, r: 6, dir: f.dir, foot: f.foot, u, spans: [], sectors: 0, stud: '', score: 0 }));
    z.spans.push([lo, hi]);
    z.score += score;
  }

  result(): Float32Array {
    const out: number[] = [];
    const emit = (kind: number, z: Zone) => {
      const s = [...z.spans].sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < s.length; ) {
        const [lo] = s[i];
        let hi = s[i][1];
        for (i++; i < s.length && s[i][0] <= hi + 0.05; i++) hi = Math.max(hi, s[i][1]);
        out.push(...[kind, z.r, ...mad(z.foot, z.dir, lo), ...z.dir.map((v) => v * (hi - lo)), ...z.u].map((v) => Math.round(v * 1000) / 1000));
      }
    };
    const full = [...this.cyl.values()].filter((z) => z.sectors.toString(2).replace(/0/g, '').length >= 8);
    const mate = (z: Zone, r: number, hole: boolean) => full.some((o) => o.hole === hole && near(o.r, r) && near(Math.abs(dot(o.dir, z.dir)), 1, 1e-3) && Math.hypot(...mad(o.foot, z.foot, -1)) < 0.05);
    const post = (z: Zone) => [...this.cyl.values()].some((o) => o.stud === '3' && Math.hypot(...mad(o.foot, z.foot, -1)) < 0.05);
    // Les trous d'abord : un sommet partagé par deux zones suit la première.
    for (const z of this.axles.values()) if (z.score) emit(z.score > 0 ? FIT.axle : FIT.axleHole, z);
    for (const z of full) if (z.hole && (near(z.r, 4) || near(z.r, 6) || (near(z.r, 8) && mate(z, 6, true)))) emit(FIT.hole, z);
    for (const z of full) {
      if (z.hole) continue;
      const upright = Math.abs(z.dir[1]) > 0.999;
      if (near(z.r, 4)) emit(upright && post(z) ? FIT.post : FIT.solid, z);
      else if (near(z.r, 6)) emit(FIT.solid, z);
      else if (near(z.r, 6.5)) { if (mate(z, 6, false)) emit(FIT.solid, z); }
      else if (upright && mate(z, 6, true)) emit(FIT.tube, z);
      else if (mate(z, 6, false)) emit(FIT.solid, z); // collerette de goupille
    }
    return new Float32Array(out);
  }
}

const LDU = 0.4;
/** Variation de rayon (mm) d'une zone pour un jeu donné : mêmes cotes que brick.ts. */
export function growth(kind: number, fit: number): number {
  switch (kind) {
    case FIT.hole: case FIT.axleHole: return fit / 2;
    case FIT.tube: return 4 * Math.SQRT2 - 2.4 - 3.2 - fit;
    case FIT.post: return -fit;
    default: return -fit / 2;
  }
}

/** Applique le jeu à un maillage en mm (Z vers le haut). Renvoie le nombre de zones qui ont trouvé leurs sommets. */
export function applyFit(pos: Float32Array, zones: Float32Array, fit: number): number {
  const n = pos.length / 3;
  const moved = new Uint8Array(n);
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => pos[a * 3] - pos[b * 3]);
  const xs = Float32Array.from(order, (i) => pos[i * 3]);
  const conv = (a: number): V => [zones[a] * LDU, zones[a + 2] * LDU, -zones[a + 1] * LDU];
  const next: [number, V][] = [];
  let hits = 0;
  for (let z = 0; z < zones.length; z += FIT_STRIDE) {
    const kind = zones[z], r = zones[z + 1] * LDU;
    const o = conv(z + 2), ax = conv(z + 5);
    const h = Math.hypot(...ax), dir = ax.map((v) => v / h) as V;
    const cross_ = kind === FIT.axle || kind === FIT.axleHole;
    const u = cross_ ? (conv(z + 8).map((v) => v / LDU) as V) : dir, w = cross(dir, u);
    const d = growth(kind, fit);
    const lo = Math.min(o[0], o[0] + ax[0]) - r - 0.05, hi = Math.max(o[0], o[0] + ax[0]) + r + 0.05;
    let i = 0, j = n;
    while (i < j) { const q = (i + j) >> 1; if (xs[q] < lo) i = q + 1; else j = q; }
    let any = false;
    for (; i < n && xs[i] <= hi; i++) {
      const v = order[i];
      if (moved[v]) continue;
      const p: V = [pos[v * 3] - o[0], pos[v * 3 + 1] - o[1], pos[v * 3 + 2] - o[2]];
      const t = dot(p, dir);
      if (t < -0.015 || t > h + 0.015) continue;
      const q = mad(p, dir, -t), rho = Math.hypot(...q);
      let to: V;
      if (cross_) {
        if (rho > r + 0.06) continue;
        // Décale d'autant chaque flanc et chaque bout de la croix.
        const a = dot(q, u), b = dot(q, w);
        const sa = Math.abs(a) > 0.6 ? Math.sign(a) * d : 0, sb = Math.abs(b) > 0.6 ? Math.sign(b) * d : 0;
        if (!sa && !sb) continue;
        to = mad(mad([0, 0, 0], u, sa), w, sb);
      } else {
        // Les sommets ajoutés sur une corde sont un peu en deçà du rayon.
        if (rho > r + 0.012 || rho < r * 0.98 - 0.012) continue;
        to = mad([0, 0, 0], q, d / r);
      }
      any = true;
      moved[v] = 1;
      next.push([v, to]);
    }
    if (any) hits++;
  }
  for (const [v, t] of next) for (let k = 0; k < 3; k++) pos[v * 3 + k] += t[k];
  return hits;
}
