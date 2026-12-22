// Briques, plaques et tuiles paramétriques : maillage étanche par construction,
// avec un jeu réglable pour l'impression FDM. Unités : mm, Z vers le haut.
import { ShapeUtils, Vector2 } from 'three';

export interface Mesh {
  pos: Float32Array;
  index: Uint32Array;
}
export interface BrickSpec {
  w: number;
  d: number;
  h: number;
  studs: boolean;
}

export const PITCH = 8;
const STUD_H = 1.7;
const SEG = 48;

/** Reconnaît les pièces qu'on sait régénérer, d'après leur nom LDraw. */
export function brickSpec(name: string): BrickSpec | null {
  const m = /^(Brick|Plate|Tile) (\d+) x (\d+)(?: with Groove| without Groove)?(?: x (\d+))?$/.exec(name.replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const [, kind, a, b, k] = m;
  const h = kind === 'Brick' ? 9.6 * (k ? +k : 1) : 3.2;
  if (kind !== 'Brick' && k) return null;
  return { w: Math.max(+a, +b), d: Math.min(+a, +b), h, studs: kind !== 'Tile' };
}

export function makeBrick({ w, d, h, studs }: BrickSpec, fit = 0.1): Mesh {
  const pos: number[] = [];
  const index: number[] = [];
  const W = w * PITCH, D = d * PITCH;
  const out = 0.1; // jeu extérieur par côté : 15,8 mm pour 2 tenons
  const wall = 1.6 - fit; // la face interne vient au contact des tenons
  const roof = h > 4 ? 1.2 : 1;
  const ceil = h - roof;
  const studR = 2.4 - fit / 2;
  const tubeR = 4 * Math.SQRT2 - 2.4 - fit;
  const boreR = 2.4 + fit / 2;
  const pinR = 1.6 - fit;

  type Ring = Vector2[];
  const rect = (i: number): Ring => [[i, i], [W - i, i], [W - i, D - i], [i, D - i]].map(([x, y]) => new Vector2(x - W / 2, y - D / 2));
  const circle = (cx: number, cy: number, r: number): Ring =>
    Array.from({ length: SEG }, (_, k) => {
      const a = (k / SEG) * Math.PI * 2;
      return new Vector2(cx - W / 2 + Math.cos(a) * r, cy - D / 2 + Math.sin(a) * r);
    });
  const cache = new Map<string, number>();
  const v = (p: Vector2, z: number) => {
    const k = `${p.x.toFixed(4)},${p.y.toFixed(4)},${z.toFixed(4)}`;
    let i = cache.get(k);
    if (i === undefined) {
      i = pos.length / 3;
      pos.push(p.x, p.y, z);
      cache.set(k, i);
    }
    return i;
  };
  /** Face horizontale avec trous. */
  const cap = (contour: Ring, holes: Ring[], z: number, up: boolean) => {
    const all = [contour, ...holes].flat();
    for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) {
      const A = all[a], B = all[b], C = all[c];
      const ccw = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x) > 0;
      const t = [v(A, z), v(B, z), v(C, z)];
      if (ccw !== up) t.reverse();
      index.push(...t);
    }
  };
  /** Paroi verticale ; outward = la matière est à l'intérieur de l'anneau. */
  const side = (r: Ring, z0: number, z1: number, outward: boolean) => {
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const q = [v(a, z0), v(b, z0), v(b, z1), v(a, z1)];
      if (!outward) q.reverse();
      index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    }
  };

  const outer = rect(out), inner = rect(wall);
  const studRings: Ring[] = [];
  if (studs) for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) studRings.push(circle((i + 0.5) * PITCH, (j + 0.5) * PITCH, studR));
  side(outer, 0, h, true);
  cap(outer, studRings, h, true);
  for (const s of studRings) {
    side(s, h, h + STUD_H, true);
    cap(s, [], h + STUD_H, true);
  }
  cap(outer, [inner], 0, false);
  side(inner, 0, ceil, false);
  const posts: Ring[] = [];
  if (d === 1) for (let i = 1; i < w; i++) {
    const p = circle(i * PITCH, PITCH / 2, pinR);
    posts.push(p);
    cap(p, [], 0, false);
  }
  else for (let i = 1; i < w; i++) for (let j = 1; j < d; j++) {
    const t = circle(i * PITCH, j * PITCH, tubeR), b = circle(i * PITCH, j * PITCH, boreR);
    posts.push(t);
    cap(t, [b], 0, false);
    side(b, 0, ceil, false);
    cap(b, [], ceil, false);
  }
  for (const p of posts) side(p, 0, ceil, true);
  cap(inner, posts, ceil, false);
  return { pos: new Float32Array(pos), index: new Uint32Array(index) };
}
