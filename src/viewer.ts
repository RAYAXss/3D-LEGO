import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { LColor, PartGeom } from './core/ldraw.ts';
import type { PackModel } from './core/pack.ts';

export type Colors = Map<number, LColor>;
/** 0x2RRGGBB : couleurs directes LDraw. */
export function colorOf(colors: Colors, code: number): LColor {
  const c = colors.get(code);
  if (c) return c;
  const hex = code >= 0x2000000 ? '#' + (code & 0xffffff).toString(16).padStart(6, '0') : '#9ba19d';
  return { code, name: code >= 0x2000000 ? hex : `Couleur ${code}`, hex, edge: '#333333', alpha: 1, finish: '' };
}

/** Sommets dépliés avec normales lissées sous 32° ; `fixed` = facettes à couleur imposée (décors). */
function buildGeometry(g: PartGeom, colors: Colors) {
  const nt = g.index.length / 3;
  const fn = new Float32Array(nt * 3);
  const P = g.pos, I = g.index;
  const nv = P.length / 3;
  const head = new Int32Array(nv + 1);
  for (let i = 0; i < I.length; i++) head[I[i] + 1]++;
  for (let i = 0; i < nv; i++) head[i + 1] += head[i];
  const fill = head.slice(), adj = new Uint32Array(I.length);
  for (let t = 0; t < nt; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l;
    for (let k = 0; k < 3; k++) adj[fill[I[t * 3 + k]]++] = t;
  }
  const make = (start: number, count: number, tint?: (i: number) => number[]) => {
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
    const col = tint ? new Float32Array(count * 3) : null;
    for (let i = 0; i < count; i++) {
      const v = I[start + i], t = ((start + i) / 3) | 0;
      pos.set(P.subarray(v * 3, v * 3 + 3), i * 3);
      let x = 0, y = 0, z = 0;
      for (let j = head[v]; j < head[v + 1]; j++) {
        const o = adj[j];
        if (fn[t * 3] * fn[o * 3] + fn[t * 3 + 1] * fn[o * 3 + 1] + fn[t * 3 + 2] * fn[o * 3 + 2] > 0.848) {
          x += fn[o * 3]; y += fn[o * 3 + 1]; z += fn[o * 3 + 2];
        }
      }
      nor[i * 3] = x; nor[i * 3 + 1] = y; nor[i * 3 + 2] = z;
      if (col) col.set(tint!(start + i), i * 3);
    }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    b.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (col) b.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return b;
  };
  const main = g.groups.find((x) => x.color === 16);
  const rest = g.groups.filter((x) => x.color !== 16);
  const n0 = main?.count ?? 0;
  const tint = new THREE.Color();
  const edges = new THREE.BufferGeometry();
  const ep = new Float32Array(g.edges.length * 3);
  g.edges.forEach((v, i) => ep.set(P.subarray(v * 3, v * 3 + 3), i * 3));
  edges.setAttribute('position', new THREE.BufferAttribute(ep, 3));
  return {
    body: n0 ? make(0, n0) : null,
    fixed: rest.length
      ? make(n0, I.length - n0, (i) => tint.set(colorOf(colors, rest.find((r) => i >= r.start && i < r.start + r.count)!.color).hex).toArray())
      : null,
    edges: g.edges.length ? edges : null,
  };
}

/** Segments instanciés : three.js sait les dessiner dès lors que l'objet se présente comme une ligne. */
class InstancedLines extends THREE.InstancedMesh {
  isLine = true;
  isLineSegments = true;
  constructor(g: THREE.BufferGeometry, m: THREE.Material, n: number) {
    super(g, m, n);
    (this as any).isMesh = false;
  }
  raycast() {}
}

function lights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.7));
  const k = new THREE.DirectionalLight(0xffffff, 2.2);
  k.position.set(-1, 2, 1.2);
  const f = new THREE.DirectionalLight(0xffffff, 0.7);
  f.position.set(1.5, 0.4, -1);
  scene.add(k, f);
}

interface Batch {
  /** Instances de ce lot, dans l'ordre de montage. */
  ids: Uint32Array;
  meshes: THREE.InstancedMesh[];
  alpha: number;
  metal: number;
}

const UP = new THREE.Vector3(0, 1, 0);

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 1, 100000);
  controls: OrbitControls;
  root = new THREE.Group();
  /** Position dans le montage, en étapes (décimales = pose en cours). */
  time = 0;
  playing = false;
  /** Étapes par seconde. */
  speed = 2;
  /** Rotation automatique autour du modèle, en radians par seconde (vignettes au survol). */
  spin = 0;
  onTime?: () => void;
  onPick?: (instance: number | null) => void;
  private batches: Batch[] = [];
  private slot: { b: Batch; i: number }[] = [];
  private base: Float32Array = new Float32Array();
  private pack?: PackModel;
  private colors?: Colors;
  private stepStart = new Uint32Array(1);
  private moving = new Set<number>();
  private center = new THREE.Vector3();
  private radius = 100;
  private hull: number[] = [];
  private view = new THREE.Vector3(-0.75, 0.62, 1);
  private explode = 0;
  private picked: { i: number; c: THREE.Color } | null = null;
  private dirty = true;
  private last = 0;
  private raf = 0;
  private ro: ResizeObserver;
  private el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.append(this.renderer.domElement);
    lights(this.scene);
    this.root.rotation.x = Math.PI; // LDraw : Y vers le bas
    this.scene.add(this.root);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => (this.dirty = true));
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    let down = [0, 0];
    this.renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e);
    });
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (t - this.last) / 1000);
      this.last = t;
      if (this.playing) {
        this.seek(this.time + dt * this.speed);
        if (this.time >= this.steps) this.playing = false;
        this.onTime?.();
      }
      if (this.spin) {
        const t = this.controls.target, c = this.camera.position;
        c.sub(t).applyAxisAngle(UP, this.spin * dt).add(t);
        this.camera.lookAt(t);
        this.dirty = true;
      }
      if (this.dirty) this.render();
    };
    this.raf = requestAnimationFrame(loop);
  }

  get steps() { return this.pack?.steps.length ?? 0; }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.el;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }
  render() {
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    this.root.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      m.geometry?.dispose();
      (m.material as THREE.Material)?.dispose?.();
      if (m.isInstancedMesh) m.dispose();
    });
    this.root.clear();
    this.batches = [];
    this.moving.clear();
    this.picked = null;
  }

  show(pack: PackModel, colors: Colors, flat = false) {
    this.view = flat ? new THREE.Vector3(-0.22, 1, 0.62) : new THREE.Vector3(-0.75, 0.62, 1);
    this.clear();
    this.pack = pack;
    this.colors = colors;
    const n = pack.items.length / 3;
    this.slot = new Array(n);
    this.hull = [];
    const lines: THREE.LineBasicMaterial[] = [];
    this.base = pack.mats;
    this.stepStart = new Uint32Array(pack.steps.length + 1).fill(n);
    for (let i = n - 1; i >= 0; i--) this.stepStart[pack.items[i * 3 + 2]] = i;
    for (let s = pack.steps.length - 1; s >= 0; s--) this.stepStart[s] = Math.min(this.stepStart[s], this.stepStart[s + 1]);

    const lots = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const c = colorOf(colors, pack.items[i * 3 + 1]);
      const metal = /chrome|metal|pearl/.test(c.finish) ? 1 : 0;
      const k = `${pack.items[i * 3]}|${c.alpha < 1 ? c.alpha.toFixed(2) : 1}|${metal}`;
      const l = lots.get(k);
      if (l) l.push(i);
      else lots.set(k, [i]);
    }
    const geo = new Map<number, ReturnType<typeof buildGeometry>>();
    const box = new THREE.Box3();
    const m4 = new THREE.Matrix4(), col = new THREE.Color();
    for (const [k, ids] of lots) {
      const [part, alpha, metal] = k.split('|').map(Number);
      let g = geo.get(part);
      if (!g) geo.set(part, (g = buildGeometry(pack.geoms[part], colors)));
      const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide, roughness: metal ? 0.38 : 0.5, metalness: metal ? 0.35 : 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...o,
      });
      const b: Batch = { ids: Uint32Array.from(ids), meshes: [], alpha, metal };
      const add = (kind: string, mesh: THREE.InstancedMesh, tint?: (c: LColor) => string) => {
        mesh.frustumCulled = false;
        mesh.userData.kind = kind;
        if (tint) ids.forEach((id, j) => mesh.setColorAt(j, col.set(tint(colorOf(colors, pack.items[id * 3 + 1])))));
        mesh.userData.batch = b;
        b.meshes.push(mesh);
        this.root.add(mesh);
      };
      if (g.body) add('body', new THREE.InstancedMesh(g.body, std(alpha < 1 ? { transparent: true, opacity: Math.max(0.45, alpha), depthWrite: false } : {}), ids.length), (c) => c.hex);
      if (g.fixed) add('fixed', new THREE.InstancedMesh(g.fixed, std({ vertexColors: true }), ids.length));
      if (g.edges) add('edge', new InstancedLines(g.edges, (lines.push(new THREE.LineBasicMaterial({ transparent: true })), lines.at(-1)!), ids.length), (c) => (/^#/.test(c.edge) ? c.edge : '#333333'));
      this.batches.push(b);
      const pb = new THREE.Box3().setFromArray(pack.geoms[part].pos);
      ids.forEach((id, i) => {
        this.slot[id] = { b, i };
        const wb = pb.clone().applyMatrix4(this.matrix(id, m4));
        box.union(wb);
        for (let q = 0; q < 8; q++) this.hull.push(q & 1 ? wb.max.x : wb.min.x, q & 2 ? wb.max.y : wb.min.y, q & 4 ? wb.max.z : wb.min.z);
      });
    }
    box.getCenter(this.center);
    this.radius = box.getSize(new THREE.Vector3()).length() / 2 || 50;
    // Les grands modèles se voient de loin : des arêtes franches les noirciraient.
    for (const l of lines) l.opacity = Math.max(0.14, Math.min(0.7, 260 / this.radius));
    this.explode = 0;
    this.placeAll();
    this.time = -1;
    this.seek(this.steps);
    this.frame();
  }

  /** Cadre au plus juste sur les pièces, pas sur la boîte englobante. */
  frame(dir = this.view) {
    this.resize();
    const cam = this.camera;
    const target = new THREE.Vector3(this.center.x, -this.center.y, -this.center.z);
    cam.position.copy(dir).normalize().add(target);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), p = new THREE.Vector3();
    cam.matrixWorld.extractBasis(X, Y, Z);
    const ty = Math.tan((cam.fov * Math.PI) / 360) * 0.88, tx = Math.tan((cam.fov * Math.PI) / 360) * cam.aspect * 0.94;
    let d = 10;
    for (let k = 0; k < 4; k++) {
      let r = -Infinity, l = -Infinity, u = -Infinity, w = -Infinity;
      for (let i = 0; i < this.hull.length; i += 3) {
        p.set(this.hull[i], -this.hull[i + 1], -this.hull[i + 2]).sub(target);
        const x = p.dot(X), y = p.dot(Y), z = p.dot(Z);
        r = Math.max(r, x / tx + z); l = Math.max(l, -x / tx + z);
        u = Math.max(u, y / ty + z); w = Math.max(w, -y / ty + z);
      }
      d = Math.max((r + l) / 2, (u + w) / 2);
      target.addScaledVector(X, ((r - l) / 2) * tx).addScaledVector(Y, ((u - w) / 2) * ty);
    }
    cam.near = Math.max(1, d / 200);
    cam.far = d * 12;
    cam.position.copy(dir).normalize().multiplyScalar(d).add(target);
    cam.updateProjectionMatrix();
    this.controls.target.copy(target);
    this.controls.update();
    this.dirty = true;
  }

  /** Recule la caméra pour que le modèle reste entier quelle que soit sa rotation (voir `spin`). */
  frameOrbit(k = 0.92) {
    const cam = this.camera, t = this.controls.target;
    const half = Math.min(cam.fov, (2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect) * 180) / Math.PI) * (Math.PI / 360);
    // Jamais plus près que le cadrage serré de frame() : la vue de départ reste celle de la vignette.
    const d = Math.max(cam.position.distanceTo(t), (this.radius / Math.sin(half)) * k);
    cam.position.sub(t).setLength(d).add(t);
    cam.near = Math.max(1, d / 200);
    cam.far = d * 12;
    cam.updateProjectionMatrix();
    this.dirty = true;
  }

  private matrix(id: number, out: THREE.Matrix4, lift = 0) {
    const a = this.base, o = id * 12, e = this.explode;
    const c = this.center;
    return out.set(
      a[o + 3], a[o + 4], a[o + 5], a[o] + (a[o] - c.x) * e,
      a[o + 6], a[o + 7], a[o + 8], a[o + 1] + (a[o + 1] - c.y) * e * 1.6 - lift,
      a[o + 9], a[o + 10], a[o + 11], a[o + 2] + (a[o + 2] - c.z) * e,
      0, 0, 0, 1,
    );
  }
  private place(id: number, lift: number, m = new THREE.Matrix4()) {
    const { b, i } = this.slot[id];
    this.matrix(id, m, lift);
    for (const x of b.meshes) {
      x.setMatrixAt(i, m);
      x.instanceMatrix.needsUpdate = true;
    }
  }
  private placeAll() {
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.slot.length; i++) this.place(i, 0, m);
    for (const b of this.batches) for (const x of b.meshes) x.boundingSphere = null;
    this.dirty = true;
  }
  setExplode(v: number) {
    this.explode = v;
    this.placeAll();
    this.moving.clear();
    this.seek(this.time);
  }

  seek(t: number) {
    this.time = Math.max(0, Math.min(this.steps, t));
    const s = Math.floor(this.time), f = this.time - s;
    const from = this.stepStart[Math.min(s, this.steps)], to = this.stepStart[Math.min(s + 1, this.steps)];
    let visible = from;
    const now = new Set<number>();
    if (f > 0) {
      const n = to - from, drop = Math.max(60, this.radius * 0.35);
      for (let j = 0; j < n; j++) {
        const p = (f - (j / n) * 0.55) / 0.45;
        if (p <= 0) break;
        visible++;
        if (p < 1) {
          this.place(from + j, drop * (1 - p) ** 3);
          now.add(from + j);
        }
      }
    }
    for (const id of this.moving) if (!now.has(id)) this.place(id, 0);
    this.moving = now;
    for (const b of this.batches) {
      let lo = 0, hi = b.ids.length;
      while (lo < hi) { const q = (lo + hi) >> 1; if (b.ids[q] < visible) lo = q + 1; else hi = q; }
      for (const m of b.meshes) { m.count = lo; m.visible = lo > 0; }
    }
    this.dirty = true;
  }

  private pick(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    for (const b of this.batches) for (const m of b.meshes) m.boundingSphere = null;
    const hit = ray.intersectObjects(this.root.children.filter((c) => c.visible), false)[0];
    this.select(hit ? (hit.object.userData.batch as Batch).ids[hit.instanceId!] : null);
  }
  /** Couleurs LEGO, ou rendu imprimé : PLA mat et opaque, tout dans la couleur `mono` si elle est donnée. */
  setPrinted(printed: boolean, mono?: string) {
    const pack = this.pack, colors = this.colors;
    if (!pack || !colors) return;
    const picked = this.picked?.i ?? null;
    this.picked = null;
    const one = printed ? mono : undefined;
    const col = new THREE.Color();
    const edge = one ? '#' + new THREE.Color(one).multiplyScalar(0.42).getHexString() : '';
    for (const b of this.batches) for (const m of b.meshes) {
      const c = (j: number) => colorOf(colors, pack.items[b.ids[j] * 3 + 1]);
      const mat = m.material as THREE.MeshStandardMaterial;
      if (m.userData.kind === 'edge') {
        for (let j = 0; j < b.ids.length; j++) m.setColorAt(j, col.set(edge || (/^#/.test(c(j).edge) ? c(j).edge : '#333333')));
        m.instanceColor!.needsUpdate = true;
        continue;
      }
      if (m.userData.kind === 'body') {
        for (let j = 0; j < b.ids.length; j++) m.setColorAt(j, col.set(one ?? c(j).hex));
        m.instanceColor!.needsUpdate = true;
        const glass = !printed && b.alpha < 1;
        mat.transparent = glass;
        mat.opacity = glass ? Math.max(0.45, b.alpha) : 1;
        mat.depthWrite = !glass;
      } else {
        mat.vertexColors = !one;
        mat.color.set(one ?? '#ffffff');
      }
      mat.metalness = !printed && b.metal ? 0.35 : 0;
      mat.roughness = printed ? 0.68 : b.metal ? 0.38 : 0.5;
      mat.needsUpdate = true;
    }
    if (picked !== null) this.select(picked);
    this.dirty = true;
  }

  select(id: number | null) {
    const paint = (i: number, c: THREE.Color) => {
      const { b, i: j } = this.slot[i];
      const m = b.meshes[0];
      if (!m.instanceColor) return;
      m.setColorAt(j, c);
      m.instanceColor.needsUpdate = true;
    };
    if (this.picked) paint(this.picked.i, this.picked.c);
    this.picked = null;
    if (id !== null) {
      const { b, i } = this.slot[id];
      const c = new THREE.Color();
      if (b.meshes[0].instanceColor) b.meshes[0].getColorAt(i, c);
      this.picked = { i: id, c };
      paint(id, new THREE.Color('#ff7a00'));
    }
    this.dirty = true;
    this.onPick?.(id);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.clear();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

/** Un pack minimal d'une seule pièce, pour la fiche du catalogue. */
export const singlePart = (geom: PartGeom, color: number): PackModel => ({
  title: '', author: '', theme: '', steps: ['pièce'], geoms: [geom], parts: [{ ref: '', canon: '', name: '', size: [0, 0, 0] }],
  items: new Uint32Array([0, color, 0]), mats: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
});

// ------------------------------------------------ vignettes de pièces

let mini: { r: THREE.WebGLRenderer; s: THREE.Scene; c: THREE.OrthographicCamera } | null = null;
const shots = new Map<string, string>();
export function partThumb(key: string, geom: PartGeom, color: number, colors: Colors): string {
  const k = `${key}|${color}`;
  const hit = shots.get(k);
  if (hit) return hit;
  if (!mini) {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setSize(144, 144);
    const s = new THREE.Scene();
    lights(s);
    mini = { r, s, c: new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000) };
  }
  const { r, s, c } = mini;
  const g = buildGeometry(geom, colors);
  const col = colorOf(colors, color);
  const grp = new THREE.Group();
  const std = { side: THREE.DoubleSide, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
  const mats: THREE.Material[] = [];
  const mat = <T extends THREE.Material>(m: T) => (mats.push(m), m);
  if (g.body) grp.add(new THREE.Mesh(g.body, mat(new THREE.MeshStandardMaterial({ ...std, color: col.hex, transparent: col.alpha < 1, opacity: Math.max(0.5, col.alpha) }))));
  if (g.fixed) grp.add(new THREE.Mesh(g.fixed, mat(new THREE.MeshStandardMaterial({ ...std, vertexColors: true }))));
  if (g.edges) grp.add(new THREE.LineSegments(g.edges, mat(new THREE.LineBasicMaterial({ color: /^#/.test(col.edge) ? col.edge : '#333' }))));
  grp.rotation.x = Math.PI;
  s.add(grp);
  const b = new THREE.Box3().setFromObject(grp);
  const o = b.getCenter(new THREE.Vector3()), rad = b.getSize(new THREE.Vector3()).length() / 2;
  c.left = c.bottom = -rad; c.right = c.top = rad;
  c.position.set(-0.7, 0.75, -1).normalize().multiplyScalar(rad * 4).add(o);
  c.far = rad * 8;
  c.lookAt(o);
  c.updateProjectionMatrix();
  r.render(s, c);
  s.remove(grp);
  g.body?.dispose(); g.fixed?.dispose(); g.edges?.dispose();
  mats.forEach((m) => m.dispose());
  const url = r.domElement.toDataURL();
  shots.set(k, url);
  return url;
}
