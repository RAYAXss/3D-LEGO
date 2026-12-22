import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const LDRAW_DIR = process.env.LDRAW_DIR ?? path.join(ROOT, 'vendor/ldraw-parts-library');

export function openLibrary() {
  const base = path.join(LDRAW_DIR, 'complete/ldraw');
  const files = new Map<string, string>();
  for (const [dir, prefix] of [['parts', ''], ['parts/s', 's/'], ['p', ''], ['p/48', '48/'], ['p/8', '8/']]) {
    for (const f of fs.readdirSync(path.join(base, dir))) {
      const key = prefix + f.toLowerCase();
      if (/\.dat$/i.test(f) && !files.has(key)) files.set(key, path.join(base, dir, f));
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
  const partFiles = fs.readdirSync(path.join(base, 'parts')).filter((f) => /\.dat$/i.test(f)).map((f) => f.toLowerCase());
  return { files, src, partFiles };
}
export const titleOf = (text: string) =>
  text.slice(0, 300).split('\n')[0].replace(/^\uFEFF?0\s+/, '').replace(/\s+/g, ' ').trim();
