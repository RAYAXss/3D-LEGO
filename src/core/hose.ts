// Tuyaux, câbles et ficelles : les fichiers LDraw les dessinent par dizaines de petits segments.
// On recolle les segments qui se touchent en une seule pièce souple, comme dans la vraie boîte.
import { bounds, flattenPart, refOf, type Instance, type Mat, type Model, type Source } from './ldraw.ts';

const PREFIX = 'souple-';
/** Pièce née d'un regroupement : à ne pas imprimer en PLA. */
export const isFlex = (ref: string) => ref.startsWith(PREFIX);

const REF = /(^|[\s_-])ls\d\d$/;
const TITLE = /(hose|tube|cable|string|flex\w*|belt)\b.*\b(segment|section|end)\b|^ls\d\d|lsynth|rubber ?cyl|electric cable \dldu/i;
const PRIMITIVE_RUN = 6;
/** Un cylindre brut posé seul dans un modèle est un hauban ou une ficelle tendue. */
const LONE = /^4-4cyl[io]$/;

type Kind = 'segment' | 'primitive' | null;
function kindOf(ref: string, src: Source, depth = 0): Kind {
  const t = src(ref + '.dat') ?? '';
  const title = t.slice(0, 300).split('\n')[0].replace(/^\uFEFF?\s*0\s+/, '').trim();
  // Référence renumérotée : c'est la nouvelle fiche qui dit de quoi il s'agit.
  const moved = /^~Moved to (\S+)/i.exec(title);
  if (moved && depth < 5) return kindOf(refOf(moved[1]), src, depth + 1);
  if (/nozzle|reel/i.test(title)) return null;
  if (REF.test(ref) || TITLE.test(title.replace(/^[~=_]+/, '')) || /^0 !LDRAW_ORG .*Flexible_Section/m.test(t)) return 'segment';
  return /^0 !LDRAW_ORG \S*(Primitive|Subpart)/m.test(t) ? 'primitive' : null;
}

/** Boîte englobante d'un segment dans le repère de son sous-fichier. */
function placed(box: ReturnType<typeof bounds>, m: Mat) {
  const lo = [0, 0, 0], hi = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    lo[k] = hi[k] = m[k];
    for (let j = 0; j < 3; j++) {
      const a = m[3 + k * 3 + j] * box.min[j], b = m[3 + k * 3 + j] * box.max[j];
      lo[k] += Math.min(a, b);
      hi[k] += Math.max(a, b);
    }
  }
  return { lo, hi };
}
type Box = ReturnType<typeof placed>;
const touch = (a: Box, b: Box, gap = 1.5) => [0, 1, 2].every((k) => a.lo[k] <= b.hi[k] + gap && b.lo[k] <= a.hi[k] + gap);

/** Modifie le modèle : items, étapes et pièces internes. Renvoie le nombre de segments absorbés. */
export function joinHoses(model: Model, src: Source): number {
  const read: Source = (n) => model.inline.get(n) ?? src(n);
  const kinds = new Map<string, Kind>();
  const boxes = new Map<string, ReturnType<typeof bounds>>();
  const kind = (ref: string) => {
    let k = kinds.get(ref);
    if (k === undefined) kinds.set(ref, (k = kindOf(ref, read)));
    return k;
  };
  const box = (i: Instance) => {
    let b = boxes.get(i.ref);
    if (!b) boxes.set(i.ref, (b = bounds(flattenPart(i.ref + '.dat', read).pos)));
    return placed(b, i.at!.local);
  };

  // Un tuyau ne sort jamais de son sous-fichier : on cherche des suites de segments en contact.
  const byFile = new Map<number, Instance[]>();
  for (const i of model.items) if (i.at && kind(i.ref)) byFile.set(i.at.id, [...(byFile.get(i.at.id) ?? []), i]);
  interface Run { items: Instance[]; boxes: Box[] }
  const runs: Run[] = [];
  for (const list of byFile.values()) {
    const here: Run[] = [];
    for (const i of list) {
      const b = box(i);
      if (!Number.isFinite(b.lo[0])) continue;
      const last = here.at(-1);
      if (last && touch(last.boxes.at(-1)!, b)) { last.items.push(i); last.boxes.push(b); }
      else here.push({ items: [i], boxes: [b] });
    }
    // Les embouts sont souvent écrits à part : on les rattache au tuyau qu'ils touchent.
    for (const r of here.filter((r) => r.items.length < 3)) {
      const host = here.find((h) => h !== r && h.items.length >= 3 && h.boxes.some((b) => r.boxes.some((c) => touch(b, c))));
      if (!host) continue;
      host.items.push(...r.items);
      r.items = [];
    }
    runs.push(...here.filter((r) => (r.items.length > 1 || LONE.test(r.items[0]?.ref ?? '')) && (LONE.test(r.items[0].ref) || r.items.some((i) => kind(i.ref) === 'segment') || r.items.length >= PRIMITIVE_RUN)));
  }
  if (!runs.length) return 0;

  const made = new Map<string, string>();
  const replace = new Map<Instance, Instance | null>();
  let gone = 0;
  for (const { items, boxes: bs } of runs) {
    const tally = new Map<number, number>();
    for (const i of items) tally.set(i.color, (tally.get(i.color) ?? 0) + 1);
    const color = [...tally].sort((a, b) => b[1] - a[1])[0][0];
    const o = items[0].at!.local;
    const lines = items.map((i) => {
      const l = i.at!.local.map((v, k) => +(k < 3 ? v - o[k] : v).toFixed(4));
      return `1 ${i.color === color ? 16 : i.color} ${l.join(' ')} ${i.ref}.dat`;
    });
    const key = lines.join('\n');
    let ref = made.get(key);
    if (!ref) {
      const mid = bs.map((b) => b.lo.map((v, k) => (v + b.hi[k]) / 2));
      let len = 0;
      for (let i = 1; i < mid.length; i++) len += Math.hypot(...mid[i].map((v, k) => v - mid[i - 1][k]));
      const cm = Math.max(1, Math.round(((len * bs.length) / Math.max(1, bs.length - 1)) * 0.04));
      made.set(key, (ref = `${PREFIX}${made.size + 1}`));
      model.inline.set(ref + '.dat', `0 Tuyau, câble ou chaîne souple, environ ${cm} cm\n0 BFC CERTIFY CCW\n${key}`);
    }
    const p = items[0].at!.parent;
    const m = [...p];
    for (let k = 0; k < 3; k++) m[k] = p[k] + p[3 + k * 3] * o[0] + p[4 + k * 3] * o[1] + p[5 + k * 3] * o[2];
    items.forEach((i) => replace.set(i, null));
    replace.set(items[0], { ref: refOf(ref), color, step: items[0].step, m });
    gone += items.length - 1;
  }
  model.items = model.items.flatMap((i) => { const r = replace.get(i); return r === undefined ? [i] : r ? [r] : []; });
  // Une étape vidée de ses segments disparaît.
  const used = [...new Set(model.items.map((i) => i.step))].sort((a, b) => a - b);
  const renum = new Map(used.map((s, i) => [s, i]));
  model.steps = used.map((s) => model.steps[s]);
  for (const i of model.items) i.step = renum.get(i.step)!;
  return gone;
}
