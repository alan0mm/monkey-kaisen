// La map : chaque élément crée à la fois le visuel et sa collision.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from './locomotion.js';

const C = {
  grass: 0x5f9a3f, rock: 0x9a6a5a, cliff: 0xb4674a, stone: 0xd9b98a, stoneDark: 0xb98f63,
  bark: 0x6b3f2c, leaf: 0x2f8f5b, leafLight: 0x79b84a, wood: 0xc98a4b, ice: 0xa5ecff,
};

export const SPAWN = new THREE.Vector3(0, 0.9, 25);

export function buildWorld(scene) {
  const physics = new PhysicsWorld();
  const pieces = [];
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // Teinte légèrement chaque triangle pour l'aspect « low poly »
  function paint(geometry, color, variation = 0.07) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    const count = g.attributes.position.count, colors = new Float32Array(count * 3), base = new THREE.Color(color);
    for (let i = 0; i < count; i += 3) {
      const k = 1 + (rand() - 0.5) * 2 * variation;
      for (let j = 0; j < 3; j++) colors.set([base.r * k, base.g * k, base.b * k], (i + j) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pieces.push(g);
  }
  function place(geometry, pos, quat, color, variation) {
    if (quat) geometry.applyQuaternion(quat);
    geometry.translate(pos.x, pos.y, pos.z);
    paint(geometry, color, variation);
  }
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));

  function box(x, y, z, w, h, d, color, { quat, slip, variation } = {}) {
    place(new THREE.BoxGeometry(w, h, d), V(x, y, z), quat, color, variation);
    physics.add({ type: 'box', pos: V(x, y, z), quat, half: V(w / 2, h / 2, d / 2), slip });
  }
  function cylinder(x, y, z, radius, height, color, { quat, sides = 16 } = {}) {
    place(new THREE.CylinderGeometry(radius, radius, height, sides), V(x, y, z), quat, color);
    physics.add({ type: 'cyl', pos: V(x, y, z), quat, radius, halfHeight: height / 2 });
  }
  function boulder(x, y, z, radius) {
    place(new THREE.IcosahedronGeometry(radius, 3), V(x, y, z), null, C.rock, 0.09);
    physics.add({ type: 'sphere', pos: V(x, y, z), radius });
  }
  function between(a, b, radius, color) {
    const dir = b.clone().sub(a), mid = a.clone().add(b).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
    cylinder(mid.x, mid.y, mid.z, radius, dir.length(), color, { quat, sides: 10 });
  }
  function bridge(a, b, width) {
    const dir = b.clone().sub(a), mid = a.clone().add(b).multiplyScalar(0.5);
    const yaw = Math.atan2(dir.x, dir.z), pitch = -Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    box(mid.x, mid.y, mid.z, width, 0.2, dir.length(), C.wood, { quat });
  }

  // --- Sol ---
  const ground = new THREE.PlaneGeometry(76, 76, 38, 38).rotateX(-Math.PI / 2);
  paint(ground, C.grass, 0.11);
  physics.add({ type: 'box', pos: V(0, -2, 0), half: V(40, 2, 40) });

  // --- Falaises tout autour, et murs invisibles derrière ---
  for (let side = 0; side < 4; side++) {
    const angle = side * Math.PI / 2;
    for (let i = -4; i <= 4; i++) {
      const h = 9 + rand() * 6, p = V(i * 8, h / 2 - 0.5, -36 - rand() * 1.5).applyAxisAngle(V(0, 1, 0), angle);
      box(p.x, p.y, p.z, 8.8, h, 5, C.cliff, { quat: euler(0, angle + (rand() - 0.5) * 0.22, 0), variation: 0.12 });
    }
    const w = V(0, 30, -39.5).applyAxisAngle(V(0, 1, 0), angle);
    physics.add({ type: 'box', pos: w, quat: euler(0, angle, 0), half: V(42, 34, 1) });
  }

  // --- Temple central ---
  box(0, 0.8, 0, 15, 1.6, 15, C.stone);
  box(0, 2.4, 0, 11, 1.6, 11, C.stoneDark);
  box(0, 4, 0, 7.4, 1.6, 7.4, C.stone);
  for (const [x, z] of [[-2.8, -2.8], [2.8, -2.8], [-2.8, 2.8], [2.8, 2.8]]) cylinder(x, 6.6, z, 0.4, 3.6, C.stoneDark);
  box(0, 8.65, 0, 7.4, 0.5, 7.4, C.stone);
  box(0, 9.4, 0, 3.4, 1, 3.4, C.stoneDark);
  for (const x of [-4.5, 4.5]) box(x, 2.1, 9.2, 1.2, 4.2, 1.2, C.stoneDark);

  // --- Canyon : deux murs pour grimper en rebondissant ---
  box(-27, 5, -6, 2.4, 10, 15, C.cliff, { variation: 0.14 });
  box(-22.3, 4.5, -6, 2.4, 9, 15, C.cliff, { variation: 0.14 });
  box(-24.65, 9.2, -10, 3.4, 0.3, 1.2, C.wood);

  // --- Toboggan de glace (surface glissante, comme Surface.cs) ---
  const slope = 0.42;
  box(24, 4.15, 6, 5, 0.6, 20, C.ice, { quat: euler(slope, 0, 0), slip: 0.95, variation: 0.04 });
  box(24, 7.9, -5.2, 5, 0.5, 4.4, C.wood);
  for (const x of [22, 26]) box(x, 3.8, -5.2, 0.6, 7.6, 0.6, C.bark);
  box(24, 1, -9.5, 4, 2, 2.6, C.wood);
  box(25.5, 2.6, -8.6, 2, 5.2, 1.6, C.wood);

  // --- Arbres : tronc et plateaux de feuilles en escalier ---
  const treeTops = [];
  function tree(x, z, h, r) {
    cylinder(x, h / 2, z, r, h, C.bark);
    let angle = rand() * 6.28;
    for (const [k, size] of [[0.3, 1.5], [0.52, 1.7], [0.75, 1.5]]) {
      const reach = r + size * 0.8, px = x + Math.cos(angle) * reach, pz = z + Math.sin(angle) * reach, y = h * k;
      between(V(x, y - 0.9, z), V(px, y - 0.1, pz), 0.14, C.bark);
      cylinder(px, y, pz, size, 0.5, k > 0.5 ? C.leafLight : C.leaf);
      angle += 2.2;
    }
    cylinder(x, h, z, r + 0.9, 0.7, C.leafLight);
    cylinder(x, h + 0.6, z, r + 0.3, 0.6, C.leaf);
    treeTops.push(V(x, h + 1.7, z));
  }
  tree(-11, 20, 8, 0.6);
  tree(11, 19, 9.5, 0.7);
  tree(-21, 13, 12, 0.85);
  tree(-13, 8.5, 10, 0.65);
  tree(13, 7, 11, 0.7);
  tree(-12, -14, 11, 0.75);
  tree(0, -16, 14, 1);
  tree(12, -15, 12, 0.8);
  tree(20, -22, 9, 0.65);
  tree(-22, -23, 12, 0.8);
  tree(5, -27, 9, 0.6);
  tree(-8, -26, 10, 0.7);
  tree(21, 24, 10, 0.75);
  tree(-23, 26, 9, 0.7);

  // --- Cabane et ponts ---
  bridge(V(4.1, 8.5, 0), V(12, 7.2, 5.8), 1.5);
  bridge(V(-4.1, 8.5, 0), V(-12, 6.4, 7.6), 1.5);
  bridge(V(0, 8.5, -4), V(0, 9.4, -14.8), 1.5);

  // --- Rochers ---
  for (const [x, z, r] of [[-5, 17, 1.1], [6, 15, 1.4], [-17, 2, 1.8], [17, -2, 1.5], [-9, -8.5, 1.3], [9.5, -9, 1.6],
    [-15, 29, 1.9], [14, 29, 1.6], [28, -28, 2.6], [-29, -29, 2.2], [-30, 8, 2], [16, 14, 1.2], [29, 17, 2]]) boulder(x, r * 0.35, z, r);

  const mesh = new THREE.Mesh(mergeGeometries(pieces), new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);

  // --- Ciel et lumière ---
  const sky = new THREE.SphereGeometry(160, 24, 16), top = new THREE.Color(0x2f8fb8), horizon = new THREE.Color(0xffd39a);
  const sp = sky.attributes.position, sc = new Float32Array(sp.count * 3), tmp = new THREE.Color();
  for (let i = 0; i < sp.count; i++) tmp.copy(horizon).lerp(top, THREE.MathUtils.smoothstep(sp.getY(i) / 160, 0, 0.6)).toArray(sc, i * 3);
  sky.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  scene.add(new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false })));
  scene.fog = new THREE.Fog(0xffd39a, 35, 130);
  scene.add(new THREE.HemisphereLight(0xcdeeff, 0x8a7040, 1.7));
  const sun = new THREE.DirectionalLight(0xffdfae, 2.6);
  sun.position.set(-34, 42, 26);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -52, right: 52, top: 52, bottom: -52, near: 1, far: 130 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.06;
  scene.add(sun);

  const bananas = [
    V(0, 2.4, 6.6), V(0, 5.6, 0), V(0, 10.9, 0),            // temple
    V(-24.65, 5, -5), V(-24.65, 10.3, -10),                 // canyon
    V(24, 9.2, -5.2), V(24, 1.6, 14.5),                     // toboggan
    V(8.2, 8.9, 3), V(0, 10.2, -9.5),                       // ponts
    treeTops[0], treeTops[2], treeTops[6], treeTops[7], treeTops[9], treeTops[12],
    V(28, 4.2, -28),
  ];
  return { physics, bananas };
}
