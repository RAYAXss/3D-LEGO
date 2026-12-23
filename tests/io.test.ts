import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, strToU8 } from 'fflate';
import { ioToLdraw, readZip, zipCrypto } from '../src/core/io.ts';
import { parseModel } from '../src/core/ldraw.ts';

const crc32 = (b: Uint8Array) => {
  let c = ~0;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
  return ~c >>> 0;
};
/** Archive ZIP minimale, comme celles de Studio : compressée, chiffrée ou non. */
function makeZip(files: Record<string, string>, password?: string) {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = strToU8(text), crc = crc32(raw), nm = strToU8(name);
    let data = deflateSync(raw);
    if (password) {
      const head = new Uint8Array(12).map((_, i) => (i * 37 + 11) & 0xff);
      head[11] = crc >>> 24;
      const both = new Uint8Array(12 + data.length);
      both.set(head); both.set(data, 12);
      data = zipCrypto(both, password, false);
    }
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(6, password ? 1 : 0, true); h.setUint16(8, 8, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, raw.length, true); h.setUint16(26, nm.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(8, password ? 1 : 0, true); c.setUint16(10, 8, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nm, data);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, Object.keys(files).length, true); e.setUint16(10, Object.keys(files).length, true);
  e.setUint32(12, size, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

const MODEL = '0 Petit test\n0 Author: Test\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n0 STEP\n1 1 0 -24 0 1 0 0 0 1 0 0 0 1 mybrick.dat\n0 STEP\n';
const CUSTOM = '0 Ma brique\n4 16 0 0 0 10 0 0 10 0 10 0 0 10\n';

for (const password of [undefined, 'soho0909']) {
  test(`.io ${password ? 'chiffré' : 'en clair'} : model.ldr et pièces personnalisées`, () => {
    const zip = makeZip({ '.info': '{}', 'model2.ldr': 'faux', 'model.ldr': MODEL, 'CustomParts/parts/mybrick.dat': CUSTOM }, password);
    assert.equal(new TextDecoder().decode(readZip(zip).get('model.ldr')), MODEL);
    const m = parseModel(ioToLdraw(zip), () => false);
    assert.equal(m.title, 'Petit test');
    assert.equal(m.steps.length, 2);
    assert.deepEqual(m.items.map((i) => [i.ref, i.color]), [['3001', 4], ['mybrick', 1]]);
    assert.ok(m.inline.has('mybrick.dat'));
  });
}

test('.io avec un autre mot de passe : erreur claire', () => {
  assert.throws(() => readZip(makeZip({ 'model.ldr': MODEL }, 'autre')), /mot de passe/);
});
