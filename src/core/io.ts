// Fichiers .io de BrickLink Studio : une archive ZIP qui contient model.ldr, au format LDraw.
// Les anciennes versions de Studio la chiffrent (ZipCrypto, mot de passe connu) ; les récentes non.
import { inflateSync } from 'fflate';

const STUDIO_PASSWORD = 'soho0909';

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crcByte = (c: number, b: number) => (CRC[(c ^ b) & 0xff] ^ (c >>> 8)) >>> 0;

/** Chiffrement ZIP « traditionnel » (PKWARE). Symétrique : `decrypt` choisit le sens. */
export function zipCrypto(data: Uint8Array, password: string, decrypt: boolean) {
  let k0 = 0x12345678, k1 = 0x23456789, k2 = 0x34567890;
  const update = (b: number) => {
    k0 = crcByte(k0, b);
    k1 = (Math.imul((k1 + (k0 & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    k2 = crcByte(k2, k1 >>> 24);
  };
  for (const ch of password) update(ch.charCodeAt(0));
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const t = (k2 | 2) & 0xffff;
    const key = (Math.imul(t, t ^ 1) >>> 8) & 0xff;
    out[i] = data[i] ^ key;
    update(decrypt ? out[i] : data[i]);
  }
  return out;
}

/** Lit toutes les entrées d'une archive ZIP, chiffrées ou non. Les tailles viennent du répertoire central. */
export function readZip(bytes: Uint8Array, password = STUDIO_PASSWORD): Map<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Ce fichier .io n’est pas une archive lisible.');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Archive .io abîmée.');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 20, true), time = v.getUint16(p + 12, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/');
    p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    let data = bytes.subarray(start, start + size);
    if (flags & 1) {
      if (method === 99) throw new Error('Ce fichier .io utilise un chiffrement AES non pris en charge. Exporte-le depuis Studio en .ldr.');
      const plain = zipCrypto(data, password, true);
      // Le 12e octet de l'en-tête vérifie le mot de passe.
      if (plain[11] !== (flags & 8 ? time >>> 8 : crc >>> 24)) throw new Error('Ce fichier .io est protégé par un mot de passe inconnu.');
      data = plain.subarray(12);
    }
    if (method === 8) data = inflateSync(data);
    else if (method !== 0) throw new Error(`Compression ${method} non prise en charge dans ce fichier .io.`);
    out.set(name, data);
  }
  return out;
}

/** Le modèle d'un .io en texte LDraw ; ses pièces personnalisées y sont ajoutées comme fichiers intégrés. */
export function ioToLdraw(bytes: Uint8Array): string {
  const files = readZip(bytes);
  const dec = new TextDecoder();
  const main = [...files.keys()].find((n) => /(^|\/)model\.ldr$/i.test(n));
  if (!main) throw new Error('Ce fichier .io ne contient pas de modèle LDraw (model.ldr).');
  let text = dec.decode(files.get(main)).replace(/^﻿/, '');
  for (const [n, data] of files) {
    const m = /(?:^|\/)CustomParts\/(?:parts|p)\/(.+\.dat)$/i.exec(n);
    if (!m) continue;
    const body = dec.decode(data).replace(/^﻿/, '');
    text += `\n0 FILE ${m[1]}\n${/!?LDRAW_ORG/i.test(body) ? '' : '0 !LDRAW_ORG Unofficial_Part\n'}${body}\n0 NOFILE`;
  }
  return text;
}
