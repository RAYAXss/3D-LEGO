// Transforme un inventaire Rebrickable en liste de pièces LDraw rangées à plat, par couleur.
import type { LColor } from '../src/core/ldraw.ts';
import { table } from './library.ts';

export interface KitLine { ref: string; color: number; qty: number }
export interface Kit { num: string; title: string; year: number; theme?: string; lines: KitLine[]; absent: { ref: string; qty: number }[] }

export function readKits(nums: string[], has: (ref: string) => boolean, colors: LColor[]): Kit[] {
  const sets = new Map(table('sets').map((s) => [s.set_num, s]));
  const inv = new Map<string, { id: string; v: number }>();
  for (const i of table('inventories')) if (nums.includes(i.set_num) && +i.version >= (inv.get(i.set_num)?.v ?? 0)) inv.set(i.set_num, { id: i.id, v: +i.version });
  const near = new Map<string, Set<string>>();
  for (const r of table('part_relationships')) {
    // P = décor, M = moule équivalent, A = variante.
    if (!'PMA'.includes(r.rel_type)) continue;
    for (const [a, b] of [[r.child_part_num, r.parent_part_num], ...(r.rel_type === 'P' ? [] : [[r.parent_part_num, r.child_part_num]])])
      near.set(a, (near.get(a) ?? new Set()).add(b));
  }
  const resolve = (p: string): string | null => {
    const low = p.toLowerCase();
    if (has(low)) return low;
    const base = low.replace(/p(r|at|b)?\d+[a-z]*$/, '');
    const tries = [base, ...[...(near.get(p) ?? [])].map((s) => s.toLowerCase()), low.replace(/[a-z]$/, ''), ...'abcd'.split('').map((s) => base + s)];
    return tries.find((t) => t && has(t)) ?? null;
  };
  const byCode = new Map(colors.map((c) => [c.code, c]));
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const map = new Map(table('colors').map((c) => {
    const hex = '#' + c.rgb, t = rgb(hex), clear = c.is_trans.startsWith('T') || c.is_trans === 't';
    const same = byCode.get(+c.id);
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace('gray', 'grey');
    if (same && norm(same.name) === norm(c.name)) return [c.id, +c.id];
    const best = colors.filter((k) => k.alpha < 1 === clear && !k.finish).map((k) => ({ k, d: rgb(k.hex).reduce((s, v, i) => s + (v - t[i]) ** 2, 0) })).sort((a, b) => a.d - b.d)[0];
    return [c.id, best?.k.code ?? 7];
  }) as [string, number][]);
  const ids = new Map([...inv].map(([n, i]) => [i.id, n]));
  const kits = new Map<string, Kit>();
  for (const n of nums) if (inv.has(n)) kits.set(n, { num: n, title: sets.get(n)!.name, year: +sets.get(n)!.year, lines: [], absent: [] });
  for (const r of table('inventory_parts')) {
    const n = ids.get(r.inventory_id);
    if (!n || /^t/i.test(r.is_spare)) continue;
    const k = kits.get(n)!, ref = resolve(r.part_num);
    if (!ref) k.absent.push({ ref: r.part_num, qty: +r.quantity });
    else {
      const color = map.get(r.color_id) ?? 7;
      const same = k.lines.find((l) => l.ref === ref && l.color === color);
      if (same) same.qty += +r.quantity;
      else k.lines.push({ ref, color, qty: +r.quantity });
    }
  }
  return [...kits.values()];
}
