// Le dessin de la ville : des blocs droits, regroupés par pâté de maisons pour n'afficher que ce qu'on voit.
// Chaque bloc peut être effacé, et remplacé par des morceaux plus petits (la destruction).
import * as THREE from 'three';
import { PALETTE, BLOCKS, CONES, ICE, ROOF } from './ville-blocs.js?v=1';

export const SOLID = 1, WALL = 2, DETAIL = 4, GHOST = 8; // drapeaux d'un bloc, voir ville-blocs.js
const PITCH = 60;        // d'un pâté de maisons à l'autre (m)
const DETAIL_RANGE = 90; // les petits détails sont cachés plus loin que ça (m)
const SLIVER = 0.08;     // pas de morceau plus fin que ça

export const isGlass = color => PALETTE[color][3] === 1;
export const colorOf = color => new THREE.Color(...PALETTE[color].slice(0, 3));
const BYTES = PALETTE.map(c => c.slice(0, 3).map(x => Math.round(x * 255)));

// Une matière par sorte de bloc ; les couleurs sont dans les sommets.
export const MATERIALS = {
  mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
  brillant: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.3 }),
  lumiere: new THREE.MeshBasicMaterial({ vertexColors: true }),
  verre: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }),
  // les lignes blanches sont presque collées à la route : décalées pour ne pas scintiller de loin
  marquage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
};

// Les six faces : axe et côté (0 : -x, 1 : +x, 2 : -y, 3 : +y, 4 : -z, 5 : +z), puis leurs coins (0 : min, 1 : max)
const FACES = [
  [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
  [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]];

// Construit un objet à partir de faces à quatre coins
export class Quads {
  constructor(count) {
    this.position = new Float32Array(count * 12); this.normal = new Int8Array(count * 16); this.color = new Uint8Array(count * 16); this.count = 0;
  }
  quad(corners, normal, bytes) {
    const v = this.count * 4;
    for (let k = 0; k < 4; k++) {
      for (let a = 0; a < 3; a++) {
        this.position[(v + k) * 3 + a] = corners[k][a];
        this.normal[(v + k) * 4 + a] = Math.round(normal[a] * 127);
        this.color[(v + k) * 4 + a] = bytes[a];
      }
    }
    this.count++;
  }
  // un bloc droit ; mask : les faces à ne pas dessiner
  box(min, max, color, mask = 0) {
    const ends = [min, max], bytes = typeof color === 'number' ? BYTES[color] : color;
    for (let f = 0; f < 6; f++) {
      if (mask >> f & 1) continue;
      const normal = [0, 0, 0];
      normal[f >> 1] = f & 1 ? 1 : -1;
      this.quad(FACES[f].map(c => c.map((s, a) => ends[s][a])), normal, bytes);
    }
  }
  // un bloc tourné
  turned(center, half, quaternion, color) {
    const p = new THREE.Vector3();
    for (let f = 0; f < 6; f++) {
      const corners = FACES[f].map(c => p.set(...c.map((s, a) => (s ? 1 : -1) * half[a])).applyQuaternion(quaternion).add(center).toArray());
      p.set(0, 0, 0).setComponent(f >> 1, f & 1 ? 1 : -1).applyQuaternion(quaternion);
      this.quad(corners, p.toArray(), BYTES[color]);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry(), n = this.count;
    g.setAttribute('position', new THREE.BufferAttribute(this.position.subarray(0, n * 12), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.normal.subarray(0, n * 16), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.color.subarray(0, n * 16).map((x, i) => (i % 4 === 3 ? 255 : x)), 4, true));
    const index = new Uint32Array(n * 6);
    for (let q = 0; q < n; q++) writeQuad(index, q);
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return g;
  }
}
const writeQuad = (index, q) => [0, 1, 2, 0, 2, 3].forEach((k, i) => { index[q * 6 + i] = q * 4 + k; });

// Retire la boîte « cut » du bloc [min, max] : keep(min, max) reçoit chaque morceau qui reste.
// Renvoie la partie enlevée, ou null si rien n'est touché.
export function cutBox(min, max, cut, keep) {
  for (let a = 0; a < 3; a++) if (cut.min[a] >= max[a] - 1e-4 || cut.max[a] <= min[a] + 1e-4) return null;
  const size = [0, 1, 2].map(a => max[a] - min[a]), lo = [...min], hi = [...max];
  const give = (a, from, to) => { // pas de lamelle ridicule au bord d'un trou
    if (to - from < (size[a] > SLIVER ? SLIVER : 0.002)) return;
    const p = [...lo], q = [...hi];
    p[a] = from; q[a] = to;
    keep(p, q);
  };
  for (const a of [1, 0, 2]) {
    if (cut.min[a] > lo[a]) { give(a, lo[a], cut.min[a]); lo[a] = cut.min[a]; }
    if (cut.max[a] < hi[a]) { give(a, cut.max[a], hi[a]); hi[a] = cut.max[a]; }
  }
  return { min: lo, max: hi };
}

export class City {
  constructor(scene) {
    this.root = new THREE.Group();
    scene.add(this.root);
    // les blocs
    const raw = Uint8Array.from(atob(BLOCKS), c => c.charCodeAt(0)), view = new DataView(raw.buffer), count = raw.length / 15;
    this.min = []; this.max = [];
    this.color = new Uint8Array(count); this.flags = new Uint8Array(count); this.mask = new Uint8Array(count);
    this.start = new Uint32Array(count); this.quads = new Uint8Array(count); // la place de ses faces dans l'objet
    this.gone = new Uint8Array(count); // effacé (remplacé par ses morceaux)
    for (let i = 0; i < count; i++) {
      const at = k => view.getInt16(i * 15 + k * 2, true) / 200;
      this.min.push([at(0), at(1), at(2)]); this.max.push([at(3), at(4), at(5)]);
      [this.color[i], this.flags[i], this.mask[i]] = raw.subarray(i * 15 + 12, i * 15 + 15);
    }
    // par pâté de maisons, et par sorte
    const groups = new Map();
    const put = (chunk, layer, item) => {
      const key = `${chunk}|${layer}`;
      if (!groups.has(key)) groups.set(key, { chunk, layer, ids: [], cones: [] });
      groups.get(key)[typeof item === 'number' ? 'ids' : 'cones'].push(item);
    };
    for (let i = 0; i < count; i++) {
      if (this.flags[i] & GHOST) continue;
      const kind = PALETTE[this.color[i]][3], [a, b] = [this.min[i], this.max[i]];
      const chunk = b[0] - a[0] > 100 || kind > 1 ? 'ville' : `${Math.round((a[0] + b[0]) / 2 / PITCH)},${Math.round((a[2] + b[2]) / 2 / PITCH)}`;
      put(chunk, ['mat', 'verre', 'lumiere', 'marquage'][kind] + (kind === 0 && this.flags[i] & DETAIL ? '+' : ''), i);
    }
    for (const c of CONES) put(`${Math.round(c[0] / PITCH)},${Math.round(c[2] / PITCH)}`, 'mat+', c);
    this.layers = [...groups.values()].map(g => this.build(g));
    this.buildRoof();
    this.buildLogo();
  }

  build({ chunk, layer, ids, cones }) {
    const out = new Quads(ids.length * 6 + cones.length * 4), box = new THREE.Box3();
    for (const i of ids) {
      this.start[i] = out.count;
      out.box(this.min[i], this.max[i], this.color[i], this.mask[i]);
      this.quads[i] = out.count - this.start[i];
      box.expandByPoint(new THREE.Vector3(...this.min[i])).expandByPoint(new THREE.Vector3(...this.max[i]));
    }
    for (const [x, y, z, r, length] of cones) for (let k = 0; k < 4; k++) { // un glaçon : une pyramide à l'envers
      const a = k * Math.PI / 2, b = a + Math.PI / 2, m = a + Math.PI / 4, tip = [x, y - length, z];
      out.quad([[x + Math.cos(a) * r, y, z + Math.sin(a) * r], [x + Math.cos(b) * r, y, z + Math.sin(b) * r], tip, tip], [Math.cos(m), 0, Math.sin(m)], BYTES[ICE]);
    }
    const material = MATERIALS[layer.replace('+', '')], mesh = new THREE.Mesh(out.geometry(), material);
    mesh.castShadow = layer === 'mat'; mesh.receiveShadow = layer !== 'lumiere';
    const patch = new THREE.Mesh(new THREE.BufferGeometry(), material); // les morceaux des murs cassés
    patch.castShadow = mesh.castShadow; patch.receiveShadow = mesh.receiveShadow; patch.visible = false;
    this.root.add(mesh, patch);
    return { chunk, detail: layer.endsWith('+'), breakable: ids.some(i => this.flags[i] & WALL), ids, box, mesh, patch, pieces: [], dirty: false };
  }

  // le toit en pente du grand bâtiment
  buildRoof() {
    const out = new Quads(ROOF.faces.length), a = new THREE.Vector3(), b = new THREE.Vector3(), middle = new THREE.Vector3();
    const inside = new THREE.Vector3(...ROOF.lo).add(new THREE.Vector3(...ROOF.hi)).multiplyScalar(0.5).setY(ROOF.lo[1] + 0.5);
    for (const face of ROOF.faces) {
      let corners = face.length === 4 ? face : [...face, face[2]];
      a.set(...corners[1]).sub(b.set(...corners[0])); middle.set(...corners[2]).sub(b);
      a.cross(middle).normalize();
      if (a.dot(b.sub(inside)) < 0) { corners = [...corners].reverse(); a.negate(); }
      out.quad(corners, a.toArray(), BYTES[ROOF.color]);
    }
    const mesh = new THREE.Mesh(out.geometry(), MATERIALS.mat);
    mesh.castShadow = mesh.receiveShadow = true;
    this.root.add(mesh);
  }

  // « MONKEY KAIZEN » écrit sur le ring
  buildLogo() {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 96 }), g = canvas.getContext('2d');
    g.font = '700 92px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#cc3f51';
    g.fillText('MONKEY KAIZEN', 512, 52, 1010);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(5.9, 0.553).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    mesh.position.set(0, 1.585, 0);
    mesh.receiveShadow = true;
    this.root.add(mesh);
  }

  // cache les petits détails des pâtés de maisons lointains
  update(eyes) {
    for (const l of this.layers) if (l.detail) {
      l.mesh.visible = l.box.distanceToPoint(eyes) < DETAIL_RANGE;
      l.patch.visible = l.mesh.visible && l.pieces.length > 0;
    }
  }

  // efface ou redessine un bloc
  show(layer, i, on) {
    this.gone[i] = on ? 0 : 1;
    const { index } = layer.mesh.geometry, from = this.start[i] * 6, size = this.quads[i] * 6;
    if (on) for (let q = 0; q < this.quads[i]; q++) writeQuad(index.array, this.start[i] + q);
    else index.array.fill(0, from, from + size);
    if (size) index.addUpdateRange(from, size);
    index.needsUpdate = true;
  }

  // enlève ces boîtes des murs ; renvoie ce qui a été enlevé : [{ min, max, color }]
  carve(cuts) {
    const removed = [], lo = [0, 1, 2].map(a => Math.min(...cuts.map(c => c.min[a])) - 0.02), hi = [0, 1, 2].map(a => Math.max(...cuts.map(c => c.max[a])) + 0.02);
    const near = (min, max) => min[0] < hi[0] && max[0] > lo[0] && min[1] < hi[1] && max[1] > lo[1] && min[2] < hi[2] && max[2] > lo[2];
    const slice = piece => {
      let list = [piece];
      for (const cut of cuts) list = list.flatMap(p => {
        const rest = [], part = cutBox(p.min, p.max, cut, (min, max) => rest.push({ ...p, min, max }));
        if (!part) return [p];
        removed.push({ ...part, color: p.color });
        return rest;
      });
      return list;
    };
    for (const layer of this.layers) {
      const { box } = layer;
      if (!near(box.min.toArray(), box.max.toArray()) || layer.chunk === 'ville') continue;
      const before = layer.pieces.length, fresh = [];
      layer.pieces = layer.pieces.flatMap(p => (p.wall && near(p.min, p.max) ? slice(p) : [p]));
      for (const i of layer.ids) {
        if (this.gone[i] || !near(this.min[i], this.max[i])) continue;
        const piece = { min: this.min[i], max: this.max[i], color: this.color[i], wall: !!(this.flags[i] & WALL) };
        const list = piece.wall ? slice(piece) : [piece];
        // pas coupé, mais le trou peut dévoiler une de ses faces cachées : on le redessine en entier
        if (list[0] === piece && !this.mask[i]) continue;
        this.show(layer, i, false);
        fresh.push(...list);
      }
      layer.pieces.push(...fresh);
      layer.dirty ||= fresh.length > 0 || layer.pieces.length !== before || removed.length > 0;
    }
    return removed;
  }

  // envoie les morceaux à la carte graphique
  refresh() {
    for (const layer of this.layers) {
      if (!layer.dirty) continue;
      layer.dirty = false;
      const out = new Quads(layer.pieces.length * 6);
      layer.pieces.forEach(p => out.box(p.min, p.max, p.color));
      layer.patch.geometry.dispose();
      layer.patch.geometry = out.geometry();
      layer.patch.visible = layer.mesh.visible && out.count > 0;
    }
  }

  // la ville comme neuve
  restore() {
    for (const layer of this.layers) {
      if (!layer.pieces.length && !layer.ids.some(i => this.gone[i])) continue;
      for (const i of layer.ids) if (this.gone[i]) this.show(layer, i, true);
      layer.pieces = [];
      layer.dirty = true;
    }
  }
}
