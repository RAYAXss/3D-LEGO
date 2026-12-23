import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { unzipSync, strFromU8 } from 'fflate';
import { flattenPart, parseModel, bounds } from '../src/core/ldraw.ts';
import { brickSpec, makeBrick } from '../src/core/brick.ts';
import { floatingIslands, openRatio, packPlates, preparePart, slicerPreset, volume, BEDS } from '../src/core/print.ts';
import { to3MF, toOBJ } from '../src/core/export.ts';
import { FIT, FIT_STRIDE, growth } from '../src/core/fit.ts';
import { isFlex, joinHoses } from '../src/core/hose.ts';
import { solidify } from '../src/core/solidify.ts';
import { attachFits, commonGeoms, decodeFits, decodePack, encodeFits, encodePack, resolvePack } from '../src/core/pack.ts';
import { initUnion } from '../src/core/union.ts';

// Fusion des coques (Manifold), comme dans le site.
await initUnion();

/** Chaque arête doit être partagée par exactement deux triangles de sens opposés. */
function manifold(index: Uint32Array) {
  const e = new Map<string, number>();
  for (let i = 0; i < index.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const key = `${index[i + k]}>${index[i + ((k + 1) % 3)]}`;
      e.set(key, (e.get(key) ?? 0) + 1);
    }
  for (const [k, n] of e) {
    const [a, b] = k.split('>');
    if (n !== 1 || e.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

test('les briques paramétriques sont étanches et aux bonnes cotes', () => {
  for (const [name, w, d, h] of [
    ['Brick 2 x 4', 31.8, 15.8, 11.3], ['Brick 1 x 1', 7.8, 7.8, 11.3], ['Plate 1 x 8', 63.8, 7.8, 4.9],
    ['Plate 6 x 12', 95.8, 47.8, 4.9], ['Tile 2 x 2 with Groove', 15.8, 15.8, 3.2],
  ] as const)
    for (const fit of [0, 0.1, 0.25]) {
      const m = makeBrick(brickSpec(name)!, fit);
      assert.ok(manifold(m.index), `${name} fit ${fit}`);
      const b = bounds(m.pos);
      [w, d, h].forEach((v, i) => assert.ok(Math.abs(b.max[i] - b.min[i] - v) < 1e-3, `${name} axe ${i}`));
      assert.ok(openRatio(m) === 0);
    }
  assert.equal(brickSpec('Brick 2 x 4 with Holes'), null);
  assert.ok(volume(makeBrick(brickSpec('Brick 2 x 4')!)) < 31.8 * 15.8 * 9.6 * 0.6);
});

test('BFC : les faces d’un cube restent orientées vers l’extérieur', () => {
  const box = ['0 Box', '0 BFC CERTIFY CCW', '4 16 -1 -1 -1 1 -1 -1 1 -1 1 -1 -1 1', '4 16 -1 1 1 1 1 1 1 1 -1 -1 1 -1',
    '4 16 -1 -1 1 1 -1 1 1 1 1 -1 1 1', '4 16 1 -1 -1 -1 -1 -1 -1 1 -1 1 1 -1', '4 16 1 -1 1 1 -1 -1 1 1 -1 1 1 1', '4 16 -1 -1 -1 -1 -1 1 -1 1 1 -1 1 -1'].join('\n');
  const signed = (g: { pos: Float32Array; index: Uint32Array }) => {
    let v = 0;
    for (let i = 0; i < g.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => g.pos.subarray(g.index[i + k] * 3, g.index[i + k] * 3 + 3));
      v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
    return v / 6;
  };
  const src = (n: string) => (n === 'box.dat' ? box : n === 'mir.dat' ? '0 M\n0 BFC CERTIFY CCW\n1 16 0 0 0 -1 0 0 0 1 0 0 0 1 box.dat' : null);
  const a = signed(flattenPart('box.dat', src)), b = signed(flattenPart('mir.dat', src));
  assert.ok(Math.abs(Math.abs(a) - 8) < 1e-6);
  assert.ok(Math.abs(a - b) < 1e-6, 'miroir : même orientation');
});

test('MPD : sous-ensembles, couleurs héritées et étapes', () => {
  const m = parseModel('0 FILE a.ldr\n0 Nom\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 b.ldr\n0 STEP\n1 1 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n0 FILE b.ldr\n0 b\n1 16 10 0 0 1 0 0 0 1 0 0 0 1 3003.DAT\n', () => false);
  assert.deepEqual(m.items.map((i) => [i.ref, i.color, i.step, i.m[0]]), [['3003', 4, 0, 10], ['3001', 1, 1, 0]]);
  assert.deepEqual(m.steps, ['b', 'assemblage']);
});

test('planches : rien ne se chevauche ni ne déborde, aucune pièce perdue', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ key: 'k' + i, group: i % 3 ? 'a' : 'b', w: 10 + ((i * 7) % 90), d: 6 + ((i * 5) % 40), h: 10, qty: 1 + (i % 9) }));
  for (const bed of BEDS) {
    const { plates, rejected } = packPlates(items, bed);
    assert.equal(rejected.length, 0);
    assert.equal(plates.reduce((n, p) => n + p.items.length, 0), items.reduce((n, i) => n + i.qty, 0));
    for (const { items: it } of plates)
      it.forEach((a, i) => {
        const [ax0, ay0, ax1, ay1] = bed.area ?? [0, 0, bed.w, bed.d];
        assert.ok(a.x - a.w / 2 >= ax0 + 7.99 && a.x + a.w / 2 <= ax1 - 7.99 && a.y - a.d / 2 >= ay0 + 7.99 && a.y + a.d / 2 <= ay1 - 7.99, bed.id);
        // Zones interdites (coupe-filament des X1 et P1…) : 8 mm de distance au moins.
        for (const [x0, y0, x1, y1] of bed.exclude ?? [])
          assert.ok(a.x + a.w / 2 <= x0 - 7.99 || a.x - a.w / 2 >= x1 + 7.99 || a.y + a.d / 2 <= y0 - 7.99 || a.y - a.d / 2 >= y1 + 7.99, `${bed.id} zone interdite`);
        for (const b of it.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.d + b.d) / 2);
      });
  }
  assert.equal(packPlates([{ key: 'x', group: 'a', w: 400, d: 10, h: 5, qty: 1 }], BEDS[1]).rejected.length, 1);
});

test('tout en une couleur : un seul groupe, pas plus de plateaux que par couleur', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ key: 'k' + i, group: 'c' + (i % 6), w: 8 + ((i * 11) % 60), d: 8 + ((i * 7) % 30), h: 10, qty: 1 + (i % 12) }));
  for (const bed of BEDS) {
    const mono = packPlates(items.map((it) => ({ ...it, group: 'une' })), bed);
    const color = packPlates(items, bed);
    assert.deepEqual([...new Set(mono.plates.map((p) => p.group))], ['une']);
    assert.ok(mono.plates.length <= color.plates.length);
    assert.equal(mono.plates.reduce((n, p) => n + p.items.length, 0), items.reduce((n, i) => n + i.qty, 0));
  }
});

test('préréglage Bambu Studio : hérite d’un préréglage système 0,12 mm', () => {
  for (const bed of BEDS) {
    const p = JSON.parse(slicerPreset(bed));
    assert.equal(p.type, 'process');
    assert.match(p.inherits, /^0\.12mm Fine @BBL /);
    assert.equal(p.layer_height, '0.12');
    assert.ok(p.compatible_printers.length);
  }
});

test('exports 3MF et OBJ cohérents', () => {
  const mesh = makeBrick(brickSpec('Plate 1 x 1')!);
  const p = [{ id: '3024', name: 'Plate <1 x 1>', color: '#c91a09', mesh, at: [{ x: 20, y: 20, rot: false }, { x: 40, y: 20, rot: true }] }];
  const xml = strFromU8(unzipSync(to3MF(p, 'T'))['3D/3dmodel.model']);
  assert.equal(xml.match(/<triangle /g)!.length, mesh.index.length / 3);
  assert.equal(xml.match(/<item /g)!.length, 2);
  assert.ok(!xml.includes('<1 x 1>'));
  const obj = toOBJ(p);
  assert.equal(obj.match(/^v /gm)!.length, (mesh.pos.length / 3) * 2);
  assert.equal(Math.max(...obj.match(/^f .*$/gm)!.flatMap((l) => l.slice(2).split(' ').map(Number))), (mesh.pos.length / 3) * 2);
});

test('données livrées : le pack du destroyer se relit et se prépare', () => {
  const read = (f: string) => decodePack(gunzipSync(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url))));
  const common = commonGeoms(read('common.bin'));
  const pack = resolvePack(read('models/10030-imperial-star-destroyer.bin'), common);
  assert.equal(pack.items.length / 3, 3037);
  const again = resolvePack(decodePack(encodePack(pack)), common);
  assert.deepEqual(again.mats, pack.mats);
  assert.deepEqual(again.items, pack.items);
  assert.ok(attachFits(pack, '', decodeFits(gunzipSync(fs.readFileSync(new URL('../public/data/fits.bin', import.meta.url))))).geoms.some((x) => x.fits?.length));
  const g = pack.geoms[5], h = again.geoms[5];
  assert.deepEqual(h.index, g.index);
  g.pos.forEach((v, i) => assert.ok(Math.abs(v - h.pos[i]) < 0.02));
  const r = preparePart(pack.parts[5].name, g, 0.1);
  assert.ok(r.grams > 0 && bounds(r.mesh.pos).min[2] === 0);
});

test('données livrées : chaque plan listé existe et toutes ses géométries se résolvent', () => {
  const root = new URL('../public/data/', import.meta.url);
  const read = (f: string) => decodePack(gunzipSync(fs.readFileSync(new URL(f, root))));
  const models = JSON.parse(fs.readFileSync(new URL('models.json', root), 'utf8'));
  const common = commonGeoms(read('common.bin'));
  assert.equal(new Set(models.map((m: any) => m.slug)).size, models.length);
  assert.equal(fs.readdirSync(new URL('models/', root)).length, models.length);
  for (const m of models) {
    const p = resolvePack(read(`models/${m.slug}.bin`), common);
    assert.equal(p.items.length / 3, m.pieces, m.slug);
    assert.ok(p.mats.every(Number.isFinite), m.slug);
    assert.ok(fs.existsSync(new URL(`thumbs/${m.slug}.webp`, root)), `vignette ${m.slug}`);
  }
});

test('jeu réglable : seules les surfaces d’emboîtement bougent, de la valeur prévue', () => {
  const read = (f: string) => gunzipSync(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
  const fits = decodeFits(read('fits.bin'));
  assert.deepEqual(decodeFits(encodeFits(fits)), fits);
  const common = commonGeoms(decodePack(read('common.bin')));
  const get = (ref: string) => ({ ...common.get(ref)!, fits: fits.get(ref)! });
  const kinds = (ref: string) => { const f = get(ref).fits, k: number[] = []; for (let i = 0; i < f.length; i += FIT_STRIDE) k.push(f[i]); return new Set(k); };
  assert.deepEqual(kinds('4519'), new Set([FIT.axle]));
  assert.ok(kinds('3713').has(FIT.axleHole) && !kinds('3713').has(FIT.axle));
  assert.deepEqual(kinds('3039'), new Set([FIT.hole, FIT.solid, FIT.tube]));
  // Axe : couché, sa section de 4,8 mm perd le jeu entier (la moitié de chaque côté), pas sa longueur.
  const [a0, a2] = [0, 0.2].map((fit) => preparePart('Technic Axle  3', get('4519'), fit).size);
  assert.ok(a0[0] > 23 && Math.abs(a0[2] - 4.8) < 0.01, `axe posé debout : ${a0}`);
  assert.ok(Math.abs(a0[2] - a2[2] - 0.2) < 0.005 && Math.abs(a0[0] - a2[0]) < 0.005, `${a0} ${a2}`);
  // Pente : même volume extérieur, tenons plus fins et creux plus larges, donc moins de matière.
  const s0 = preparePart('Slope Brick 45 2 x 2', get('3039'), 0), s2 = preparePart('Slope Brick 45 2 x 2', get('3039'), 0.2);
  s0.size.forEach((v, i) => assert.ok(Math.abs(v - s2.size[i]) < 0.005));
  assert.ok(s2.grams < s0.grams && s0.fitted);
  assert.ok(Math.abs(growth(FIT.tube, 0.1) - (4 * Math.SQRT2 - 5.6 - 0.1)) < 1e-9);
  // Les deux restent un seul volume fermé, quel que soit le jeu.
  assert.ok(manifold(s0.mesh.index) && manifold(s2.mesh.index));
  assert.equal(solidify(s2.mesh).open, 0);
});

test('tuyaux : les segments qui se touchent deviennent une seule pièce, sans bouger', () => {
  const seg = '0 LSynth Hose Segment\n0 BFC CERTIFY CCW\n4 16 -1 0 -1 1 0 -1 1 10 1 -1 10 1';
  const brick = '0 Brick 1 x 1\n4 16 -10 0 -10 10 0 -10 10 24 10 -10 24 10';
  const line = (x: number, ref: string, c = 0) => `1 ${c} ${x} 0 0 0 1 0 1 0 0 0 0 1 ${ref}`;
  const hose = [0, 10, 20, 30].map((x) => line(x, 'seg.dat')).join('\n');
  const mpd = `0 FILE a.ldr\n0 a\n1 4 0 50 0 1 0 0 0 1 0 0 0 1 brick.dat\n0 STEP\n1 16 5 0 0 1 0 0 0 1 0 0 0 1 h.ldr\n1 16 5 90 0 0 0 1 0 1 0 -1 0 0 h.ldr\n0 FILE h.ldr\n0 h\n${hose}\n0 STEP\n${line(200, 'seg.dat')}\n${line(210, 'seg.dat')}\n`;
  const src = (n: string) => ({ 'seg.dat': seg, 'brick.dat': brick })[n] ?? null;
  const extent = (m: ReturnType<typeof parseModel>) => {
    const all: number[] = [];
    for (const i of m.items) {
      const g = flattenPart(i.ref + '.dat', (n) => m.inline.get(n) ?? src(n)).pos;
      for (let v = 0; v < g.length; v += 3) for (let k = 0; k < 3; k++) all.push(i.m[k] + i.m[3 + k * 3] * g[v] + i.m[4 + k * 3] * g[v + 1] + i.m[5 + k * 3] * g[v + 2]);
    }
    return bounds(all);
  };
  const m = parseModel(mpd, () => false);
  const before = extent(m);
  assert.equal(m.items.length, 13);
  assert.equal(joinHoses(m, src), 8);
  // Une brique, puis deux tuyaux de deux longueurs, chacun posé deux fois.
  assert.equal(m.items.length, 5);
  assert.deepEqual(m.items.map((i) => isFlex(i.ref)).filter(Boolean).length, 4);
  assert.equal(new Set(m.items.map((i) => i.ref)).size, 3);
  assert.equal(Math.max(...m.items.map((i) => i.step)), m.steps.length - 1);
  const after = extent(m);
  [...before.min, ...before.max].forEach((v, i) => assert.ok(Math.abs(v - [...after.min, ...after.max][i]) < 1e-3));
});

test('plateaux : chaque pièce exportée reste dans le plateau, marge comprise, pour chaque imprimante', () => {
  const read = (f: string) => gunzipSync(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
  const common = commonGeoms(decodePack(read('common.bin')));
  const fits = decodeFits(read('fits.bin'));
  const parts = [['3001', 'Brick 2 x 4'], ['3937', 'Hinge 1 x 2 Base'], ['3039', 'Slope Brick 45 2 x 2'], ['4519', 'Technic Axle  3'], ['3034', 'Plate 2 x 8']]
    .map(([ref, name]) => preparePart(name, { ...common.get(ref)!, fits: fits.get(ref) }, 0.1));
  for (const bed of BEDS) {
    const { plates } = packPlates(parts.map((p, i) => ({ key: String(i), group: 'g', w: p.size[0], d: p.size[1], h: p.size[2], qty: 40 })), bed, 3);
    for (const plate of plates) {
      const placed = parts.map((p, i) => ({ id: String(i), name: '', color: '#888888', mesh: p.mesh, at: plate.items.filter((it) => it.key === String(i)).map(({ x, y, rot }) => ({ x, y, rot })) })).filter((p) => p.at.length);
      for (const text of [toOBJ(placed), strFromU8(unzipSync(to3MF(placed, 't'))['3D/3dmodel.model'])]) {
        const pts: number[][] = [];
        if (text.startsWith('#')) for (const l of text.split('\n')) { if (l.startsWith('v ')) pts.push(l.slice(2).split(' ').map(Number)); }
        else {
          // 3MF : on applique les transformations des éléments de construction aux sommets de chaque objet.
          const objs = new Map<string, number[][]>();
          for (const m of text.matchAll(/<object id="(\d+)"[\s\S]*?<\/object>/g)) objs.set(m[1], [...m[0].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((v) => [+v[1], +v[2], +v[3]]));
          for (const it of text.matchAll(/<item objectid="(\d+)" transform="([^"]+)"/g)) {
            const t = it[2].split(' ').map(Number);
            for (const [x, y, z] of objs.get(it[1])!) pts.push([x * t[0] + y * t[3] + z * t[6] + t[9], x * t[1] + y * t[4] + z * t[7] + t[10], z]);
          }
        }
        const [ax0, ay0, ax1, ay1] = bed.area ?? [0, 0, bed.w, bed.d];
        for (const [x, y, z] of pts) {
          assert.ok(x >= ax0 + 7.9 && x <= ax1 - 7.9 && y >= ay0 + 7.9 && y <= ay1 - 7.9 && z >= -1e-6 && z <= bed.h, `${bed.id} : sommet hors plateau ${x} ${y} ${z}`);
          for (const [x0, y0, x1, y1] of bed.exclude ?? []) assert.ok(x <= x0 - 7.9 || x >= x1 + 7.9 || y <= y0 - 7.9 || y >= y1 + 7.9, `${bed.id} : sommet à moins de 8 mm de la zone interdite ${x} ${y}`);
        }
      }
    }
  }
});

test('pièces préparées : un seul volume fermé, sans arête à quatre facettes, sans îlot flottant', () => {
  const read = (f: string) => gunzipSync(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
  const common = commonGeoms(decodePack(read('common.bin')));
  const fits = decodeFits(read('fits.bin'));
  for (const [ref, name] of [['3937', 'Hinge 1 x 2 Base'], ['3938', 'Hinge 1 x 2 Top'], ['11211', 'Brick 1 x 2 with Two Studs on One Side'], ['3062b', 'Brick 1 x 1 Round with Hollow Stud'], ['11833', 'Plate 4 x 4 Round with 2 x 2 Round Hole']]) {
    const p = preparePart(name, { ...common.get(ref)!, fits: fits.get(ref) }, 0.1);
    assert.ok(manifold(p.mesh.index), `${ref} non-manifold`);
    assert.deepEqual(floatingIslands(p.mesh), [], `${ref} îlots flottants`);
    assert.equal(p.supports, false, ref);
  }
});
