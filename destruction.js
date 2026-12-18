// La destruction : les murs sont faits de blocs. Un choc y ouvre un trou en escalier, et ce qui manque tombe en cubes.
// Un trou est décrit par quelques nombres ; chaque joueur le taille chez lui, à l'identique.
// Le dessin et les collisions sont coupés par les mêmes boîtes : on passe exactement là où on voit un trou.
import * as THREE from 'three';
import { colorOf, isGlass } from './ville.js?v=1';

const MIN_RADIUS = 0.4, MAX_RADIUS = 1.3; // force du choc
const CELL = 0.6;                         // les trous suivent une grille de 60 cm
const DEPTH = 0.8, FRONT = 0.35;          // derrière et devant le point touché (m) : un mur est traversé
const MAX_HOLES = 60;                     // au-delà, les plus vieux murs se réparent
const CUBE = 0.55, MAX_CUBES = 44;        // taille des cubes (m), et combien par trou
const CUBES = 260, PANES = 90, CUBE_TIME = 16, DUST = 40, DUST_TIME = 1.6, CRACKS = 24;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const AXES = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)];
const GREY = new THREE.Color(0.35, 0.34, 0.33);
const rnd = (a, b) => a + Math.random() * (b - a);

function random(seed) { // toujours la même suite pour la même graine
  let a = seed >>> 0;
  return (lo, hi) => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ a >>> 15, a | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return lo + ((t ^ t >>> 14) >>> 0) / 4294967296 * (hi - lo); };
}

// un sol ou un plancher : grand, plat, et jamais cassé
const isFloor = c => c.type === 'box' && !c.wall && c.half.x > 2 && c.half.z > 2 && c.ay.y > 0.9999;

export class Destruction {
  // onCrash(endroit, force de 0 à 1) : sons et vibrations
  constructor(scene, physics, city, { onCrash, onCarve }) {
    Object.assign(this, { scene, physics, city, onCrash, onCarve, holes: [] });
    this.buildDebris();
  }

  // --- Un choc vient d'avoir lieu ici : que faut-il casser ? Renvoie le message pour les autres joueurs. ---
  impact({ point, normal, speed, collider }) {
    if (collider.moving) return null;
    const abs = normal.toArray().map(Math.abs), axis = abs.indexOf(Math.max(...abs));
    const n = axis * 2 + (normal.getComponent(axis) < 0 ? 1 : 0);
    const kind = collider.wall ? 0 : n === 2 ? 1 : 2; // 0 : trou, 1 : sol fissuré, 2 : seulement des débris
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
    if (k === 0) {
      if (this.holes.length >= MAX_HOLES) this.setHoles(this.holes.slice(-MAX_HOLES * 0.75 | 0));
      const hole = [...p, n, r, s];
      this.holes.push(hole);
      const removed = this.carve(hole);
      this.refresh();
      this.dropCubes(removed, at, normal, r);
    } else {
      const hit = this.physics.near(at, 0.15).find(c => c.color !== undefined), color = hit ? colorOf(hit.color) : GREY;
      if (k === 1) this.crackGround(at, r);
      this.throwCrumbs(at, normal, r, color);
    }
    this.throwDust(at, normal, r);
    this.onCrash?.(at, (r - MIN_RADIUS) / (MAX_RADIUS - MIN_RADIUS));
  }

  // remet la ville à neuf puis refait ces trous (changement de salle, arrivée d'un joueur)
  setHoles(holes) {
    this.holes = holes.slice(-MAX_HOLES);
    this.physics.restore();
    this.city.restore();
    this.holes.forEach(h => this.carve(h));
    this.refresh();
  }

  // --- La forme d'un trou : des rangées de cubes, plus longues au milieu, aux bords irréguliers ---
  shape([x, y, z, side, r, seed]) {
    const at = [x, y, z], axis = side >> 1, sign = side & 1 ? -1 : 1, rand = random(seed), radius = 0.5 + r * 0.9;
    const up = axis === 1 ? 2 : 1, along = axis === 0 ? 2 : 0; // les rangées montent le long de « up »
    const front = [at[axis] + sign * FRONT, at[axis] - sign * DEPTH].sort((a, b) => a - b);
    // jamais sous le sol, et pas de petite marche au ras du sol : on peut entrer
    let floor = -Infinity;
    if (axis !== 1) for (const c of this.physics.near(V(...at), radius + 1)) {
      if (isFloor(c) && c.box.max.y < y + 0.02 && c.box.max.y > y - radius - CELL && x > c.box.min.x - 1 && x < c.box.max.x + 1 && z > c.box.min.z - 1 && z < c.box.max.z + 1) floor = Math.max(floor, c.box.max.y);
    }
    const base = floor > -Infinity ? floor : 0, cuts = [];
    const first = Math.floor((at[up] - radius - base) / CELL + 0.5), last = Math.max(first, Math.ceil((at[up] + radius - base) / CELL - 0.5) - 1);
    for (let j = floor > -Infinity ? Math.max(0, first) : first; j <= last; j++) {
      const off = base + (j + 0.5) * CELL - at[up], half = Math.sqrt(Math.max(0.1, radius * radius - off * off));
      let a = Math.round((at[along] - half - rand(-0.35, 0.45)) / CELL), b = Math.round((at[along] + half + rand(-0.35, 0.45)) / CELL);
      if (b <= a) { a = Math.floor(at[along] / CELL); b = a + 1; }
      const min = [0, 0, 0], max = [0, 0, 0];
      [min[axis], max[axis]] = front;
      min[up] = base + j * CELL; max[up] = min[up] + CELL;
      min[along] = a * CELL; max[along] = b * CELL;
      const before = cuts.at(-1); // deux rangées pareilles : une seule boîte
      if (before && before.min[along] === min[along] && before.max[along] === max[along]) before.max[up] = max[up];
      else cuts.push({ min, max });
    }
    return cuts;
  }

  carve(hole) {
    const cuts = this.shape(hole), removed = this.city.carve(cuts);
    this.physics.carve(cuts);
    return removed;
  }

  refresh() { this.city.refresh(); this.onCarve?.(); }

  // --- Les cubes qui tombent, la poussière et le sol fissuré ---
  buildDebris() {
    const cube = new THREE.BoxGeometry(1, 1, 1), hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    const pool = (count, material) => {
      const mesh = new THREE.InstancedMesh(cube, material, count);
      mesh.receiveShadow = !material.transparent;
      const list = Array.from({ length: count }, () => ({ age: Infinity, still: false, p: V(0, 0, 0), v: V(0, 0, 0), spin: V(0, 0, 0), turn: new THREE.Euler(0, 0, 0, 'YXZ'), size: V(1, 1, 1), near: [] }));
      return { mesh, list, next: 0 };
    };
    this.cubes = pool(CUBES, new THREE.MeshStandardMaterial({ roughness: 0.85 }));
    this.panes = pool(PANES, new THREE.MeshStandardMaterial({ roughness: 0.1, transparent: true, opacity: 0.4, depthWrite: false }));
    this.dust = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: dustTexture(), transparent: true, opacity: 0.45, depthWrite: false }), DUST);
    for (const mesh of [this.cubes.mesh, this.panes.mesh, this.dust]) {
      for (let i = 0; i < mesh.count; i++) { mesh.setMatrixAt(i, hidden); mesh.setColorAt(i, new THREE.Color(1, 1, 1)); }
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    this.dustList = Array.from({ length: DUST }, () => ({ age: Infinity, p: V(0, 0, 0), v: V(0, 0, 0), size: 0 }));
    this.nextDust = this.nextCrack = 0;
    const crack = new THREE.MeshBasicMaterial({ map: crackTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    this.cracks = Array.from({ length: CRACKS }, () => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), crack);
      mesh.visible = false;
      this.scene.add(mesh);
      return mesh;
    });
  }

  addCube(pool, p, size, color, velocity, near, life = CUBE_TIME) {
    const o = pool.list[pool.next];
    o.age = CUBE_TIME - life; o.still = false; o.near = near;
    o.p.copy(p); o.size.copy(size); o.v.copy(velocity);
    o.turn.set(0, 0, 0); o.spin.set(rnd(-4, 4), rnd(-2, 2), rnd(-4, 4));
    pool.mesh.setColorAt(pool.next, color);
    pool.mesh.instanceColor.needsUpdate = true;
    pool.next = (pool.next + 1) % pool.list.length;
  }

  // ce qui a été enlevé du mur : découpé en cubes, de la couleur du mur (ou en verre)
  dropCubes(removed, at, normal, r) {
    const list = [];
    for (const { min, max, color } of removed) {
      const size = min.map((m, a) => max[a] - m), glass = isGlass(color), n = size.map(s => Math.max(1, Math.round(s / CUBE)));
      if (size[0] * size[1] * size[2] < (glass ? 0.004 : 0.015)) continue; // miettes
      for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
        const p = V(...[i, j, k].map((c, a) => min[a] + (c + 0.5) * size[a] / n[a]));
        list.push({ p, glass, color, size: V(...size.map((s, a) => Math.max(s / n[a], 0.3) * rnd(0.86, 0.97))) });
      }
    }
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    const near = this.physics.near(at, 7).filter(c => c.type === 'box' && c.ay.y > 0.9999);
    for (const { p, glass, color, size } of list.slice(0, MAX_CUBES)) {
      const out = p.clone().sub(at).multiplyScalar(rnd(0.3, 1));
      // poussés à travers le mur, et quelques-uns du côté du choc
      const velocity = normal.clone().multiplyScalar(Math.random() < 0.65 ? -rnd(0.8, 2 + r * 2.5) : rnd(0.5, 2.5)).add(out).add(V(rnd(-0.6, 0.6), rnd(0, 1.8), rnd(-0.6, 0.6)));
      this.addCube(glass ? this.panes : this.cubes, p, size, colorOf(color), velocity, near, rnd(CUBE_TIME - 4, CUBE_TIME));
    }
  }

  // un sol ou un poteau incassable : juste quelques petits cubes
  throwCrumbs(at, normal, r, color) {
    const near = this.physics.near(at, 5).filter(c => c.type === 'box' && c.ay.y > 0.9999);
    for (let i = 0, n = Math.round(5 + r * 7); i < n; i++) {
      const s = rnd(0.06, 0.16), velocity = normal.clone().multiplyScalar(rnd(1, 4)).add(V(rnd(-1.8, 1.8), rnd(0.3, 2), rnd(-1.8, 1.8)));
      this.addCube(this.cubes, at.clone().addScaledVector(normal, 0.12), V(s, s, s), color.clone().multiplyScalar(rnd(0.7, 1)), velocity, near, 6);
    }
  }

  throwDust(at, normal, r) {
    for (let i = 0, n = Math.round(4 + r * 5); i < n; i++) {
      const o = this.dustList[this.nextDust];
      o.age = rnd(-0.1, 0); o.size = r * rnd(0.7, 1.3);
      o.p.copy(at).add(V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(r * 0.6)).addScaledVector(normal, 0.25);
      o.v.copy(normal).multiplyScalar(rnd(0.4, 1.4)).add(V(rnd(-0.4, 0.4), rnd(-0.4, 0.4), rnd(-0.4, 0.4)));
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

  // un cube tombe, rebondit un peu, puis se pose à plat
  fall(o, dt) {
    const { p, v, turn, spin, size } = o;
    v.y -= 9.8 * dt;
    const kx = Math.round(turn.x / (Math.PI / 2)), kz = Math.round(turn.z / (Math.PI / 2));
    const high = (kx % 2 ? size.z : kz % 2 ? size.x : size.y) / 2; // sa demi-hauteur une fois posé
    const x = p.x + v.x * dt, z = p.z + v.z * dt, y = p.y + v.y * dt;
    let floor = -Infinity, blocked = false;
    for (const { min, max } of o.near.map(c => c.box)) {
      if (x < min.x || x > max.x || z < min.z || z > max.z) continue;
      if (p.y >= max.y) floor = Math.max(floor, max.y); // au-dessus : on peut s'y poser
      else if (p.y > min.y) blocked = true;             // un mur
    }
    if (blocked) { v.x *= -0.3; v.z *= -0.3; } else { p.x = x; p.z = z; }
    p.y = y;
    if (p.y - high < floor) {
      p.y = floor + high;
      const hard = v.y < -1.6;
      v.set(v.x * 0.45, hard ? -v.y * 0.22 : 0, v.z * 0.45);
      spin.multiplyScalar(0.35);
      o.down = true;
    } else if (p.y - high > floor + 0.1) o.down = false;
    const flat = o.down ? 1 - Math.exp(-14 * dt) : 0;
    turn.x += spin.x * dt; turn.y += spin.y * dt; turn.z += spin.z * dt;
    turn.x += (kx * Math.PI / 2 - turn.x) * flat; turn.z += (kz * Math.PI / 2 - turn.z) * flat;
    if (o.down && v.lengthSq() < 0.004 && Math.abs(turn.x - kx * Math.PI / 2) + Math.abs(turn.z - kz * Math.PI / 2) < 0.01) o.still = true;
    if (p.y < -5) o.age = CUBE_TIME;
  }

  update(dt, eyes) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V(0, 0, 0);
    for (const { mesh, list } of [this.cubes, this.panes]) {
      let moved = false, alive = false;
      list.forEach((o, i) => {
        if (o.age > CUBE_TIME) return;
        o.age += dt; alive = true;
        const left = THREE.MathUtils.clamp(CUBE_TIME - o.age, 0, 1);
        if (o.still && left === 1) return; // posé : plus rien à calculer
        if (!o.still) this.fall(o, dt);
        moved = true;
        mesh.setMatrixAt(i, m.compose(o.p, q.setFromEuler(o.turn), s.copy(o.size).multiplyScalar(left)));
      });
      if (moved) mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = alive;
    }
    let moved = false;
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
