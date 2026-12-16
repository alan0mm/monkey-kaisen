// La destruction : un joueur écrasé contre un mur y laisse un vrai trou, avec des débris et de la poussière.
// Un trou est décrit par quelques nombres ; chaque joueur le taille chez lui, à l'identique.
// Le trou est un volume convexe (une liste de plans) : on le retire des triangles de la ville et des blocs de collision.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';

const MIN_RADIUS = 0.4, MAX_RADIUS = 1.3; // taille des trous (m)
const DEPTH = 0.75;                       // profondeur, par rapport au rayon
const MAX_HOLES = 60;                     // au-delà, les plus vieux murs se réparent
const DEBRIS = 260, DEBRIS_TIME = 9, DUST = 40, DUST_TIME = 1.6, CRACKS = 24;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const AXES = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)];
const rnd = (a, b) => a + Math.random() * (b - a);

// --- Découpe de polygones convexes. Un plan = { n, d } ; l'intérieur est du côté n·p < d. ---
const EPS = 1e-5;
function split(poly, { n, d }) {
  const inside = [], outside = [], side = poly.map(p => n.dot(p) - d);
  if (side.every(s => s >= -EPS)) return [null, poly];
  if (side.every(s => s <= EPS)) return [poly, null];
  poly.forEach((p, i) => {
    const j = (i + 1) % poly.length, a = side[i], b = side[j];
    if (a <= EPS) inside.push(p);
    if (a >= -EPS) outside.push(p);
    if ((a < -EPS && b > EPS) || (a > EPS && b < -EPS)) {
      const cut = p.clone().lerp(poly[j], a / (a - b));
      inside.push(cut); outside.push(cut);
    }
  });
  return [inside.length > 2 ? inside : null, outside.length > 2 ? outside : null];
}
// ce qui reste du polygone hors du volume (null : rien n'est touché)
function subtract(poly, planes) {
  const kept = [];
  let rest = poly;
  for (const plane of planes) {
    const [inside, outside] = split(rest, plane);
    if (!inside) return null;
    if (outside) kept.push(outside);
    rest = inside;
  }
  return kept;
}
function clip(poly, planes) {
  for (const plane of planes) { [poly] = split(poly, plane); if (!poly) return null; }
  return poly;
}
const boxPlanes = b => [
  { n: AXES[0], d: b.max.x }, { n: AXES[1], d: -b.min.x }, { n: AXES[2], d: b.max.y },
  { n: AXES[3], d: -b.min.y }, { n: AXES[4], d: b.max.z }, { n: AXES[5], d: -b.min.z }];

// un volume convexe : ses plans, ses faces et sa boîte
function convex(planes) {
  const faces = planes.map((plane, i) => {
    const u = V(plane.n.y, plane.n.z, plane.n.x).cross(plane.n).normalize(), w = plane.n.clone().cross(u), o = plane.n.clone().multiplyScalar(plane.d);
    // centré près du volume : les plans passent tous à moins de quelques mètres de plane.at
    const at = o.add(plane.at.clone().projectOnPlane(plane.n));
    const quad = [[-9, -9], [9, -9], [9, 9], [-9, 9]].map(([a, b]) => at.clone().addScaledVector(u, a).addScaledVector(w, b));
    return clip(quad, planes.filter((_, j) => j !== i));
  });
  const box = new THREE.Box3();
  faces.forEach(f => f?.forEach(p => box.expandByPoint(p)));
  return { planes, faces, box };
}

function random(seed) { // toujours la même suite pour la même graine
  let a = seed >>> 0;
  return (lo, hi) => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ a >>> 15, a | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return lo + ((t ^ t >>> 14) >>> 0) / 4294967296 * (hi - lo); };
}

const isFloor = c => c.type === 'box' && !c.piece && c.half.x > 4 && c.half.z > 4 && c.half.y <= 0.16;
const isStraight = c => c.type === 'box' && c.ax.x > 0.9999 && c.ay.y > 0.9999;
// les blocs qu'on peut casser : droits, pas un sol, pas le PC
export const breakable = c => isStraight(c) && !c.moving && !c.fixed && !isFloor(c);

export class Destruction {
  // onCrash(endroit, force de 0 à 1) : sons et vibrations
  constructor(scene, physics, { onCrash, onCarve }) {
    Object.assign(this, { scene, physics, onCrash, onCarve, holes: [], volumes: [], meshes: null });
    this.solid = physics.all.slice(); // la ville intacte
    this.buildDebris();
  }

  // la ville est chargée : ses objets, un par matière
  setCity(city) {
    this.meshes = [];
    city.traverse(o => { if (o.isMesh) this.meshes.push(o); });
    this.meshes = this.meshes.map(mesh => {
      const patch = new THREE.Mesh(new THREE.BufferGeometry(), mesh.material);
      patch.castShadow = mesh.castShadow; patch.receiveShadow = mesh.receiveShadow;
      patch.frustumCulled = false; patch.visible = false;
      this.scene.add(patch);
      return { name: mesh.name, mesh, whole: mesh.geometry.index.array.slice(), patch, pieces: [] };
    });
    const waiting = this.holes;
    this.setHoles(waiting);
  }

  // --- Un choc vient d'avoir lieu ici : que faut-il casser ? Renvoie le message pour les autres joueurs. ---
  impact({ point, normal, speed, collider }) {
    if (collider.moving) return null;
    const abs = normal.toArray().map(Math.abs), axis = abs.indexOf(Math.max(...abs));
    const n = axis * 2 + (normal.getComponent(axis) < 0 ? 1 : 0);
    const kind = n === 2 ? 1 : breakable(collider) ? 0 : 2; // 0 : trou, 1 : sol fissuré, 2 : seulement des débris
    const r = THREE.MathUtils.clamp(0.3 + speed * 0.08, MIN_RADIUS, MAX_RADIUS);
    const boom = { t: 'boom', k: kind, p: point.toArray().map(x => Math.round(x * 100) / 100), n, r: Math.round(r * 100) / 100, s: Math.floor(Math.random() * 1e9) };
    this.boom(boom);
    return boom;
  }

  static valid = m => [0, 1, 2].includes(m.k) && Destruction.validHole([...(Array.isArray(m.p) && m.p.length === 3 ? m.p : [NaN]), m.n, m.r, m.s]);
  static validHole = h => Array.isArray(h) && h.length === 6 && h.every(Number.isFinite) && h.slice(0, 3).every(x => Math.abs(x) < 400)
    && Number.isInteger(h[3]) && h[3] >= 0 && h[3] < 6 && h[4] >= MIN_RADIUS && h[4] <= MAX_RADIUS && Number.isInteger(h[5]) && h[5] >= 0 && h[5] < 1e9;

  boom({ k, p, n, r, s }) {
    p = p.map(x => Math.round(x * 100) / 100); // des nombres propres, pareils chez tout le monde
    r = Math.round(r * 100) / 100;
    const at = V(...p), normal = AXES[n];
    let color = new THREE.Color(0.35, 0.34, 0.32);
    if (k === 0) {
      color = this.colorAt(at) ?? color;
      const hole = [...p, n, r, s];
      if (this.holes.length >= MAX_HOLES) this.setHoles(this.holes.slice(-MAX_HOLES * 0.75 | 0).concat([hole]));
      else { this.holes.push(hole); if (this.meshes) { this.carve(hole); this.refresh(); } }
    } else if (k === 1) this.crackGround(at, r);
    this.throwDebris(at, normal, r, color);
    this.onCrash?.(at, (r - MIN_RADIUS) / (MAX_RADIUS - MIN_RADIUS));
  }

  // remet la ville à neuf puis refait ces trous (changement de salle, arrivée d'un joueur)
  setHoles(holes) {
    this.holes = holes.slice(-MAX_HOLES);
    this.volumes = [];
    if (!this.meshes) return;
    this.physics.restore();
    this.meshes.forEach(m => { m.mesh.geometry.index.array.set(m.whole); m.pieces = []; });
    this.holes.forEach(h => this.carve(h));
    this.refresh();
  }

  // --- La taille d'un trou ---
  shape([x, y, z, axis, r, seed]) {
    const at = V(x, y, z), n = AXES[axis], rand = random(seed), depth = r * DEPTH;
    const t = axis < 4 && axis > 1 ? AXES[0] : AXES[2], b = n.clone().cross(t);
    const plane = (normal, distance) => { normal.normalize(); return { n: normal, d: normal.dot(at) + distance, at }; };
    const planes = [plane(n.clone(), 0.12), plane(n.clone().negate(), depth)], sides = 9, turn = rand(0, 1);
    for (let i = 0; i < sides; i++) {
      const a = (i + turn + rand(-0.25, 0.25)) / sides * Math.PI * 2, out = t.clone().multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
      planes.push(plane(out.clone().addScaledVector(n, -0.4), r * rand(0.78, 1.02) / Math.hypot(1, 0.4)));
      if (i % 2) planes.push(plane(out.clone().addScaledVector(n, -1.5), r * rand(1.15, 1.4) / Math.hypot(1, 1.5)));
    }
    // jamais sous le sol : il reste intact
    let floor = -Infinity;
    for (const c of this.solid) {
      if (isFloor(c) && c.box.max.y < y + 0.02 && c.box.max.y > y - r * 1.2 && c.box.min.x < x + r && c.box.max.x > x - r && c.box.min.z < z + r && c.box.max.z > z - r) floor = Math.max(floor, c.box.max.y);
    }
    const ground = floor > -Infinity ? { n: AXES[3], d: -floor, at, hidden: true } : null;
    const volumes = [convex(ground ? planes.concat(ground) : planes)];
    // des fissures fines tout autour
    for (let i = 0, count = 5; i < count; i++) {
      const a = (i + rand(0.1, 0.9)) / count * Math.PI * 2, out = t.clone().multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a)), across = n.clone().cross(out);
      const length = r * rand(1.35, 1.9), width = rand(0.018, 0.035), taper = width / length;
      const crack = [plane(n.clone(), 0.12), plane(n.clone().negate(), 0.06), plane(out.clone().negate(), -r * 0.45),
        plane(across.clone().addScaledVector(out, taper), width), plane(across.clone().negate().addScaledVector(out, taper), width)];
      volumes.push(convex(ground ? crack.concat(ground) : crack));
    }
    // pour les collisions : trois boîtes qui remplissent le trou
    const cuts = [[0.78, 0.45, 0.85], [0.45, 0.78, 0.85], [0.64, 0.64, 0.6]].map(([u, w, deep]) => {
      const box = new THREE.Box3();
      for (const i of [-1, 1]) for (const j of [-1, 1]) for (const h of [0.12, -depth * deep]) {
        box.expandByPoint(at.clone().addScaledVector(t, i * u * r).addScaledVector(b, j * w * r).addScaledVector(n, h));
      }
      box.min.y = Math.max(box.min.y, floor);
      return box;
    });
    return { volumes, cuts };
  }

  carve(hole) {
    const { volumes, cuts } = this.shape(hole), zone = new THREE.Box3();
    volumes.forEach(v => zone.union(v.box));
    const around = this.solid.filter(c => c.box.intersectsBox(zone) && !c.fixed);
    const walls = around.filter(breakable), kept = around.filter(c => !breakable(c) && !isFloor(c)); // poteaux, arbres, colonnes : intacts
    const normal = V(0, 0, 0);
    const belongs = poly => kept.some(c => poly.every(p => PhysicsWorld.distance(c, p.x, p.y, p.z, normal) < 0.03));
    const tint = this.colorAt(V(...hole)) ?? new THREE.Color(0.4, 0.39, 0.37);
    const raw = tint.clone().multiplyScalar(0.5).lerp(new THREE.Color(0.2, 0.19, 0.18), 0.5);

    for (const m of this.meshes) {
      const { index, attributes: { position, normal: normals, color } } = m.mesh.geometry, list = [];
      // les triangles de la ville dans la zone
      const ids = index.array, P = position.array, stride = position.isInterleavedBufferAttribute ? null : 3;
      const get = (v, k) => stride ? P[v * 3 + k] : position.getComponent(v, k);
      for (let i = 0; i < ids.length; i += 3) {
        const a = ids[i], c = ids[i + 1], e = ids[i + 2];
        if (a === c) continue;
        let out = false;
        for (let k = 0; k < 3 && !out; k++) {
          const lo = zone.min.getComponent(k), hi = zone.max.getComponent(k), x = get(a, k), y = get(c, k), z = get(e, k);
          out = (x < lo && y < lo && z < lo) || (x > hi && y > hi && z > hi);
        }
        if (out) continue;
        const poly = [a, c, e].map(v => V(0, 0, 0).fromBufferAttribute(position, v));
        const pieces = this.cut([poly], volumes);
        if (!pieces || belongs(poly)) continue;
        ids[i + 1] = ids[i + 2] = a; // triangle effacé, remplacé par ses morceaux
        const n = V(0, 0, 0).fromBufferAttribute(normals, a), col = [color.getX(a), color.getY(a), color.getZ(a)];
        pieces.forEach(p => list.push({ poly: p, n, color: col, box: new THREE.Box3().setFromPoints(p) }));
      }
      // et ceux déjà découpés par d'autres trous
      m.pieces = m.pieces.flatMap(piece => {
        const pieces = piece.box.intersectsBox(zone) ? this.cut([piece.poly], volumes) : null;
        return pieces ? pieces.map(p => ({ ...piece, poly: p, box: new THREE.Box3().setFromPoints(p) })) : [piece];
      }).concat(list);
      if (m.name === 'mat') this.addInside(m, volumes, walls, zone, raw, hole[5]);
    }
    this.volumes.push(...volumes);
    this.physics.carve(cuts, breakable);
  }

  // retire tous les volumes ; null si rien n'est touché
  cut(polys, volumes) {
    let touched = false;
    for (const { planes } of volumes) {
      polys = polys.flatMap(poly => {
        const rest = subtract(poly, planes);
        if (rest) touched = true;
        return rest ?? [poly];
      });
    }
    return touched ? polys : null;
  }

  // l'intérieur du trou : les faces du volume qui sont dans la matière, et pas dans un trou plus ancien
  addInside(m, volumes, walls, zone, raw, seed) {
    const rand = random(seed + 1), old = this.volumes.filter(v => v.box.intersectsBox(zone));
    volumes.forEach((volume, i) => volume.planes.forEach((plane, f) => {
      const face = volume.faces[f];
      if (!face || plane.hidden) return;
      const others = volumes.filter((_, j) => j !== i).concat(old), shade = rand(0.75, 1.2) * (i ? 0.5 : 1), n = plane.n.clone().negate();
      const color = [raw.r * shade, raw.g * shade, raw.b * shade];
      for (const wall of walls) {
        if (Math.min(wall.half.x, wall.half.y, wall.half.z) < 0.05) continue; // vitre ou panneau fin
        const part = clip(face, boxPlanes(wall.box));
        if (!part) continue;
        (this.cut([part], others) ?? [part]).forEach(poly => m.pieces.push({ poly, n, color, box: new THREE.Box3().setFromPoints(poly) }));
      }
    }));
  }

  // envoie les morceaux à la carte graphique
  refresh() {
    for (const { mesh, patch, pieces } of this.meshes) {
      mesh.geometry.index.needsUpdate = true;
      const position = [], normal = [], color = [], a = V(0, 0, 0), b = V(0, 0, 0);
      for (const { poly, n, color: c } of pieces) for (let i = 1; i < poly.length - 1; i++) {
        a.subVectors(poly[i], poly[0]).cross(b.subVectors(poly[i + 1], poly[0]));
        if (a.lengthSq() < 1e-12) continue;
        for (const p of a.dot(n) > 0 ? [poly[0], poly[i], poly[i + 1]] : [poly[0], poly[i + 1], poly[i]]) {
          position.push(p.x, p.y, p.z); normal.push(n.x, n.y, n.z); color.push(...c);
        }
      }
      patch.geometry.dispose();
      patch.geometry = new THREE.BufferGeometry();
      patch.visible = position.length > 0;
      for (const [name, data] of [['position', position], ['normal', normal], ['color', color]]) patch.geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, 3));
    }
    this.onCarve?.();
  }

  // la couleur du mur à cet endroit
  colorAt(at) {
    if (!this.meshes) return null;
    const { mesh: { geometry: { attributes: { position, color } } }, whole } = this.meshes.find(m => m.name === 'mat');
    let best = 0.6, found = null;
    const tri = new THREE.Triangle(), near = V(0, 0, 0);
    for (let i = 0; i < whole.length; i += 3) {
      if (Math.abs(position.getY(whole[i]) - at.y) > 60) continue;
      tri.setFromAttributeAndIndices(position, whole[i], whole[i + 1], whole[i + 2]);
      if (Math.min(tri.a.x, tri.b.x, tri.c.x) > at.x + best || Math.max(tri.a.x, tri.b.x, tri.c.x) < at.x - best
        || Math.min(tri.a.z, tri.b.z, tri.c.z) > at.z + best || Math.max(tri.a.z, tri.b.z, tri.c.z) < at.z - best) continue;
      const d = tri.closestPointToPoint(at, near).distanceTo(at);
      if (d < best) { best = d; found = whole[i]; }
    }
    return found === null ? null : new THREE.Color(color.getX(found), color.getY(found), color.getZ(found));
  }

  // --- Débris, poussière et sol fissuré ---
  buildDebris() {
    const rock = new THREE.DodecahedronGeometry(1, 0), { position } = rock.attributes;
    for (let i = 0; i < position.count; i++) { // un caillou cabossé (les sommets confondus bougent ensemble)
      const k = 0.75 + 0.45 * Math.abs(Math.sin(position.getX(i) * 12.9 + position.getY(i) * 78.2 + position.getZ(i) * 37.7));
      position.setXYZ(i, position.getX(i) * k, position.getY(i) * k * 0.7, position.getZ(i) * k);
    }
    rock.computeVertexNormals();
    this.rocks = new THREE.InstancedMesh(rock, new THREE.MeshLambertMaterial(), DEBRIS);
    this.dust = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: dustTexture(), transparent: true, opacity: 0.55, depthWrite: false }), DUST);
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const mesh of [this.rocks, this.dust]) {
      for (let i = 0; i < mesh.count; i++) { mesh.setMatrixAt(i, hidden); mesh.setColorAt(i, new THREE.Color(1, 1, 1)); }
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    const pool = n => Array.from({ length: n }, () => ({ age: Infinity, p: V(0, 0, 0), v: V(0, 0, 0), spin: V(0, 0, 0), turn: new THREE.Euler(), size: 0, floor: 0 }));
    this.rockList = pool(DEBRIS); this.dustList = pool(DUST); this.nextRock = this.nextDust = this.nextCrack = 0;
    const crack = new THREE.MeshBasicMaterial({ map: crackTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    this.cracks = Array.from({ length: CRACKS }, () => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), crack);
      mesh.visible = false;
      this.scene.add(mesh);
      return mesh;
    });
  }

  floorUnder(p) {
    let floor = 0;
    for (const c of this.physics.near(p, 1.5)) if (c.box.max.y > floor && c.box.max.y < p.y && p.x > c.box.min.x && p.x < c.box.max.x && p.z > c.box.min.z && p.z < c.box.max.z) floor = c.box.max.y;
    for (const c of this.solid) if (isFloor(c) && c.box.max.y > floor && c.box.max.y < p.y && p.x > c.box.min.x && p.x < c.box.max.x && p.z > c.box.min.z && p.z < c.box.max.z) floor = c.box.max.y;
    return floor;
  }

  throwDebris(at, normal, r, color) {
    const floor = this.floorUnder(at.clone().addScaledVector(normal, 0.4));
    const spread = k => V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(k);
    for (let i = 0, n = Math.round(14 + r * 30); i < n; i++) {
      const o = this.rockList[this.nextRock], size = r * 0.16 * Math.random() ** 2 + 0.018;
      o.age = rnd(0, 1.5); o.size = size; o.floor = floor + size * 0.4;
      o.p.copy(spread(r * 0.6)); o.p.addScaledVector(normal, -o.p.dot(normal) + 0.1).add(at);
      o.v.copy(normal).multiplyScalar(rnd(1, 4.5)).add(spread(1.6)).add(V(0, rnd(0.3, 2.2), 0));
      o.spin.copy(spread(9)); o.turn.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
      this.rocks.setColorAt(this.nextRock, color.clone().multiplyScalar(rnd(0.55, 1)));
      this.nextRock = (this.nextRock + 1) % DEBRIS;
    }
    this.rocks.instanceColor.needsUpdate = true;
    for (let i = 0, n = Math.round(4 + r * 5); i < n; i++) {
      const o = this.dustList[this.nextDust];
      o.age = rnd(-0.1, 0); o.size = r * rnd(0.7, 1.3);
      o.p.copy(at).add(spread(r * 0.4)).addScaledVector(normal, 0.25);
      o.v.copy(normal).multiplyScalar(rnd(0.4, 1.4)).add(spread(0.4));
      this.nextDust = (this.nextDust + 1) % DUST;
    }
  }

  crackGround(at, r) {
    const mesh = this.cracks[this.nextCrack];
    this.nextCrack = (this.nextCrack + 1) % CRACKS;
    mesh.position.set(at.x, at.y + 0.012, at.z);
    mesh.rotation.y = rnd(0, 6.28);
    mesh.scale.setScalar(r * 2.4);
    mesh.visible = true;
  }

  update(dt, eyes) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V(0, 0, 0);
    let moved = false;
    this.rockList.forEach((o, i) => {
      if (o.age > DEBRIS_TIME) return;
      o.age += dt; moved = true;
      o.v.y -= 9.8 * dt;
      o.p.addScaledVector(o.v, dt);
      if (o.p.y < o.floor) { // rebondit puis s'arrête
        o.p.y = o.floor;
        o.v.set(o.v.x * 0.55, Math.abs(o.v.y) > 0.8 ? -o.v.y * 0.35 : 0, o.v.z * 0.55);
        o.spin.multiplyScalar(0.5);
      }
      o.turn.x += o.spin.x * dt; o.turn.y += o.spin.y * dt; o.turn.z += o.spin.z * dt;
      const left = THREE.MathUtils.clamp(DEBRIS_TIME - o.age, 0, 1);
      this.rocks.setMatrixAt(i, m.compose(o.p, q.setFromEuler(o.turn), s.setScalar(o.size * left)));
    });
    if (moved) this.rocks.instanceMatrix.needsUpdate = true;
    this.rocks.visible = moved;
    moved = false;
    this.dustList.forEach((o, i) => {
      if (o.age > DUST_TIME) return;
      o.age += dt; moved = true;
      o.v.multiplyScalar(Math.exp(-2 * dt));
      o.p.addScaledVector(o.v, dt);
      const k = THREE.MathUtils.clamp(o.age / DUST_TIME, 0, 1);
      m.lookAt(eyes, o.p, AXES[2]);
      this.dust.setMatrixAt(i, m.compose(o.p, q.setFromRotationMatrix(m), s.setScalar(k < 1 ? o.size * (0.5 + 1.3 * Math.sqrt(k)) * Math.min(1, (1 - k) * 3) : 0)));
    });
    if (moved) this.dust.instanceMatrix.needsUpdate = true;
    this.dust.visible = moved;
  }
}

function canvasTexture(size, paint) {
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  paint(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
const dustTexture = () => canvasTexture(64, (g, s) => {
  const fade = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  fade.addColorStop(0, 'rgba(205,196,182,0.8)'); fade.addColorStop(0.5, 'rgba(205,196,182,0.35)'); fade.addColorStop(1, 'rgba(205,196,182,0)');
  g.fillStyle = fade; g.fillRect(0, 0, s, s);
});
const crackTexture = () => canvasTexture(256, (g, s) => {
  const c = s / 2, rand = random(7);
  g.strokeStyle = 'rgba(15,14,13,0.85)'; g.lineCap = 'round';
  const line = (x, y, a, length, width) => {
    while (length > 0 && width > 0.5) {
      const step = rand(8, 18), nx = x + Math.cos(a) * step, ny = y + Math.sin(a) * step;
      g.lineWidth = width; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      if (rand(0, 1) < 0.22) line(nx, ny, a + rand(-1.1, 1.1), length * 0.5, width * 0.6);
      [x, y] = [nx, ny]; a += rand(-0.45, 0.45); length -= step; width *= 0.88;
    }
  };
  for (let i = 0; i < 11; i++) line(c, c, (i + rand(0, 0.8)) / 11 * Math.PI * 2, rand(70, 115), rand(4, 7));
});
