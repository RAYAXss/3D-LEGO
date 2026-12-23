// Ajoute à models.json ce qu'il faut pour trier et juger les plans sans ouvrir chaque fichier :
//   colors : couleurs distinctes ;
//   hard   : pièces impossibles en PLA (pneus, souples, électriques, tissu) ;
//   soft   : pièces délicates en PLA (rondes, fines, articulées, maillage à vérifier) ;
//   grams  : PLA imprimé avec les réglages conseillés, pièces impossibles exclues.
//   node scripts/enrich.ts        (après scripts/bake.ts ; quelques minutes : chaque pièce est refermée une fois)
import fs from 'node:fs';
import { gunzipSync } from 'fflate';
import { attachFits, commonGeoms, decodeFits, decodePack, resolvePack } from '../src/core/pack.ts';
import { plaFit, preparePart, type PlaFit } from '../src/core/print.ts';
import { initUnion } from '../src/core/union.ts';

// Fusion des coques (Manifold), comme dans le site.
await initUnion();

const DIR = 'public/data';
const read = (f: string) => decodePack(gunzipSync(fs.readFileSync(`${DIR}/${f}`)));
const common = commonGeoms(read('common.bin'));
const fits = decodeFits(gunzipSync(fs.readFileSync(`${DIR}/fits.bin`)));
const models = JSON.parse(fs.readFileSync(`${DIR}/models.json`, 'utf8'));
const seen = new Map<string, { fit: PlaFit; grams: number }>();
const t0 = Date.now();
models.forEach((m: any, k: number) => {
  const p = attachFits(resolvePack(read(`models/${m.slug}.bin`), common), m.slug, fits);
  const info = p.parts.map((x, i) => {
    let r = seen.get(x.ref);
    if (!r) {
      if (x.flex || plaFit(x.name) === 'non') r = { fit: 'non', grams: 0 };
      else {
        const pp = preparePart(x.name, p.geoms[i], 0.1);
        r = { fit: plaFit(x.name, pp.quality), grams: pp.grams };
      }
      seen.set(x.ref, r);
    }
    return r;
  });
  const colors = new Set<number>();
  let hard = 0, soft = 0, grams = 0;
  for (let i = 0; i < p.items.length; i += 3) {
    colors.add(p.items[i + 1]);
    const r = info[p.items[i]];
    if (r.fit === 'non') hard++;
    else if (r.fit === 'delicate') soft++;
    grams += r.grams;
  }
  Object.assign(m, { colors: colors.size, hard: hard || undefined, soft: soft || undefined, grams: Math.round(grams) });
  if (k % 100 === 0) console.log(`${k}/${models.length}, ${seen.size} pièces, ${Math.round((Date.now() - t0) / 1000)} s`);
});
fs.writeFileSync(`${DIR}/models.json`, '[\n' + models.map((m: object) => JSON.stringify(m)).join(',\n') + '\n]\n');
console.log(`${models.length} plans enrichis`);
