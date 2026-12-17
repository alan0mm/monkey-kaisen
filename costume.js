// Le costume du personnage « Yuji » : cheveux roses, uniforme sombre, capuche rouge.
// Les vêtements sont une copie du corps un peu gonflée, qui suit les mêmes os ; cheveux et capuche sont accrochés aux os.
// À construire quand le singe est dans sa pose de repos. Coordonnées du modèle : y vers le haut, regard vers +Z.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const CLOTH = new THREE.MeshStandardMaterial({ color: 0x1b2140, roughness: 0.85 });
const RED = new THREE.MeshStandardMaterial({ color: 0xc4161c, roughness: 0.8 });
const HAIR = new THREE.MeshStandardMaterial({ color: 0xff8fa6, roughness: 0.7, flatShading: true });
const GOLD = new THREE.MeshStandardMaterial({ color: 0xe0b040, roughness: 0.35, metalness: 0.6 });
const SKULL = V(0, 1.9, 0.03); // le centre de la tête
const shared = new Map();      // les formes sont les mêmes pour tous les singes
const once = (key, make) => shared.get(key) ?? shared.set(key, make()).get(key);

// une partie du corps, gonflée : keep(point) dit quels sommets garder
function shell(mesh, grow, keep) {
  const { index, attributes } = mesh.geometry, { position, normal } = attributes, geometry = new THREE.BufferGeometry();
  const p = V(0, 0, 0), n = V(0, 0, 0), points = new Float32Array(position.count * 3), kept = [];
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    kept.push(keep(p));
    p.addScaledVector(n.fromBufferAttribute(normal, i), grow).toArray(points, i * 3);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
  for (const name of ['normal', 'skinIndex', 'skinWeight']) if (attributes[name]) geometry.setAttribute(name, attributes[name]);
  const list = index ? Array.from(index.array) : points.map((_, i) => i).slice(0, position.count), faces = [];
  for (let i = 0; i < list.length; i += 3) if (kept[list[i]] && kept[list[i + 1]] && kept[list[i + 2]]) faces.push(list[i], list[i + 1], list[i + 2]);
  geometry.setIndex(faces);
  return geometry;
}

// des mèches pointues sur le dessus et l'arrière du crâne
function spikes(head) {
  const { position } = head.geometry.attributes, points = [], parts = [];
  for (let i = 0; i < position.count; i++) points.push(V(0, 0, 0).fromBufferAttribute(position, i).sub(SKULL));
  for (let i = 0; i < 90; i++) { // directions bien réparties (spirale)
    const y = 1 - (i + 0.5) / 90 * 1.15, a = i * 2.39996, r = Math.sqrt(Math.max(0, 1 - y * y));
    const dir = V(r * Math.cos(a), y, r * Math.sin(a));
    if (y < (dir.z > 0 ? 0.55 : 0.55 + dir.z * 0.75)) continue; // pas sur le visage ni les oreilles
    const near = points.filter(p => p.angleTo(dir) < 0.2);
    if (!near.length) continue;
    const at = Math.max(...near.map(p => p.length())), wild = Math.sin(i * 12.9) * 0.5 + 0.5, length = 0.13 + 0.07 * wild;
    const lean = dir.clone().add(V(Math.sin(i * 7.1) * 0.25, 0.3, dir.z > 0.2 ? 0.45 : -0.2)).normalize();
    const cone = new THREE.ConeGeometry(0.062, length, 5).translate(0, length / 2 - 0.035, 0);
    cone.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), lean));
    const root = dir.multiplyScalar(at - 0.01).add(SKULL);
    parts.push(cone.translate(root.x, root.y, root.z));
  }
  return mergeGeometries(parts);
}

function hood() {
  const collar = new THREE.TorusGeometry(0.2, 0.065, 8, 20).rotateX(Math.PI / 2).rotateX(0.3).scale(1.05, 1, 1).translate(0, 1.6, 0.0);
  const back = new THREE.SphereGeometry(0.2, 14, 10).scale(1.1, 0.85, 0.5).rotateX(-0.25).translate(0, 1.5, -0.25);
  return mergeGeometries([collar, back]);
}

// Mob : cheveux noirs « au bol », uniforme noir
const MOB_CLOTH = new THREE.MeshStandardMaterial({ color: 0x111116, roughness: 0.8 });
const MOB_HAIR = new THREE.MeshStandardMaterial({ color: 0x15110e, roughness: 0.55 });

// renvoie wear(style) : 0 rien, 1 Yuji, 2 Mob
export function makeCostume(root, bones, firstPerson) {
  const styles = { 1: [], 2: [] }, meshes = {}, scale = root.scale.x, inModel = bone => bone.getWorldPosition(V(0, 0, 0)).sub(root.position).divideScalar(scale);
  root.traverse(o => { if (o.isMesh) meshes[o.name] = o; });
  let pieces = null;
  const dress = (name, material, grow, keep, key = name) => {
    const body = meshes[name];
    if (!body) return;
    // la tête n'est pas déformée par les os, elle est juste accrochée au sien
    const mesh = new (body.isSkinnedMesh ? THREE.SkinnedMesh : THREE.Mesh)(once(key, () => shell(body, grow, keep)), material);
    mesh.position.copy(body.position); mesh.quaternion.copy(body.quaternion); mesh.scale.copy(body.scale);
    if (body.isSkinnedMesh) mesh.bind(body.skeleton, body.bindMatrix);
    mesh.frustumCulled = false;
    body.parent.add(mesh);
    pieces.push(mesh);
  };
  const pin = (bone, key, make, material) => {
    const mesh = new THREE.Mesh(once(key, make), material);
    bone.updateWorldMatrix(true, false);
    mesh.applyMatrix4(bone.matrixWorld.clone().invert().multiply(root.matrixWorld));
    mesh.frustumCulled = false;
    bone.add(mesh);
    pieces.push(mesh);
  };
  const button = () => new THREE.SphereGeometry(0.028, 10, 8).translate(0.13, 1.45, 0.29);
  for (const [style, cloth] of [[1, CLOTH], [2, MOB_CLOTH]]) {
    pieces = styles[style];
    for (const s of ['G', 'D']) { // les manches s'arrêtent au poignet
      const hand = inModel(bones[`Main_${s}`]), up = inModel(bones[`AvantBras_${s}`]).sub(hand).normalize();
      dress(`Bras_${s}`, cloth, 0.016, p => p.clone().sub(hand).dot(up) > 0.06, `Bras_${s}`);
    }
    if (firstPerson) continue;
    dress('Torse_Mesh', cloth, 0.018, () => true);
    dress('Bassin_Mesh', cloth, 0.018, () => true);
    pin(bones.Torse, 'bouton', button, GOLD);
    if (style === 1) {
      dress('Tete_Mesh', HAIR, 0.012, p => p.y > (p.z > 0 ? 1.99 + p.z * 0.2 : 1.99 + p.z * 0.9), 'cheveux');
      if (meshes.Tete_Mesh) pin(bones.Tete, 'meches', () => spikes(meshes.Tete_Mesh), HAIR);
      pin(bones.Torse, 'capuche', hood, RED);
    } else dress('Tete_Mesh', MOB_HAIR, 0.035, p => p.y > (p.z > 0.05 ? 1.97 + p.z * 0.05 : 1.8), 'bol');
  }
  return style => [1, 2].forEach(k => styles[k].forEach(p => { p.visible = k === style; }));
}
