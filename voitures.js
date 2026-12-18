// Les voitures de la ville : elles roulent dans les rues.
// Leur position ne dépend que de l'heure : tous les joueurs d'une salle les voient au même endroit.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';
import { Quads, MATERIALS, colorOf, isGlass } from './ville.js?v=1';

const SPEED = 7;             // m/s
const BLOCK = 60;            // distance entre deux pâtés de maisons
const LANE = 26.8;           // du centre d'un pâté de maisons à la voie qui en fait le tour
const OUTSIDE = 153.2;       // la voie qui fait le tour de toute la ville
const CORNER = 4;            // rayon des virages
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const GLASS_RANGE = 60;      // les vitres des voitures sont cachées plus loin (m)

// Position et direction à la distance s sur un carré aux coins arrondis.
// right = true : le carré est à droite de la voiture (tour d'un pâté de maisons).
function onLoop(s, half, right, out) {
  const straight = 2 * (half - CORNER), side = straight + CORNER * Math.PI / 2;
  s = ((s % (4 * side)) + 4 * side) % (4 * side);
  const k = Math.floor(s / side), u = s - k * side, a = -k * Math.PI / 2;
  let x = -half, z = half - CORNER - u, yaw = 0;
  if (u > straight) {
    const turn = (u - straight) / CORNER;
    x = -(half - CORNER) - CORNER * Math.cos(turn);
    z = -(half - CORNER) - CORNER * Math.sin(turn);
    yaw = -turn;
  }
  const px = x * Math.cos(a) + z * Math.sin(a);
  out.z = -x * Math.sin(a) + z * Math.cos(a);
  out.x = right ? px : -px;
  out.yaw = right ? yaw + a : -(yaw + a);
  return out;
}
const loopLength = half => 8 * (half - CORNER) + 2 * Math.PI * CORNER;

// Des trajets qui ne se croisent jamais : quatre voitures autour de la ville, deux autour de chaque pâté de maisons
function makeRoutes(count) {
  const routes = [];
  for (let i = 0; i < 4; i++) routes.push({ x: 0, z: 0, half: OUTSIDE, right: false, start: i / 4 });
  for (let i = 0; i < 25; i++) for (const k of [0, 0.5]) {
    routes.push({ x: (i % 5 - 2) * BLOCK, z: (Math.floor(i / 5) - 2) * BLOCK, half: LANE, right: true, start: (i * 0.37 + k) % 1 });
  }
  return routes.slice(0, count);
}

export class Cars {
  // model : { body: blocs, tires: pneus, paints: la couleur de chaque voiture }
  constructor({ body, tires, paints }, scene) {
    const routes = makeRoutes(paints.length), maker = new PhysicsWorld();
    const box = half => Object.assign(maker.add({ type: 'box', pos: V(0, -50, 0), half }), { box: new THREE.Box3(), moving: true });
    const build = (list, paint) => {
      const out = new Quads(list.length * 6);
      for (const [a, b, c, d, e, f, color] of list) out.box([a, b, c], [d, e, f], color < 0 ? paint : color);
      return out.geometry();
    };
    const solid = body.filter(b => b[6] < 0 || !isGlass(b[6])), glass = build(body.filter(b => b[6] >= 0 && isGlass(b[6]))), shells = new Map();
    const wheel = new THREE.CylinderGeometry(0.38, 0.38, 0.3, 14).rotateZ(Math.PI / 2), rubber = new THREE.MeshStandardMaterial({ color: colorOf(tires[0][6]), roughness: 0.9 });
    this.wheels = new THREE.InstancedMesh(wheel, rubber, paints.length * tires.length);
    this.wheels.frustumCulled = false;
    scene.add(this.wheels);
    this.hubs = tires.map(([a, b, c, d, e, f]) => V((a + d) / 2, (b + e) / 2, (c + f) / 2));
    this.list = routes.map((route, i) => {
      if (!shells.has(paints[i])) shells.set(paints[i], build(solid, paints[i]));
      const group = new THREE.Group(), windows = new THREE.Mesh(glass, MATERIALS.verre);
      // les ombres de la ville sont fixes : une tache sombre sous la voiture les remplace
      group.add(new THREE.Mesh(shells.get(paints[i]), MATERIALS.brillant), windows);
      scene.add(group);
      return { route, group, windows, at: { x: 0, z: 0, yaw: 0 }, move: V(0, 0, 0), velocity: V(0, 0, 0),
        solids: [{ c: box(V(0.95, 0.45, 2.2)), y: 0.65, back: 0 }, { c: box(V(0.875, 0.25, 1.15)), y: 1.34, back: 0.2 }] };
    });
    this.solids = this.list.flatMap(car => car.solids.map(s => s.c));
    this.carrier = null;
    this.time = null;

    this.shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.3, 4.8).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), this.list.length);
    this.shadows.frustumCulled = false;
    scene.add(this.shadows);
  }

  // les roues suivent leur voiture (même soulevée) ; les vitres sont cachées de loin
  draw(eyes) {
    const m = new THREE.Matrix4();
    this.list.forEach(({ group, windows }, i) => {
      group.updateMatrix();
      windows.visible = group.position.distanceTo(eyes) < GLASS_RANGE;
      this.hubs.forEach((hub, k) => this.wheels.setMatrixAt(i * this.hubs.length + k, m.makeTranslation(hub.x, hub.y, hub.z).premultiply(group.matrix)));
    });
    this.wheels.instanceMatrix.needsUpdate = true;
  }

  // time : l'heure commune à la salle, en secondes
  update(time) {
    const dt = this.time === null ? 0 : time - this.time;
    this.time = time;
    const m = new THREE.Matrix4();
    this.list.forEach((car, i) => {
      if (car.taken) { if (this.shadows) this.shadows.setMatrixAt(i, m.makeScale(0, 0, 0)); return; } // soulevée par la télékinésie
      const { route, at, group, solids } = car, before = V(at.x, 0, at.z);
      onLoop(time * SPEED % loopLength(route.half) + route.start * loopLength(route.half), route.half, route.right, at);
      at.x += route.x; at.z += route.z;
      car.move.set(at.x, 0, at.z).sub(before);
      if (dt <= 0 || car.move.length() > 2) car.move.set(0, 0, 0); // première image, ou heure recalée
      car.velocity.copy(car.move).divideScalar(dt > 0 ? dt : 1);
      group.position.set(at.x, 0, at.z);
      group.rotation.y = at.yaw;
      const sin = Math.sin(at.yaw), cos = Math.cos(at.yaw);
      for (const { c, y, back } of solids) {
        c.pos.set(at.x + sin * back, y, at.z + cos * back);
        c.ax.set(cos, 0, -sin); c.az.set(sin, 0, cos);
        const ex = Math.abs(cos) * c.half.x + Math.abs(sin) * c.half.z, ez = Math.abs(sin) * c.half.x + Math.abs(cos) * c.half.z;
        c.box.min.set(c.pos.x - ex, y - c.half.y, c.pos.z - ez);
        c.box.max.set(c.pos.x + ex, y + c.half.y, c.pos.z + ez);
      }
      if (this.shadows) this.shadows.setMatrixAt(i, m.makeRotationY(at.yaw).setPosition(at.x, 0.02, at.z));
    });
    if (this.shadows) this.shadows.instanceMatrix.needsUpdate = true;
  }

  // sur quelle voiture le joueur est-il posé ou accroché ? (à appeler avant update)
  findCarrier(player) {
    const head = player.head(), n = V(0, 0, 0);
    const touches = (p, reach, top) => this.list.find(car => car.solids.some(({ c }) => c.box.distanceToPoint(p) < 1
      && PhysicsWorld.distance(c, p.x, p.y, p.z, n) < reach && (!top || n.y > 0.4)));
    return touches(V(head.x, head.y - 0.43, head.z), 0.2, true)
      ?? player.hands.reduce((found, h) => found ?? (h.touching ? touches(h.last, 0.08, false) : undefined), undefined) ?? null;
  }

  // la voiture emmène le joueur ; s'il saute, il garde son élan (à appeler après update)
  carry(player, car) {
    if (car) {
      [player.origin, player.lastHead, player.lastPosition, ...player.hands.map(h => h.last)].forEach(p => p.add(car.move));
    } else if (this.carrier) player.velocity.add(this.carrier.velocity);
    this.carrier = car;
  }
}
