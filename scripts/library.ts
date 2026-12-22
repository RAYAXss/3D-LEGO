import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const VENDOR = process.env.VENDOR_DIR ?? path.join(ROOT, 'vendor');
export const COLORS = path.join(VENDOR, 'ldraw/LDConfig.ldr');

/** Pièces officielles d'abord, puis non officielles. */
export function openLibrary() {
  const files = new Map<string, string>();
  const partFiles: string[] = [];
  for (const base of ['ldraw', 'unofficial'].map((d) => path.join(VENDOR, d)))
    for (const [dir, prefix] of [['parts', ''], ['parts/s', 's/'], ['p', ''], ['p/48', '48/'], ['p/8', '8/']]) {
      const full = path.join(base, dir);
      if (!fs.existsSync(full)) continue;
      for (const f of fs.readdirSync(full)) {
        const key = prefix + f.toLowerCase();
        if (!/\.dat$/i.test(f) || files.has(key)) continue;
        files.set(key, path.join(full, f));
        if (dir === 'parts') partFiles.push(key);
      }
    }
  const cache = new Map<string, string>();
  const src = (n: string) => {
    let t = cache.get(n);
    if (t === undefined) {
      const f = files.get(n);
      if (!f) return null;
      cache.set(n, (t = fs.readFileSync(f, 'utf8')));
    }
    return t;
  };
  return { files, src, partFiles };
}
export const titleOf = (text: string) =>
  text.slice(0, 300).split('\n')[0].replace(/^\uFEFF?0\s+/, '').replace(/\s+/g, ' ').trim();

/** Lit une table Rebrickable (CSV gzip, champs entre guillemets possibles). */
export function table(name: string): Record<string, string>[] {
  const lines = gunzipSync(fs.readFileSync(path.join(VENDOR, `rebrickable/${name}.csv.gz`))).toString('utf8').split(/\r?\n/);
  const cells = (l: string) => (l.includes('"') ? [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')) : l.split(','));
  const head = cells(lines[0]);
  return lines.slice(1).filter(Boolean).map((l) => {
    const c = cells(l);
    return Object.fromEntries(head.map((h, i) => [h, c[i] ?? '']));
  });
}
