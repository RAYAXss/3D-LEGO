// Écriture OBJ et 3MF (mm, Z en haut), lisibles par Bambu Studio et OrcaSlicer.
import { strToU8, zipSync } from 'fflate';
import type { Mesh } from './brick.ts';

export interface PlacedMesh {
  id: string;
  name: string;
  color: string;
  mesh: Mesh;
  at: { x: number; y: number; rot: boolean }[];
}
const f = (v: number) => String(+v.toFixed(4));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Sans `at`, l'objet est écrit une seule fois, centré sur l'origine. */
export function toOBJ(parts: PlacedMesh[]): string {
  const out = ['# BrickForge 3D - unites : mm, Z vers le haut'];
  let base = 1;
  for (const p of parts) {
    const spots = p.at.length ? p.at : [{ x: 0, y: 0, rot: false }];
    spots.forEach((s, k) => {
      out.push(`o ${p.id}${spots.length > 1 ? `_${k + 1}` : ''}`);
      const v = p.mesh.pos;
      for (let i = 0; i < v.length; i += 3) {
        const [x, y] = s.rot ? [-v[i + 1], v[i]] : [v[i], v[i + 1]];
        out.push(`v ${f(x + s.x)} ${f(y + s.y)} ${f(v[i + 2])}`);
      }
      const t = p.mesh.index;
      for (let i = 0; i < t.length; i += 3) out.push(`f ${t[i] + base} ${t[i + 1] + base} ${t[i + 2] + base}`);
      base += v.length / 3;
    });
  }
  return out.join('\n') + '\n';
}

export function to3MF(parts: PlacedMesh[], title: string): Uint8Array {
  const colors = [...new Set(parts.map((p) => p.color))];
  const x: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="fr" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `<metadata name="Title">${esc(title)}</metadata><metadata name="Application">BrickForge 3D</metadata>`,
    '<resources><basematerials id="1">',
    ...colors.map((c) => `<base name="PLA ${esc(c)}" displaycolor="${esc(c.toUpperCase())}FF"/>`),
    '</basematerials>',
  ];
  parts.forEach((p, i) => {
    x.push(`<object id="${i + 2}" type="model" name="${esc(p.name)}" pid="1" pindex="${colors.indexOf(p.color)}"><mesh><vertices>`);
    const v = p.mesh.pos, t = p.mesh.index;
    for (let k = 0; k < v.length; k += 3) x.push(`<vertex x="${f(v[k])}" y="${f(v[k + 1])}" z="${f(v[k + 2])}"/>`);
    x.push('</vertices><triangles>');
    for (let k = 0; k < t.length; k += 3) x.push(`<triangle v1="${t[k]}" v2="${t[k + 1]}" v3="${t[k + 2]}"/>`);
    x.push('</triangles></mesh></object>');
  });
  x.push('</resources><build>');
  parts.forEach((p, i) => {
    for (const s of p.at.length ? p.at : [{ x: 0, y: 0, rot: false }])
      x.push(`<item objectid="${i + 2}" transform="${s.rot ? '0 1 0 -1 0 0' : '1 0 0 0 1 0'} 0 0 1 ${f(s.x)} ${f(s.y)} 0"/>`);
  });
  x.push('</build></model>');
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(x.join('\n')),
  }, { level: 6 });
}
