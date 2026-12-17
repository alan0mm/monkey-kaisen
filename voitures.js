// Les voitures de la ville : elles sont détachées de ville.glb puis roulent dans les rues.
// Leur position ne dépend que de l'heure : tous les joueurs d'une salle les voient au même endroit.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';

const SPEED = 7;             // m/s
const BLOCK = 58;            // distance entre deux pâtés de maisons
const LANE = 25.5;           // du centre d'un pâté de maisons à la voie qui en fait le tour
const OUTSIDE = 149.5;       // la voie qui fait le tour de toute la ville
const CORNER = 5;            // rayon des virages
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const BODY = [V(0.95, 0.4, 2.2), V(2.2, 0.4, 0.95)]; // la carrosserie dans ville-collisions.js, dans les deux sens

const same = (v, half) => Math.abs(v[0] - half.x) < 0.01 && Math.abs(v[1] - half.y) < 0.01 && Math.abs(v[2] - half.z) < 0.01;

// Sépare les voitures garées du reste des collisions : { solids: le reste, parked: [{ x, z, turned, yaw }] }
export function splitCars(all) {
  const parked = [];
  for (const [type, x, , z, ...v] of all) {
    const turned = type === 'b' ? BODY.findIndex(half => same(v, half)) : -1;
    if (turned >= 0) parked.push({ x, z, turned, yaw: 0 });
  }
  const solids = all.filter(([type, x, y, z, ...v]) => {
    const car = y < 1.6 && v[0] < 2.3 && parked.find(c => inside(c, x, z));
    if (!car) return true;
    // la cabine est décalée vers l'arrière : elle donne le sens de la voiture
    if (type === 'b' && y > 1.2) car.yaw = Math.atan2(x - car.x, z - car.z);
    return false;
  });
  return { solids, parked };
}
const inside = (c, x, z) => Math.abs(x - c.x) < (c.turned ? 2.35 : 1.15) && Math.abs(z - c.z) < (c.turned ? 1.15 : 2.35);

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

// 22 trajets qui ne se croisent jamais : chacun sur sa voie
function makeRoutes(count) {
  const routes = [];
  for (let i = 0; i < 6; i++) routes.push({ x: 0, z: 0, half: OUTSIDE, right: false, start: i / 6 });
  routes.push({ x: 0, z: 0, half: LANE, right: true, start: 0.1 }, { x: 0, z: 0, half: LANE, right: true, start: 0.6 });
  const blocks = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [2, -2], [-2, 2]];
  blocks.forEach(([x, z], i) => routes.push({ x: x * BLOCK, z: z * BLOCK, half: LANE, right: true, start: (i * 0.37) % 1 }));
  return routes.slice(0, count);
}

export class Cars {
  constructor(parked) {
    const routes = makeRoutes(parked.length), maker = new PhysicsWorld();
    const box = half => Object.assign(maker.add({ type: 'box', pos: V(0, -50, 0), half }), { box: new THREE.Box3(), moving: true });
    this.list = parked.slice(0, routes.length).map((from, i) => ({
      from, route: routes[i], group: new THREE.Group(), at: { x: 0, z: 0, yaw: 0 }, move: V(0, 0, 0), velocity: V(0, 0, 0),
      solids: [{ c: box(V(0.95, 0.5, 2.2)), y: 0.65, back: 0 }, { c: box(V(0.875, 0.325, 1.2)), y: 1.45, back: 0.2 }],
    }));
    this.solids = this.list.flatMap(car => car.solids.map(s => s.c));
    this.carrier = null;
    this.time = null;
  }

  // retire les voitures garées des objets de la ville et en fait des objets à part
  detach(meshes, scene, material) {
    const parts = this.list.map(() => ({ position: [], normal: [], color: [] }));
    for (const mesh of meshes) {
      const { index, attributes } = mesh.geometry, { position } = attributes, kept = [];
      const carOf = v => position.getY(v) < 0 || position.getY(v) > 1.9 ? -1
        : this.list.findIndex(({ from }) => inside(from, position.getX(v), position.getZ(v)));
      for (let t = 0; t < index.count; t += 3) {
        const corners = [0, 1, 2].map(k => index.getX(t + k)), car = carOf(corners[0]);
        if (car < 0 || corners.some(v => carOf(v) !== car)) { kept.push(...corners); continue; }
        for (const v of corners) {
          for (const name of ['position', 'normal', 'color']) {
            const a = attributes[name];
            parts[car][name].push(a.getX(v), a.getY(v), a.getZ(v));
          }
        }
      }
      mesh.geometry.setIndex(kept);
    }
    this.list.forEach(({ from, group }, i) => {
      const geometry = new THREE.BufferGeometry();
      for (const [name, data] of Object.entries(parts[i])) geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, 3));
      geometry.translate(-from.x, 0, -from.z).rotateY(-from.yaw);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = false; // les ombres de la ville sont fixes : une tache sombre sous la voiture les remplace
      group.add(mesh);
      scene.add(group);
    });
    this.shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.3, 4.8).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), this.list.length);
    this.shadows.frustumCulled = false;
    scene.add(this.shadows);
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
