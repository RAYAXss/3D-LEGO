// Du modèle LDraw au plateau : conversion en mm, orientation, contrôle, mise en planches.
import type { PartGeom } from './ldraw.ts';
import { bounds } from './ldraw.ts';
import { brickSpec, makeBrick, type Mesh } from './brick.ts';
import { applyFit } from './fit.ts';
import { unionShells } from './union.ts';
import { solidify } from './solidify.ts';

export const LDU = 0.4;
export const PLA_DENSITY = 1.24; // g/cm³

/** Imprimantes Bambu Lab : plateau utile et préréglage système 0,12 mm dont hérite le nôtre. */
/** Rectangle du plateau [x0, y0, x1, y1] en mm, origine au coin avant gauche comme dans Bambu Studio. */
export type Rect = [number, number, number, number];
export interface Bed {
  id: string;
  name: string;
  /** Plateau entier (printable_area de Bambu Studio). */
  w: number;
  d: number;
  h: number;
  /** Zone que toutes les buses atteignent, si elle est plus petite que le plateau. */
  area?: Rect;
  /** Zones interdites (bed_exclude_area, wrapping_exclude_area). */
  exclude?: Rect[];
  base: string;
  printers: string[];
}
// Valeurs des profils machine officiels de Bambu Studio (resources/profiles/BBL/machine).
const CUTTER: Rect = [0, 0, 18, 28]; // coin avant gauche des X1 et P1 : zone du coupe-filament
/** Largeur et profondeur réellement utilisables (zone commune aux buses). */
export const usable = (b: Bed) => (b.area ? [b.area[2] - b.area[0], b.area[3] - b.area[1]] : [b.w, b.d]);
export const BEDS: Bed[] = [
  { id: 'a1m', name: 'A1 mini', w: 180, d: 180, h: 180, base: '0.12mm Fine @BBL A1M', printers: ['Bambu Lab A1 mini 0.4 nozzle'] },
  { id: 'a1', name: 'A1', w: 256, d: 256, h: 256, base: '0.12mm Fine @BBL A1', printers: ['Bambu Lab A1 0.4 nozzle'] },
  { id: 'p1p', name: 'P1P', w: 256, d: 256, h: 250, exclude: [CUTTER], base: '0.12mm Fine @BBL P1P', printers: ['Bambu Lab P1P 0.4 nozzle'] },
  { id: 'x1c', name: 'P1S, X1, X1C, X1E', w: 256, d: 256, h: 250, exclude: [CUTTER], base: '0.12mm Fine @BBL X1C', printers: ['Bambu Lab X1 Carbon 0.4 nozzle', 'Bambu Lab X1 0.4 nozzle', 'Bambu Lab P1S 0.4 nozzle', 'Bambu Lab X1E 0.4 nozzle'] },
  // Buse gauche : x de 0 à 325 ; buse droite : de 25 à 350. Zone de détection d'enroulement à l'arrière.
  { id: 'h2d', name: 'H2D', w: 350, d: 320, h: 320, area: [25, 0, 325, 320], exclude: [[145, 310, 256, 326]], base: '0.12mm Fine @BBL H2D', printers: ['Bambu Lab H2D 0.4 nozzle'] },
];

/** Réglages de départ pour des briques en PLA, buse de 0,4 mm. Le jeu d'emboîtement est déjà dans la géométrie. */
export const SETTINGS = [
  ['Hauteur de couche', '0,12 mm'],
  ['Parois', '4'],
  ['Couches pleines dessus / dessous', '5 / 4'],
  ['Remplissage', '15 %'],
  ['Supports', 'Aucun'],
  ['Compensation du pied d’éléphant', '0,1 mm'],
  ['Compensation X-Y, contours et trous', '0'],
  ['Couture', 'À l’arrière'],
];
const PRESET = {
  layer_height: '0.12', wall_loops: '4', top_shell_layers: '5', bottom_shell_layers: '4', sparse_infill_density: '15%', enable_support: '0',
  elefant_foot_compensation: '0.1', xy_contour_compensation: '0', xy_hole_compensation: '0', seam_position: 'back',
};

/** Préréglage « process » à importer dans Bambu Studio (Fichier > Importer > Importer des configurations). */
export function slicerPreset(bed: Bed) {
  const name = `BrickForge 0.12mm @${bed.id.toUpperCase()}`;
  return JSON.stringify({
    type: 'process', name, inherits: bed.base, from: 'User', instantiation: 'true', print_settings_id: name,
    ...PRESET,
    compatible_printers: bed.printers,
    version: '2.0.0.0',
  }, null, 4);
}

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
  /** Aucune pose sans îlot flottant : à imprimer avec des supports. */
  supports: boolean;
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

export type PlaFit = 'ok' | 'delicate' | 'non';
/**
 * Ce que donne la pièce en PLA : « non » si elle doit être souple ou fonctionnelle (pneu, tuyau, moteur, tissu),
 * « delicate » si coupoles, cônes, sphères, roues, pièces fines ou articulées laissent souvent des défauts visibles ou une pièce fragile.
 */
export function plaFit(name: string, quality?: Quality): PlaFit {
  if (/^(Tyre|Tire)|String|Hose|Flexible|Rubber|Chain Link|Electric|Motor|Battery|Magnet|Pneumatic|Sound|Light Brick|Sticker|Cloth|Sail|Cape/i.test(name)) return 'non';
  if (quality === 'a-verifier' || ROD.test(name) || /^Minifig|^Technic (Pin|Axle|Bush)|^Bar|Antenna|Lever|Cone|Dish|Dome|Sphere|Ball|Wheel|Hub|Rim|Hinge|Clip|Plant|Flower|Leaf|Hair|Baseplate/i.test(name)) return 'delicate';
  return 'ok';
}

/** Surface du maillage en mm². */
export function area(m: Mesh): number {
  let s = 0;
  for (let i = 0; i < m.index.length; i += 3) {
    const [x, y, z] = area2(m.pos, m.index[i], m.index[i + 1], m.index[i + 2]);
    s += Math.hypot(x, y, z) / 2;
  }
  return s;
}
/**
 * Masse imprimée avec les réglages conseillés (4 parois, 5/4 couches pleines, 15 % de remplissage) :
 * une coque d'environ 1 mm en moyenne, pleine, puis 15 % du volume restant. Les briques, aux parois fines, restent presque pleines.
 */
export function printGrams(m: Mesh, vol = volume(m)): number {
  const shell = Math.min(vol, area(m) * 1.0);
  return ((shell + 0.15 * (vol - shell)) / 1000) * PLA_DENSITY;
}
/** Longueur de filament de 1,75 mm, en mètres. */
export const filamentMeters = (g: number) => g / PLA_DENSITY / (Math.PI * 0.875 ** 2);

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

/** Classe les faces posables : le moins de surplomb, le plus de contact. Position d'origine en tête si la pièce a une vraie base. */
function rankOrient(m: Mesh, free: boolean, rod = false): number[] {
  const costs: [number, number][] = [];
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
    costs.push([!o && !free && contact > 0.08 * (b0.max[0] - b0.min[0]) * (b0.max[1] - b0.min[1]) ? -Infinity : cost, o]);
  }
  return costs.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((c) => c[1]);
}
const turn = (m: Mesh, o: number): Mesh => {
  const p = m.pos, out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) out.set(ORIENT[o](p[i], p[i + 1], p[i + 2]), i);
  return { pos: out, index: m.index };
};

/**
 * Tranche la pièce comme un slicer (couches de 0,12 mm, remplissage par enroulement non nul) et compte
 * les îlots qui commencent dans le vide : ce que Bambu Studio signale comme « régions flottantes ».
 */
export function floatingIslands(m: Mesh, layer = 0.12) {
  const pos = m.pos, index = m.index;
  const { min: mn, max: mx } = bounds(pos);
  const s = Math.min(0.5, Math.max(0.1, Math.max(mx[0] - mn[0], mx[1] - mn[1]) / 250));
  const h = Math.max(layer, (mx[2] - mn[2]) / 400);
  const NX = Math.max(1, Math.ceil((mx[0] - mn[0]) / s)), NY = Math.max(1, Math.ceil((mx[1] - mn[1]) / s)), NZ = Math.max(1, Math.ceil((mx[2] - mn[2]) / h));
  const N = NX * NY;
  const hits: number[][] = Array.from({ length: N }, () => []);
  for (let t = 0; t < index.length; t += 3) {
    const A = index[t] * 3, B = index[t + 1] * 3, C = index[t + 2] * 3;
    const ax = pos[A], ay = pos[A + 1], bx = pos[B], by = pos[B + 1], cx = pos[C], cy = pos[C + 1];
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(det) < 1e-12) continue;
    const out = det > 0 ? 1 : -1; // normale vers le haut : on sort de la matière en montant
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - mn[0]) / s - 0.5)), i1 = Math.min(NX - 1, Math.ceil((Math.max(ax, bx, cx) - mn[0]) / s));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - mn[1]) / s - 0.5)), j1 = Math.min(NY - 1, Math.ceil((Math.max(ay, by, cy) - mn[1]) / s));
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const px = mn[0] + (i + 0.5) * s + 1.3e-5, py = mn[1] + (j + 0.5) * s + 2.7e-5;
        const u = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / det, v = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / det, w = 1 - u - v;
        if (u >= 0 && v >= 0 && w >= 0) hits[i * NY + j].push(u * pos[A + 2] + v * pos[B + 2] + w * pos[C + 2], out);
      }
  }
  const occ = new Uint8Array(N * NZ);
  for (let c = 0; c < N; c++) {
    const hs = hits[c];
    if (!hs.length) continue;
    const ev: [number, number][] = [];
    for (let k = 0; k < hs.length; k += 2) ev.push([hs[k], hs[k + 1]]);
    ev.sort((a, b) => a[0] - b[0]);
    let wind = 0, e = 0;
    for (let k = 0; k < NZ; k++) {
      const z = mn[2] + (k + 0.5) * h;
      while (e < ev.length && ev[e][0] <= z) wind -= ev[e++][1];
      if (wind > 0) occ[k * N + c] = 1;
    }
  }
  const found: { z: number; area: number }[] = [];
  const lab = new Uint8Array(N);
  const stack: number[] = [];
  for (let k = 1; k < NZ; k++) {
    lab.fill(0);
    const L = k * N, below = L - N;
    for (let c = 0; c < N; c++) {
      if (!occ[L + c] || lab[c]) continue;
      lab[c] = 1;
      stack.push(c);
      let held = false, n = 0;
      while (stack.length) {
        const q = stack.pop()!;
        n++;
        if (occ[below + q]) held = true;
        const i = (q / NY) | 0, j = q % NY;
        if (i > 0 && occ[L + q - NY] && !lab[q - NY]) { lab[q - NY] = 1; stack.push(q - NY); }
        if (i < NX - 1 && occ[L + q + NY] && !lab[q + NY]) { lab[q + NY] = 1; stack.push(q + NY); }
        if (j > 0 && occ[L + q - 1] && !lab[q - 1]) { lab[q - 1] = 1; stack.push(q - 1); }
        if (j < NY - 1 && occ[L + q + 1] && !lab[q + 1]) { lab[q + 1] = 1; stack.push(q + 1); }
      }
      // Un ou deux points isolés : bruit d'échantillonnage, pas un îlot.
      if (!held && n > 2) found.push({ z: mn[2] + k * h, area: n * s * s });
    }
  }
  return found;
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
  // Une seule coque fermée : plus d'arêtes à quatre facettes là où le corps touche ses tenons.
  const base = solid ? unionShells(solid.mesh) ?? solid.mesh : makeBrick(spec!, fit);
  const order = rankOrient(base, LAY_DOWN.test(name), ROD.test(name));
  // La meilleure pose sans îlot flottant ; à défaut, la meilleure tout court, avec supports.
  const clean = solid ? order.find((o) => !floatingIslands(turn(base, o)).length) : order[0];
  const { mesh, size } = settle(turn(base, clean ?? order[0]));
  const vol = volume(mesh);
  const quality: Quality = !solid ? 'parametrique' : openRatio(mesh) < 0.01 && solid.rough < 0.03 * vol ? 'tranchable' : 'a-verifier';
  return { mesh, size, quality, fitted, grams: printGrams(mesh, vol), advice: materialAdvice(name), supports: clean === undefined };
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

/**
 * Rangement « MaxRects » : chaque pièce va dans le creux libre qui lui laisse le moins de marge,
 * sur n'importe quel plateau déjà ouvert, tournée d'un quart de tour si elle y tient mieux.
 * x/y = centre, en coordonnées du plateau (origine au coin avant gauche). `margin` sépare les pièces
 * du bord, de la limite des buses et des zones interdites.
 */
export function packPlates(items: PlateItem[], bed: Pick<Bed, 'w' | 'd' | 'h' | 'area' | 'exclude'>, gap = 3, margin = 8) {
  const [ax0, ay0, ax1, ay1] = bed.area ?? [0, 0, bed.w, bed.d];
  // Le jeu entre pièces est compté dans chaque rectangle (à droite et derrière) : le plateau utile grandit d'autant.
  interface R { x: number; y: number; w: number; d: number }
  const cut = (free: R[], u: R) => {
    const next: R[] = [];
    for (const f of free) {
      if (u.x >= f.x + f.w || u.x + u.w <= f.x || u.y >= f.y + f.d || u.y + u.d <= f.y) { next.push(f); continue; }
      if (u.x > f.x) next.push({ x: f.x, y: f.y, w: u.x - f.x, d: f.d });
      if (u.x + u.w < f.x + f.w) next.push({ x: u.x + u.w, y: f.y, w: f.x + f.w - u.x - u.w, d: f.d });
      if (u.y > f.y) next.push({ x: f.x, y: f.y, w: f.w, d: u.y - f.y });
      if (u.y + u.d < f.y + f.d) next.push({ x: f.x, y: u.y + u.d, w: f.w, d: f.y + f.d - u.y - u.d });
    }
    const inside = (a: R, b: R) => a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.d <= b.y + b.d + 1e-6;
    return next.filter((a, i) => a.w > 1e-6 && a.d > 1e-6 && !next.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)));
  };
  // Plateau vide : la zone utile moins ses marges, privée des zones interdites élargies de la marge.
  let empty: R[] = [{ x: ax0 + margin, y: ay0 + margin, w: ax1 - ax0 - 2 * margin + gap, d: ay1 - ay0 - 2 * margin + gap }];
  for (const [x0, y0, x1, y1] of bed.exclude ?? []) {
    const X0 = x0 - margin + gap, Y0 = y0 - margin + gap;
    empty = cut(empty, { x: X0, y: Y0, w: x1 + margin - X0, d: y1 + margin - Y0 });
  }
  const fitsIn = (free: R[], w: number, d: number) => free.some((r) => (w <= r.w + 1e-6 && d <= r.d + 1e-6) || (d <= r.w + 1e-6 && w <= r.d + 1e-6));
  const emptyArea = (ax1 - ax0 - 2 * margin + gap) * (ay1 - ay0 - 2 * margin + gap);
  const plates: Plate[] = [];
  const rejected: PlateItem[] = [];
  const groups = new Map<string, PlateItem[]>();
  for (const it of items) {
    if (it.h > bed.h || !fitsIn(empty, it.w + gap, it.d + gap)) rejected.push(it);
    else groups.set(it.group, [...(groups.get(it.group) ?? []), it]);
  }
  for (const [group, list] of groups) {
    const open: { plate: Plate; free: R[]; left: number }[] = [];
    const flat = list.flatMap((it) => Array.from({ length: it.qty }, () => ({ key: it.key, w: it.w + gap, d: it.d + gap })));
    flat.sort((a, b) => Math.max(b.w, b.d) - Math.max(a.w, a.d) || b.w * b.d - a.w * a.d || (a.key < b.key ? -1 : 1));
    for (const it of flat) {
      const area = it.w * it.d;
      const search = (pool: typeof open) => {
        let best: { o: (typeof open)[number]; r: R; rot: boolean; s: number; l: number } | null = null;
        for (const o of pool) {
          if (o.left < area) continue;
          for (const r of o.free)
            for (const rot of [false, true]) {
              const [w, d] = rot ? [it.d, it.w] : [it.w, it.d];
              if (w > r.w + 1e-6 || d > r.d + 1e-6) continue;
              const s = Math.min(r.w - w, r.d - d), l = Math.max(r.w - w, r.d - d);
              if (!best || s < best.s - 1e-6 || (Math.abs(s - best.s) <= 1e-6 && l < best.l)) best = { o, r, rot, s, l };
            }
        }
        return best;
      };
      let best = search(open);
      if (!best) {
        const o = { plate: { group, items: [] as Placement[] }, free: empty.map((r) => ({ ...r })), left: emptyArea };
        best = search([o]);
        if (!best) continue; // déjà écartée plus haut si elle ne tient sur aucun plateau vide
        open.push(o);
        plates.push(o.plate);
      }
      const { o, r, rot } = best;
      const [w, d] = rot ? [it.d, it.w] : [it.w, it.d];
      const u: R = { x: r.x, y: r.y, w, d };
      o.plate.items.push({ key: it.key, rot, w: w - gap, d: d - gap, x: u.x + (w - gap) / 2, y: u.y + (d - gap) / 2 });
      o.left -= area;
      o.free = cut(o.free, u);
    }
  }
  return { plates, rejected };
}
