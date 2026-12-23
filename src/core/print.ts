// Du modèle LDraw au plateau : conversion en mm, orientation, contrôle, mise en planches.
import type { PartGeom } from './ldraw.ts';
import { bounds } from './ldraw.ts';
import { brickSpec, makeBrick, type Mesh } from './brick.ts';
import { applyFit } from './fit.ts';
import { solidify } from './solidify.ts';

export const LDU = 0.4;
export const PLA_DENSITY = 1.24; // g/cm³

export const BEDS = [
  { id: 'a1mini', name: 'A1 mini', w: 180, d: 180, h: 180 },
  { id: '256', name: 'A1, P1P, P1S, X1C', w: 256, d: 256, h: 250 },
  { id: 'h2d', name: 'H2D (une buse)', w: 325, d: 320, h: 320 },
];

export type Quality = 'parametrique' | 'tranchable' | 'a-verifier';
export interface PrintPart {
  mesh: Mesh;
  quality: Quality;
  /** Le jeu d'emboîtement est dans la géométrie. */
  fitted: boolean;
  /** Encombrement sur le plateau (mm). */
  size: [number, number, number];
  grams: number;
  advice: string;
}

/** Tiges simples : debout, elles casseraient entre deux couches. */
const ROD = /^(Technic Axle|Bar) +[\d.]+L?\b(?!.*(Stop|Stud|Handle|Ring|Pin|Clip|Hollow))/i;

/** Conseils matière : tout n'est pas raisonnable en PLA. */
export function materialAdvice(name: string): string {
  if (/^(Tyre|Tire)\b/i.test(name)) return 'Pneu : à imprimer en TPU.';
  if (/String|Hose|Flexible|Rubber|Chain Link/i.test(name)) return 'Pièce souple : TPU, ou pièce d’origine.';
  if (/Electric|Motor|Battery|Magnet|Pneumatic|Sound|Light Brick/i.test(name)) return 'Pièce fonctionnelle : prévoir l’original.';
  if (/Sticker|Cloth|Sail|Cape|Flag.*Cloth/i.test(name)) return 'Autocollant ou tissu : non imprimable.';
  if (/^Minifig/i.test(name)) return 'Petite pièce articulée : buse de 0,2 mm conseillée.';
  if (ROD.test(name)) return 'Tige posée couchée pour ne pas casser entre deux couches : ajouter une bordure, 100 % de remplissage.';
  if (/^Technic Pin/i.test(name)) return 'Goupille posée debout, sans support : ajouter une bordure, 100 % de remplissage. En PETG, elle résiste mieux.';
  if (/^Technic (Axle|Bush)|^Bar\b|Antenna|Lever/i.test(name)) return 'Pièce fine : 100 % de remplissage.';
  if (/^Baseplate/i.test(name)) return 'Très fine et large : surveiller le décollement.';
  return '';
}

const area2 = (p: ArrayLike<number>, a: number, b: number, c: number) => {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
};

// Rotations propres amenant chacune des 6 faces vers le bas.
const ORIENT: ((x: number, y: number, z: number) => [number, number, number])[] = [
  (x, y, z) => [x, y, z],
  (x, y, z) => [x, -y, -z],
  (x, y, z) => [x, -z, y],
  (x, y, z) => [x, z, -y],
  (x, y, z) => [z, y, -x],
  (x, y, z) => [-z, y, x],
];

/** Pièces plus solides couchées, sans sens de pose naturel. */
const LAY_DOWN = /^(Technic (Pin|Axle|Bush|Beam|Connector|Cross|Angle|Link)|Bar\b|Antenna|Lever|Minifig|Wheel|Tyre|Chain|Hinge|Arm\b)/i;

/** Choisit la face posée : le moins de surplomb, le plus de contact. Position d'origine à égalité. */
function orient(m: Mesh, free: boolean, rod = false): Mesh {
  let best = 0, bestCost = Infinity;
  const p = m.pos;
  const b0 = bounds(p);
  const total = 2 * ((b0.max[0] - b0.min[0]) * (b0.max[1] - b0.min[1]) + (b0.max[0] - b0.min[0]) * (b0.max[2] - b0.min[2]) + (b0.max[1] - b0.min[1]) * (b0.max[2] - b0.min[2]));
  for (let o = 0; o < 6; o++) {
    const f = ORIENT[o];
    let zmin = Infinity, zmax = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const z = f(p[i], p[i + 1], p[i + 2])[2];
      zmin = Math.min(zmin, z);
      zmax = Math.max(zmax, z);
    }
    if (rod && zmax - zmin > 0.6 * Math.max(...b0.max.map((v, i) => v - b0.min[i]))) continue;
    let over = 0, contact = 0;
    for (let i = 0; i < m.index.length; i += 3) {
      const [a, b, c] = [m.index[i], m.index[i + 1], m.index[i + 2]];
      const n = area2(p, a, b, c);
      const nz = f(n[0], n[1], n[2])[2];
      const len = Math.hypot(n[0], n[1], n[2]);
      if (!len || nz > -0.71 * len) continue;
      const za = f(p[a * 3], p[a * 3 + 1], p[a * 3 + 2])[2] - zmin;
      if (za < 0.05 && nz < -0.99 * len) contact += len / 2;
      else over += len / 2;
    }
    const cost = over - contact + (zmax - zmin) * 0.5 + (o ? total * 0.04 : 0);
    // Tenons en haut par défaut ; on ne bascule que les pièces sans vraie base.
    if (!o && !free && contact > 0.08 * (b0.max[0] - b0.min[0]) * (b0.max[1] - b0.min[1])) return m;
    if (cost < bestCost - 1e-6) {
      bestCost = cost;
      best = o;
    }
  }
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) out.set(ORIENT[best](p[i], p[i + 1], p[i + 2]), i);
  return { pos: out, index: m.index };
}

/** Centre en XY, pose sur Z = 0, met le grand côté selon X. */
function settle(m: Mesh): { mesh: Mesh; size: [number, number, number] } {
  let b = bounds(m.pos);
  const pos = new Float32Array(m.pos);
  if (b.max[1] - b.min[1] > b.max[0] - b.min[0] + 1e-3) {
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      pos[i] = -pos[i + 1];
      pos[i + 1] = x;
    }
    b = bounds(pos);
  }
  const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] -= cx;
    pos[i + 1] -= cy;
    pos[i + 2] -= b.min[2];
  }
  return { mesh: { pos, index: m.index }, size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] };
}

const CLOSE = 0.049; // « slice gap closing radius » par défaut de Bambu Studio

function cluster(pts: number[], eps: number) {
  const grid = new Map<string, { x: number; y: number; n: number }[]>();
  const all: { x: number; y: number; n: number }[] = [];
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    const gx = Math.floor(x / eps), gy = Math.floor(y / eps);
    let hit: { x: number; y: number; n: number } | undefined;
    let best = eps;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const q of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
        const d = Math.hypot(q.x - x, q.y - y);
        if (d < best) { best = d; hit = q; }
      }
    if (hit) hit.n++;
    else {
      const q = { x, y, n: 1 };
      all.push(q);
      const k = `${gx},${gy}`;
      const c = grid.get(k);
      if (c) c.push(q);
      else grid.set(k, [q]);
    }
  }
  return all;
}

/**
 * Tranche le maillage comme le ferait un slicer et mesure les contours non refermés.
 * Renvoie la part d'extrémités libres (0 = toutes les couches se ferment).
 */
export function openRatio(m: Mesh, layers = 24): number {
  const { min, max } = bounds(m.pos);
  const p = m.pos;
  let open = 0, total = 0;
  for (let l = 0; l < layers; l++) {
    const z = min[2] + ((l + 0.4871) / layers) * (max[2] - min[2]);
    const ends: number[] = [];
    for (let i = 0; i < m.index.length; i += 3) {
      const t = [m.index[i] * 3, m.index[i + 1] * 3, m.index[i + 2] * 3];
      const hit: number[] = [];
      for (let e = 0; e < 3; e++) {
        let a = t[e], b = t[(e + 1) % 3];
        if (p[a + 2] > z === p[b + 2] > z) continue;
        if (a > b) [a, b] = [b, a]; // même arrondi des deux côtés de l'arête
        const k = (z - p[a + 2]) / (p[b + 2] - p[a + 2]);
        hit.push(p[a] + k * (p[b] - p[a]), p[a + 1] + k * (p[b + 1] - p[a + 1]));
      }
      if (hit.length === 4) ends.push(...hit);
    }
    // 1) fusionne les extrémités confondues : un contour fermé n'a que des nœuds de degré pair ;
    // 2) les nœuds impairs restants sont rapprochés jusqu'à CLOSE mm, comme le fait le slicer.
    const nodes = cluster(ends, 0.004);
    const odd = nodes.filter((q) => q.n & 1).flatMap((q) => [q.x, q.y]);
    for (const q of odd.length ? cluster(odd, CLOSE) : []) if (q.n & 1) open++;
    total += nodes.length;
  }
  return total ? open / total : 1;
}

export function volume(m: Mesh): number {
  let v = 0;
  const p = m.pos;
  for (let i = 0; i < m.index.length; i += 3) {
    const a = m.index[i] * 3, b = m.index[i + 1] * 3, c = m.index[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return Math.abs(v / 6);
}

/** Convertit une géométrie LDraw en mm (Z en haut). */
function fromLDraw(g: PartGeom): Mesh {
  const pos = new Float32Array(g.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = g.pos[i] * LDU;
    pos[i + 1] = g.pos[i + 2] * LDU;
    pos[i + 2] = -g.pos[i + 1] * LDU;
  }
  return { pos, index: g.index };
}

/** Rogne 0,1 mm par flanc quand la pièce occupe un nombre entier de pas de 8 mm. */
function trimSides(m: Mesh): Mesh {
  const b = bounds(m.pos);
  for (const a of [0, 1]) {
    const s = (b.max[a] - b.min[a]) / 8;
    if (s < 0.95 || Math.abs(s - Math.round(s)) > 0.01) continue;
    for (let i = a; i < m.pos.length; i += 3) {
      if (Math.abs(m.pos[i] - b.max[a]) < 0.012) m.pos[i] -= 0.1;
      else if (Math.abs(m.pos[i] - b.min[a]) < 0.012) m.pos[i] += 0.1;
    }
  }
  return m;
}

/**
 * Écarte les parois intérieures (1,6 mm d'épaisseur) d'une pièce creuse posée sur des tenons,
 * pour garder le même contact que les briques paramétriques : tenon 2,4 - jeu/2, paroi à 2,3 + jeu.
 */
function openWalls(m: Mesh, fit: number): boolean {
  const { min, max } = bounds(m.pos);
  const p = m.pos;
  let found = false;
  for (const a of [0, 1]) {
    const s = (max[a] - min[a]) / 8;
    if (s < 0.95 || Math.abs(s - Math.round(s)) > 0.01) continue;
    for (const dir of [-1, 1]) {
      const at = dir < 0 ? min[a] + 1.6 : max[a] - 1.6;
      const hit = new Set<number>();
      for (let i = 0; i < m.index.length; i += 3) {
        const t = [m.index[i], m.index[i + 1], m.index[i + 2]];
        if (t.some((v) => Math.abs(p[v * 3 + a] - at) > 0.012)) continue;
        // La matière est du côté extérieur : la normale regarde vers le centre.
        if (area2(p, t[0], t[1], t[2])[a] * dir < -1e-6) t.forEach((v) => hit.add(v));
      }
      for (const v of hit) p[v * 3 + a] += dir * (fit - 0.1);
      found ||= hit.size > 0;
    }
  }
  return found;
}

export function preparePart(name: string, geom: PartGeom, fit: number): PrintPart {
  const spec = brickSpec(name);
  const solid = spec ? null : solidify(fromLDraw(geom));
  let fitted = !!spec;
  if (solid) {
    const walls = openWalls(solid.mesh, fit);
    fitted = applyFit(solid.mesh.pos, geom.fits ?? new Float32Array(), fit) > 0 || walls;
    trimSides(solid.mesh);
  }
  const { mesh, size } = settle(orient(solid ? solid.mesh : makeBrick(spec!, fit), LAY_DOWN.test(name), ROD.test(name)));
  const vol = volume(mesh);
  const quality: Quality = !solid ? 'parametrique' : openRatio(mesh) < 0.01 && solid.rough < 0.03 * vol ? 'tranchable' : 'a-verifier';
  return { mesh, size, quality, fitted, grams: (vol / 1000) * PLA_DENSITY, advice: materialAdvice(name) };
}

// ------------------------------------------------------------ mise en planches

export interface PlateItem {
  key: string;
  group: string;
  w: number;
  d: number;
  h: number;
  qty: number;
}
export interface Placement {
  key: string;
  x: number;
  y: number;
  rot: boolean;
  w: number;
  d: number;
}
export interface Plate {
  group: string;
  items: Placement[];
}

/** Rangement par étagères, plus grands d'abord ; x/y = centre, origine au coin du plateau. */
export function packPlates(items: PlateItem[], bed: { w: number; d: number; h: number }, gap = 3, margin = 8) {
  const W = bed.w - margin * 2, D = bed.d - margin * 2;
  const plates: Plate[] = [];
  const rejected: PlateItem[] = [];
  const groups = new Map<string, PlateItem[]>();
  for (const it of items) {
    if (it.h > bed.h || Math.max(it.w, it.d) > Math.max(W, D) || Math.min(it.w, it.d) > Math.min(W, D)) rejected.push(it);
    else groups.set(it.group, [...(groups.get(it.group) ?? []), it]);
  }
  for (const [group, list] of groups) {
    interface Shelf { y: number; d: number; x: number }
    const open: { plate: Plate; shelves: Shelf[]; top: number }[] = [];
    const flat = list.flatMap((it) => {
      const turn = it.w > W;
      const [w, d] = turn ? [it.d, it.w] : [it.w, it.d];
      return Array.from({ length: it.qty }, () => ({ key: it.key, w, d, rot: turn }));
    });
    flat.sort((a, b) => b.d - a.d || b.w - a.w || (a.key < b.key ? -1 : 1));
    for (const it of flat) {
      let done = false;
      for (const o of open) {
        let s = o.shelves.find((s) => s.d >= it.d - 1e-6 && s.x + it.w <= W);
        if (!s && o.top + it.d <= D) {
          s = { y: o.top, d: it.d, x: 0 };
          o.shelves.push(s);
          o.top += it.d + gap;
        }
        if (s) {
          o.plate.items.push({ key: it.key, rot: it.rot, w: it.w, d: it.d, x: margin + s.x + it.w / 2, y: margin + s.y + it.d / 2 });
          s.x += it.w + gap;
          done = true;
          break;
        }
      }
      if (!done) {
        const plate: Plate = { group, items: [{ key: it.key, rot: it.rot, w: it.w, d: it.d, x: margin + it.w / 2, y: margin + it.d / 2 }] };
        plates.push(plate);
        open.push({ plate, shelves: [{ y: 0, d: it.d, x: it.w + gap }], top: it.d + gap });
      }
    }
  }
  return { plates, rejected };
}
