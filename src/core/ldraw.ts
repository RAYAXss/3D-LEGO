// Parseur LDraw isomorphe (navigateur + Node) : aplatit une pièce en triangles + arêtes,
// et un modèle MPD en une liste ordonnée d'instances (étapes de montage).

import { FitFinder, isAxle } from './fit.ts';

/** Matrice affine LDraw : x y z a b c d e f g h i */
export type Mat = number[];
export const IDENTITY: Mat = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mul(p: Mat, m: Mat): Mat {
  const r = new Array(12);
  r[0] = p[3] * m[0] + p[4] * m[1] + p[5] * m[2] + p[0];
  r[1] = p[6] * m[0] + p[7] * m[1] + p[8] * m[2] + p[1];
  r[2] = p[9] * m[0] + p[10] * m[1] + p[11] * m[2] + p[2];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      r[3 + i * 3 + j] = p[3 + i * 3] * m[3 + j] + p[4 + i * 3] * m[6 + j] + p[5 + i * 3] * m[9 + j];
  return r;
}
export const det = (m: Mat) =>
  m[3] * (m[7] * m[11] - m[8] * m[10]) - m[4] * (m[6] * m[11] - m[8] * m[9]) + m[5] * (m[6] * m[10] - m[7] * m[9]);

export const normName = (s: string) => s.trim().toLowerCase().replace(/\\/g, '/');
export const refOf = (file: string) => normName(file).replace(/\.dat$/, '');

/** Renvoie le texte d'un fichier LDraw à partir de son nom normalisé. */
export type Source = (name: string) => string | null | undefined;

/** Géométrie indexée d'une pièce, en unités LDraw (1 LDU = 0,4 mm, Y vers le bas). */
export interface PartGeom {
  pos: Float32Array;
  /** Triangles, regroupés par couleur (16 = couleur principale de la pièce). */
  index: Uint32Array;
  groups: { color: number; start: number; count: number }[];
  /** Paires d'indices pour les arêtes visibles. */
  edges: Uint32Array;
  /** Surfaces d'emboîtement (voir fit.ts). */
  fits?: Float32Array;
}

export function flattenPart(name: string, src: Source, missing?: Set<string>): PartGeom {
  const verts: number[] = [];
  const map = new Map<string, number>();
  const tris = new Map<number, number[]>();
  const edges: number[] = [];
  const finder = new FitFinder();
  let axle: number[] | null = null;

  const vid = (m: Mat, x: number, y: number, z: number) => {
    const X = m[3] * x + m[4] * y + m[5] * z + m[0];
    const Y = m[6] * x + m[7] * y + m[8] * z + m[1];
    const Z = m[9] * x + m[10] * y + m[11] * z + m[2];
    const k = `${Math.round(X * 200)},${Math.round(Y * 200)},${Math.round(Z * 200)}`;
    let i = map.get(k);
    if (i === undefined) {
      i = verts.length / 3;
      verts.push(X, Y, Z);
      map.set(k, i);
    }
    return i;
  };

  const walk = (file: string, m: Mat, color: number, inverted: boolean, depth: number, stud: '' | '3' | '4' = '') => {
    const text = src(file);
    if (text == null || depth > 24) {
      missing?.add(file);
      return;
    }
    finder.cylinder(file, m, inverted, stud);
    const cross = !axle && isAxle(file);
    if (cross) axle = [];
    stud ||= (/(?:^|\/)stud([34])[a-z]*(?:-|\.)/.exec(file)?.[1] ?? '') as typeof stud;
    let ccw = true;
    let invertNext = false;
    const flip = inverted !== det(m) < 0;
    for (const raw of text.split('\n')) {
      const t = raw.trim().split(/\s+/);
      const type = t[0];
      if (type === '0') {
        if (t[1] === 'BFC') {
          for (const w of t.slice(2)) {
            if (w === 'CW') ccw = false;
            else if (w === 'CCW') ccw = true;
            else if (w === 'INVERTNEXT') invertNext = true;
          }
        }
        continue;
      }
      if (type !== '1' && type !== '2' && type !== '3' && type !== '4') continue;
      let c = Number(t[1]);
      if (c === 16 || Number.isNaN(c)) c = color;
      if (type === '1') {
        const child = normName(t.slice(14).join(' '));
        walk(child, mul(m, t.slice(2, 14).map(Number)), c, inverted !== invertNext, depth + 1, stud);
        invertNext = false;
        continue;
      }
      const n = Number(type);
      const p: number[] = [];
      for (let i = 0; i < n; i++) p.push(vid(m, +t[2 + i * 3], +t[3 + i * 3], +t[4 + i * 3]));
      if (type === '2') {
        if (p[0] !== p[1]) edges.push(p[0], p[1]);
        continue;
      }
      if (ccw === flip) p.reverse();
      let arr = tris.get(c);
      if (!arr) tris.set(c, (arr = []));
      const push = (a: number, b: number, d: number) => {
        if (a === b || b === d || a === d) return;
        arr!.push(a, b, d);
        if (axle) for (const i of [a, b, d]) axle.push(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]);
      };
      push(p[0], p[1], p[2]);
      if (n === 4) push(p[0], p[2], p[3]);
    }
    if (cross) {
      finder.axle(m, axle!);
      axle = null;
    }
  };
  walk(normName(name), IDENTITY, 16, false, 0);

  const colors = [...tris.keys()].sort((a, b) => (a === 16 ? -1 : b === 16 ? 1 : a - b));
  const index: number[] = [];
  const groups = colors.map((color) => {
    const start = index.length;
    for (const v of tris.get(color)!) index.push(v);
    return { color, start, count: index.length - start };
  });
  return { pos: new Float32Array(verts), index: new Uint32Array(index), groups, edges: new Uint32Array(edges), fits: finder.result() };
}

export function bounds(pos: ArrayLike<number>) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    const a = i % 3;
    if (pos[i] < min[a]) min[a] = pos[i];
    if (pos[i] > max[a]) max[a] = pos[i];
  }
  return { min, max };
}

// ---------------------------------------------------------------- modèles

export interface Instance {
  ref: string;
  color: number;
  step: number;
  m: Mat;
  /** Sous-fichier d'origine (numéro d'appel, repère) et position dans celui-ci. */
  at?: { id: number; parent: Mat; local: Mat };
}
export interface Model {
  title: string;
  author: string;
  license: string;
  theme: string;
  /** Nom du sous-ensemble associé à chaque étape. */
  steps: string[];
  items: Instance[];
  /** Pièces définies dans le fichier lui-même (non officielles). */
  inline: Map<string, string>;
}

export function parseModel(text: string, isPart: (name: string) => boolean): Model {
  const files = new Map<string, string[]>();
  let root = '';
  let cur: string[] | null = null;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const f = /^\s*0\s+FILE\s+(.+)$/i.exec(line);
    if (f) {
      const n = normName(f[1]);
      cur = [];
      if (!root) root = n;
      if (!files.has(n)) files.set(n, cur);
      continue;
    }
    if (/^\s*0\s+NOFILE/i.test(line)) {
      cur = null;
      continue;
    }
    if (!cur) {
      if (root || !line.trim()) continue;
      root = '__root__';
      cur = [];
      files.set(root, cur);
    }
    cur.push(line.trim());
  }

  const inline = new Map<string, string>();
  for (const [n, lines] of files) {
    if (n === root) continue;
    const kind = lines.find((l) => /^0\s+!?LDRAW_ORG/i.test(l)) ?? '';
    const isGeometry = /part|primitive|shortcut/i.test(kind) || (/\.dat$/.test(n) && lines.some((l) => /^[34]\s/.test(l)));
    if (isGeometry) inline.set(n, lines.join('\n'));
  }

  const head = files.get(root) ?? [];
  const meta = (re: RegExp) => head.map((l) => re.exec(l)?.[1]).find(Boolean)?.trim() ?? '';
  const model: Model = {
    title: /^0\s+(.*)$/.exec(head[0] ?? '')?.[1] ?? '',
    author: meta(/^0\s+Author:?\s*(.*)$/i),
    license: meta(/^0\s+!LICENSE\s+(.*)$/i),
    theme: meta(/^0\s+!THEME\s+(.*)$/i),
    steps: [],
    items: [],
    inline,
  };

  let calls = 0;
  const walk = (name: string, m: Mat, color: number, label: string, depth: number) => {
    const id = calls++;
    let pending: Instance[] = [];
    const flush = () => {
      if (!pending.length) return;
      const step = model.steps.length;
      model.steps.push(label);
      for (const p of pending) {
        p.step = step;
        model.items.push(p);
      }
      pending = [];
    };
    for (const l of files.get(name) ?? []) {
      if (/^0\s+(STEP|ROTSTEP)/i.test(l)) {
        flush();
        continue;
      }
      if (l[0] !== '1') continue;
      const t = l.split(/\s+/);
      let c = Number(t[1]);
      if (c === 16 || Number.isNaN(c)) c = color;
      const child = normName(t.slice(14).join(' '));
      const local = t.slice(2, 14).map(Number);
      const cm = mul(m, local);
      if (files.has(child) && !inline.has(child) && !(isPart(child) && /\.dat$/.test(child))) {
        // Un sous-ensemble se construit avant d'être assemblé au reste.
        if (depth < 32 && child !== name) walk(child, cm, c, child.replace(/\.(ldr|mpd|dat)$/, ''), depth + 1);
      } else pending.push({ ref: refOf(child), color: c, step: 0, m: cm, at: { id, parent: m, local } });
    }
    flush();
  };
  walk(root, IDENTITY, 7, 'assemblage', 0);
  return model;
}

// ---------------------------------------------------------------- couleurs

export interface LColor {
  code: number;
  name: string;
  hex: string;
  edge: string;
  alpha: number;
  finish: string;
}
export function parseColors(text: string): LColor[] {
  const out: LColor[] = [];
  for (const l of text.split('\n')) {
    const m = /^0\s+!COLOUR\s+(\S+)\s+CODE\s+(\d+)\s+VALUE\s+(#\w+)\s+EDGE\s+(#?\w+)(.*)$/.exec(l.trim());
    if (!m) continue;
    const a = /ALPHA\s+(\d+)/.exec(m[5]);
    const f = /\b(CHROME|PEARLESCENT|RUBBER|MATTE_METALLIC|METAL|MATERIAL)\b/.exec(m[5]);
    out.push({
      code: +m[2],
      name: m[1].replace(/_/g, ' '),
      hex: m[3],
      edge: m[4],
      alpha: a ? +a[1] / 255 : 1,
      finish: f ? f[1].toLowerCase() : '',
    });
  }
  return out;
}
