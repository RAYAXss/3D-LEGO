// Referme les maillages LDraw : soudure, résolution des jonctions en T, bouchage des trous.
// Le bord orienté d'un maillage est toujours une somme de boucles ; les boucher toutes
// donne donc un volume fermé, tranchable sans ambiguïté.
import { ShapeUtils, Vector2 } from 'three';
import type { Mesh } from './brick.ts';

const WELD = 0.01; // mm
const SNAP = 0.03; // mm : distance d'un sommet à l'arête qu'il devrait couper

export interface SolidReport {
  mesh: Mesh;
  /** Arêtes encore ouvertes (0 = fermé). */
  open: number;
  /** Erreur de volume estimée (mm³) due aux bouchons non plans. */
  rough: number;
}

export function solidify(m: Mesh): SolidReport {
  const pos: number[] = [];
  const remap = new Uint32Array(m.pos.length / 3);
  const grid = new Map<string, number[]>();
  for (let i = 0; i < remap.length; i++) {
    const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2];
    const g = [x, y, z].map((v) => Math.floor(v / WELD));
    let hit = -1;
    for (let k = 0; k < 27 && hit < 0; k++)
      for (const j of grid.get(`${g[0] + (k % 3) - 1},${g[1] + (((k / 3) | 0) % 3) - 1},${g[2] + ((k / 9) | 0) - 1}`) ?? [])
        if (Math.hypot(pos[j * 3] - x, pos[j * 3 + 1] - y, pos[j * 3 + 2] - z) < WELD) { hit = j; break; }
    if (hit < 0) {
      hit = pos.length / 3;
      pos.push(x, y, z);
      const k = g.join();
      const c = grid.get(k);
      if (c) c.push(hit);
      else grid.set(k, [hit]);
    }
    remap[i] = hit;
  }
  let tris: number[][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < m.index.length; i += 3) {
    const t = [remap[m.index[i]], remap[m.index[i + 1]], remap[m.index[i + 2]]];
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    const r = t.indexOf(Math.min(...t));
    const k = `${t[r]},${t[(r + 1) % 3]},${t[(r + 2) % 3]}`;
    if (seen.has(k)) continue; // facette en double
    seen.add(k);
    tris.push(t);
  }

  const at = (i: number) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  /** Demi-arêtes sans vis-à-vis : clé « a_b » → multiplicité. */
  const border = () => {
    const net = new Map<string, number>();
    for (const t of tris)
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        net.set(key, (net.get(key) ?? 0) + (a < b ? 1 : -1));
      }
    for (const [k, n] of net) if (!n) net.delete(k);
    return net;
  };

  const splitT = () => {
    for (let pass = 0; pass < 6; pass++) {
      const net = border();
      if (!net.size) return;
      const edges = [...net.keys()].map((k) => k.split('_').map(Number));
      const vs = [...new Set(edges.flat())].sort((a, b) => pos[a * 3] - pos[b * 3]);
      const xs = vs.map((v) => pos[v * 3]);
      const cut = new Map<string, number[]>();
      for (const [a, b] of edges) {
        const A = at(a), B = at(b);
        const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
        const L = Math.hypot(d[0], d[1], d[2]);
        const lo = Math.min(A[0], B[0]) - SNAP, hi = Math.max(A[0], B[0]) + SNAP;
        let i = 0, j = xs.length;
        while (i < j) { const q = (i + j) >> 1; if (xs[q] < lo) i = q + 1; else j = q; }
        const found: [number, number][] = [];
        for (; i < vs.length && xs[i] <= hi; i++) {
          const v = vs[i];
          if (v === a || v === b) continue;
          const P = at(v);
          const s = ((P[0] - A[0]) * d[0] + (P[1] - A[1]) * d[1] + (P[2] - A[2]) * d[2]) / L;
          if (s < WELD || s > L - WELD) continue;
          if (Math.hypot(P[0] - A[0] - (d[0] * s) / L, P[1] - A[1] - (d[1] * s) / L, P[2] - A[2] - (d[2] * s) / L) < SNAP) found.push([s, v]);
        }
        if (found.length) cut.set(`${a}_${b}`, found.sort((p, q) => p[0] - q[0]).map((f) => f[1]));
      }
      if (!cut.size) return;
      const next: number[][] = [];
      for (const t of tris) {
        let done = false;
        for (let k = 0; k < 3 && !done; k++) {
          const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
          let pts = cut.get(a < b ? `${a}_${b}` : `${b}_${a}`);
          if (!pts || pts.includes(c)) continue;
          if (a > b) pts = [...pts].reverse();
          const chain = [a, ...pts, b];
          for (let i = 0; i + 1 < chain.length; i++) next.push([chain[i], chain[i + 1], c]);
          done = true;
        }
        if (!done) next.push(t);
      }
      if (next.length > 400000 || next.length === tris.length) return;
      tris = next;
    }
  };

  let rough = 0;
  const area = (t: number[]) => {
    const [A, B, C] = t.map(at);
    const u = B.map((v, i) => v - A[i]), w = C.map((v, i) => v - A[i]);
    return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
  };
  /** Indice d'enroulement généralisé au centre du bouchon, sur le maillage d'origine. */
  const buried = (t: number[]) => {
    const c = [0, 1, 2].map((k) => (pos[t[0] * 3 + k] + pos[t[1] * 3 + k] + pos[t[2] * 3 + k]) / 3);
    let w = 0;
    const p = m.pos;
    for (let i = 0; i < m.index.length; i += 3) {
      const v = [0, 1, 2].map((k) => { const j = m.index[i + k] * 3; return [p[j] - c[0], p[j + 1] - c[1], p[j + 2] - c[2]]; });
      const [a, b, d] = v, [la, lb, ld] = v.map((q) => Math.hypot(q[0], q[1], q[2]));
      const dt = a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
      const dot = (q: number[], r: number[]) => q[0] * r[0] + q[1] * r[1] + q[2] * r[2];
      w += 2 * Math.atan2(dt, la * lb * ld + dot(a, b) * ld + dot(b, d) * la + dot(d, a) * lb);
    }
    return Math.abs(w) / (4 * Math.PI) > 0.6;
  };
  const capHoles = () => {
    const out = new Map<number, number[]>();
    for (const [k, n] of border()) {
      const [a, b] = k.split('_').map(Number);
      // Le bouchon parcourt l'arête en sens inverse du triangle existant.
      const [from, to] = n > 0 ? [b, a] : [a, b];
      for (let i = 0; i < Math.abs(n); i++) out.set(from, [...(out.get(from) ?? []), to]);
    }
    for (const start of [...out.keys()]) {
      while (out.get(start)?.length) {
        const path = [start];
        const where = new Map([[start, 0]]);
        for (let cur = start; ; ) {
          const to = out.get(cur)?.pop();
          if (to === undefined) break;
          const s = where.get(to);
          if (s !== undefined) {
            fill(path.splice(s)); // boucle simple détachée du chemin
            for (const [v, i] of where) if (i > s) where.delete(v);
            path.push(to);
            if (!s && !out.get(to)?.length) break;
          } else {
            where.set(to, path.length);
            path.push(to);
          }
          cur = to;
        }
      }
    }
  };
  const fill = (loop: number[]) => {
    if (loop.length < 3) return;
    const P = loop.map(at);
    const n = [0, 0, 0], c = [0, 0, 0];
    P.forEach((p, i) => {
      const q = P[(i + 1) % P.length];
      n[0] += (p[1] - q[1]) * (p[2] + q[2]);
      n[1] += (p[2] - q[2]) * (p[0] + q[0]);
      n[2] += (p[0] - q[0]) * (p[1] + q[1]);
      for (let k = 0; k < 3; k++) c[k] += p[k] / P.length;
    });
    const L = Math.hypot(n[0], n[1], n[2]);
    if (L < 1e-6) {
      for (let i = 1; i + 1 < loop.length; i++) tris.push([loop[0], loop[i], loop[i + 1]]);
      return;
    }
    const N = n.map((v) => v / L);
    const dev = Math.max(...P.map((p) => Math.abs((p[0] - c[0]) * N[0] + (p[1] - c[1]) * N[1] + (p[2] - c[2]) * N[2])));
    // Un écart de volume infime ne mérite pas de test ; sinon la plus grande facette décide pour le bouchon.
    const loose = dev > 0.1 && L * dev > 0.02;
    const patch: number[][] = [];
    const u = Math.abs(N[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    const k = u[0] * N[0] + u[1] * N[1] + u[2] * N[2];
    let U = u.map((v, i) => v - k * N[i]);
    const ul = Math.hypot(U[0], U[1], U[2]);
    U = U.map((v) => v / ul);
    const V = [N[1] * U[2] - N[2] * U[1], N[2] * U[0] - N[0] * U[2], N[0] * U[1] - N[1] * U[0]];
    const flat = P.map((p) => new Vector2(p[0] * U[0] + p[1] * U[1] + p[2] * U[2], p[0] * V[0] + p[1] * V[1] + p[2] * V[2]));
    for (const [a, b, d] of ShapeUtils.triangulateShape(flat, [])) {
      const ccw = (flat[b].x - flat[a].x) * (flat[d].y - flat[a].y) - (flat[b].y - flat[a].y) * (flat[d].x - flat[a].x) >= 0;
      const t = ccw ? [loop[a], loop[b], loop[d]] : [loop[a], loop[d], loop[b]];
      tris.push(t);
      patch.push(t);
    }
    if (!loose || !patch.length) return;
    const areas = patch.map(area);
    // Un bouchon noyé dans la matière ne change pas la forme de la pièce.
    if (!buried(patch[areas.indexOf(Math.max(...areas))])) rough += (areas.reduce((x, y) => x + y, 0) * dev) / 3;
  };

  splitT();
  for (let i = 0; i < 4 && border().size; i++) {
    capHoles();
    splitT();
  }
  // Deux facettes dos à dos sur les mêmes sommets n'enferment rien : on retire la paire.
  const faces = new Map<string, { t: number[]; odd: boolean }[]>();
  for (const t of tris) {
    const key = [...t].sort((a, b) => a - b);
    const r = t.indexOf(key[0]);
    const odd = t[(r + 1) % 3] !== key[1];
    const l = faces.get(key.join()) ?? [];
    const k = l.findIndex((f) => f.odd !== odd);
    if (k >= 0) l.splice(k, 1);
    else l.push({ t, odd });
    faces.set(key.join(), l);
  }
  tris = [...faces.values()].flatMap((l) => l.map((f) => f.t));
  const open = border().size;
  const flat = tris.flat();
  return { mesh: { pos: new Float32Array(pos), index: new Uint32Array(flat) }, open, rough };
}
