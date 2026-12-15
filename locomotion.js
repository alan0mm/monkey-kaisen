// Portage JavaScript de GorillaLocomotion/Player.cs
// Original : Copyright (c) 2021 Another-Axiom, licence MIT (voir LICENSE)
// https://github.com/Another-Axiom/GorillaLocomotion
import { Vector3 } from 'three';

const UP = new Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// Collisions : remplace Physics.SphereCast / Physics.Raycast de Unity.
// Toutes les formes sont convexes (boîte, cylindre, sphère).
// ---------------------------------------------------------------------------
export class PhysicsWorld {
  constructor() { this.colliders = []; }

  // shape: { type:'box'|'cyl'|'sphere', pos, quat, half:Vector3 | radius, halfHeight, slip }
  add(shape) {
    const q = shape.quat;
    const axis = (x, y, z) => { const v = new Vector3(x, y, z); return q ? v.applyQuaternion(q) : v; };
    const c = { ...shape, ax: axis(1, 0, 0), ay: axis(0, 1, 0), az: axis(0, 0, 1) };
    c.bound = c.type === 'box' ? c.half.length()
      : c.type === 'cyl' ? Math.hypot(c.radius, c.halfHeight) : c.radius;
    this.colliders.push(c);
    return c;
  }

  // Distance signée de (x,y,z) à la forme ; écrit la normale sortante dans n.
  static distance(c, x, y, z, n) {
    const px = x - c.pos.x, py = y - c.pos.y, pz = z - c.pos.z;
    if (c.type === 'sphere') {
      const l = Math.hypot(px, py, pz) || 1e-9;
      n.set(px / l, py / l, pz / l);
      return l - c.radius;
    }
    const { ax, ay, az } = c;
    const lx = px * ax.x + py * ax.y + pz * ax.z;
    const ly = px * ay.x + py * ay.y + pz * ay.z;
    const lz = px * az.x + py * az.y + pz * az.z;
    let nx = 0, ny = 0, nz = 0, d;
    if (c.type === 'box') {
      const dx = Math.abs(lx) - c.half.x, dy = Math.abs(ly) - c.half.y, dz = Math.abs(lz) - c.half.z;
      if (dx <= 0 && dy <= 0 && dz <= 0) {
        d = Math.max(dx, dy, dz);
        if (d === dx) nx = Math.sign(lx) || 1; else if (d === dy) ny = Math.sign(ly) || 1; else nz = Math.sign(lz) || 1;
      } else {
        const ox = Math.max(dx, 0), oy = Math.max(dy, 0), oz = Math.max(dz, 0);
        d = Math.hypot(ox, oy, oz);
        nx = Math.sign(lx) * ox / d; ny = Math.sign(ly) * oy / d; nz = Math.sign(lz) * oz / d;
      }
    } else {
      const rad = Math.hypot(lx, lz) || 1e-9;
      const dr = rad - c.radius, dy = Math.abs(ly) - c.halfHeight;
      let a, b;
      if (dr <= 0 && dy <= 0) { d = Math.max(dr, dy); a = d === dr ? 1 : 0; b = 1 - a; }
      else { const or = Math.max(dr, 0), oy = Math.max(dy, 0); d = Math.hypot(or, oy); a = or / d; b = oy / d; }
      nx = lx / rad * a; nz = lz / rad * a; ny = (Math.sign(ly) || 1) * b;
    }
    n.set(
      nx * ax.x + ny * ay.x + nz * az.x,
      nx * ax.y + ny * ay.y + nz * az.y,
      nx * ax.z + ny * ay.z + nz * az.z);
    return d;
  }

  // Comme Unity : une forme déjà en contact au départ est ignorée.
  // Avance jusqu'au plan tangent le plus proche (sûr pour une forme convexe).
  sphereCast(start, radius, direction, maxDistance) {
    const len = direction.length();
    if (len < 1e-9 || maxDistance <= 0) return null;
    const dx = direction.x / len, dy = direction.y / len, dz = direction.z / len;
    const half = maxDistance / 2;
    const mx = start.x + dx * half, my = start.y + dy * half, mz = start.z + dz * half;
    const n = new Vector3();
    let best = null, limit = maxDistance;
    for (const c of this.colliders) {
      const reach = c.bound + half + radius;
      const bx = c.pos.x - mx, by = c.pos.y - my, bz = c.pos.z - mz;
      if (bx * bx + by * by + bz * bz > reach * reach) continue;
      let t = 0, d = PhysicsWorld.distance(c, start.x, start.y, start.z, n);
      if (d <= radius) continue;
      for (let i = 0; i < 40; i++) {
        const gap = d - radius;
        if (gap < 1e-6 || (i === 39 && gap < 1e-3)) {
          if (!best || t < best.distance) {
            const cx = start.x + dx * t, cy = start.y + dy * t, cz = start.z + dz * t;
            best = { distance: t, normal: n.clone(), collider: c, point: new Vector3(cx - n.x * d, cy - n.y * d, cz - n.z * d) };
            limit = t;
          }
          break;
        }
        const approach = -(n.x * dx + n.y * dy + n.z * dz);
        if (approach <= 1e-9) break;
        t += gap / approach;
        if (t > limit) break;
        d = PhysicsWorld.distance(c, start.x + dx * t, start.y + dy * t, start.z + dz * t, n);
      }
    }
    return best;
  }

  rayCast(start, direction, maxDistance) { return this.sphereCast(start, 0, direction, maxDistance); }
}

// ---------------------------------------------------------------------------
// Réglages : seules la vitesse max et la puissance de saut changent.
// « original » reprend les réglages habituels de Gorilla Tag.
// ---------------------------------------------------------------------------
export const SPEEDS = {
  original: { label: 'Original', maxJumpSpeed: 6.5, jumpMultiplier: 1.1 },
  rapide: { label: 'Rapide', maxJumpSpeed: 10, jumpMultiplier: 1.5 },
  turbo: { label: 'Turbo', maxJumpSpeed: 14, jumpMultiplier: 1.9 },
};

const HEAD_RADIUS = 0.13;
// Corps court sous la tête : c'est lui qui repose au sol, comme dans Gorilla Tag.
const BODY = [{ y: 0, r: HEAD_RADIUS }, { y: -0.24, r: 0.16 }, { y: -0.43, r: 0.16 }];

export class GorillaPlayer {
  maxArmLength = 1.5;
  unStickDistance = 1;
  velocityHistorySize = 10;
  velocityLimit = 0.4;
  minimumRaycastDistance = 0.05;
  defaultSlideFactor = 0.03;
  defaultPrecision = 0.995;
  gravity = 9.8;
  bodyFriction = 5;
  maxJumpSpeed = SPEEDS.rapide.maxJumpSpeed;
  jumpMultiplier = SPEEDS.rapide.jumpMultiplier;

  constructor(world) {
    this.world = world;
    this.origin = new Vector3();       // position du rig (transform.position)
    this.yaw = 0;
    this.velocity = new Vector3();     // vitesse du rigidbody
    this.headLocal = new Vector3(0, 1.6, 0);
    // gauche = 0, droite = 1 ; "local" est mis à jour à chaque image par les contrôleurs
    this.hands = [0, 1].map(i => ({
      local: new Vector3(i ? 0.3 : -0.3, 1.2, -0.3),
      last: new Vector3(), touching: false, wasTouching: false, slip: 0,
    }));
    this.initializeValues();
  }

  toWorld(local) { return local.clone().applyAxisAngle(UP, this.yaw).add(this.origin); }
  head() { return this.toWorld(this.headLocal); }

  currentHand(i) {
    const head = this.head();
    const offset = this.toWorld(this.hands[i].local).sub(head);
    if (offset.length() >= this.maxArmLength) offset.setLength(this.maxArmLength);
    return head.add(offset);
  }

  initializeValues() {
    this.velocityHistory = Array.from({ length: this.velocityHistorySize }, () => new Vector3());
    this.velocityIndex = 0;
    this.denormalizedVelocityAverage = new Vector3();
    this.velocity.set(0, 0, 0);
    this.lastHead = this.head();
    this.lastPosition = this.origin.clone();
    this.hands.forEach((h, i) => { h.last.copy(this.currentHand(i)); h.touching = h.wasTouching = false; });
  }

  // Place la tête à un endroit donné du monde, à l'arrêt.
  teleport(headWorld, yaw = this.yaw) {
    this.yaw = yaw;
    this.origin.copy(headWorld).sub(this.headLocal.clone().applyAxisAngle(UP, yaw));
    // les mains repartent de la tête pour ne jamais démarrer dans un mur
    this.initializeValues();
    this.hands.forEach(h => h.last.copy(this.lastHead));
  }

  turn(radians) {
    const head = this.head(), before = this.origin.clone();
    this.yaw += radians;
    this.origin.sub(head).applyAxisAngle(UP, radians).add(head);
    this.lastPosition.add(this.origin).sub(before); // la rotation ne compte pas comme un élan
    this.denormalizedVelocityAverage.applyAxisAngle(UP, radians);
    this.velocityHistory.forEach(v => v.applyAxisAngle(UP, radians));
  }

  step(dt) {
    if (dt <= 0) return;
    this.moveBody(dt);
    this.update(dt);
  }

  // Remplace le Rigidbody de Unity : gravité + collisions tête/corps.
  moveBody(dt) {
    this.velocity.y -= this.gravity * dt;
    const steps = Math.max(1, Math.ceil(this.velocity.length() * dt / 0.05));
    const n = new Vector3(), p = new Vector3();
    let contactSlip = null;
    for (let s = 0; s < steps; s++) {
      this.origin.addScaledVector(this.velocity, dt / steps);
      for (let pass = 0; pass < 3; pass++) {
        let pushed = false;
        for (const part of BODY) {
          p.copy(this.headLocal).applyAxisAngle(UP, this.yaw).add(this.origin);
          p.y += part.y;
          for (const c of this.world.colliders) {
            const reach = c.bound + part.r;
            if (p.distanceToSquared(c.pos) > reach * reach) continue;
            const d = PhysicsWorld.distance(c, p.x, p.y, p.z, n);
            if (d >= part.r) continue;
            const push = part.r - d;
            this.origin.addScaledVector(n, push);
            p.addScaledVector(n, push);
            const into = this.velocity.dot(n);
            if (into < 0) this.velocity.addScaledVector(n, -into);
            if (n.y > 0.4) contactSlip = c.slip ?? 0;
            pushed = true;
          }
        }
        if (!pushed) break;
      }
    }
    if (contactSlip !== null) {
      const speed = this.velocity.length();
      if (speed > 0) this.velocity.multiplyScalar(Math.max(0, speed - this.bodyFriction * (1 - contactSlip) * dt) / speed);
    }
  }

  // Player.Update()
  update(dt) {
    const { hands, minimumRaycastDistance: handRadius, defaultPrecision: precision } = this;
    const colliding = [false, false];
    const first = [new Vector3(), new Vector3()];

    for (let i = 0; i < 2; i++) {
      const h = hands[i], current = this.currentHand(i);
      const travel = current.clone().sub(h.last);
      travel.y -= 2 * 9.8 * dt * dt;
      const end = this.iterativeCollisionSphereCast(h.last, handRadius, travel, precision, true);
      if (end) {
        // tant que la main touche, son point de contact reste fixe et c'est le corps qui bouge
        first[i].copy(h.wasTouching ? h.last : end).sub(current);
        this.velocity.set(0, 0, 0);
        colliding[i] = true;
      }
    }

    const bothHands = () => (colliding[0] || hands[0].wasTouching) && (colliding[1] || hands[1].wasTouching);
    const movement = first[0].clone().add(first[1]);
    if (bothHands()) movement.multiplyScalar(0.5);

    // la tête ne doit pas traverser le décor
    const head = this.head();
    const headMove = head.clone().add(movement).sub(this.lastHead);
    const headEnd = this.iterativeCollisionSphereCast(this.lastHead, HEAD_RADIUS, headMove, precision, false);
    if (headEnd) {
      movement.copy(headEnd).sub(this.lastHead);
      const check = head.clone().sub(this.lastHead).add(movement);
      if (this.world.rayCast(this.lastHead, check, check.length() + HEAD_RADIUS * precision * 0.999)) {
        movement.copy(this.lastHead).sub(head);
      }
    }
    this.origin.add(movement);
    this.lastHead = this.head();

    // position finale des mains
    for (let i = 0; i < 2; i++) {
      const h = hands[i], current = this.currentHand(i);
      const end = this.iterativeCollisionSphereCast(h.last, handRadius, current.clone().sub(h.last), precision, !bothHands());
      if (end) { h.last.copy(end); colliding[i] = true; }
      else h.last.copy(current);
    }

    this.storeVelocities(dt);

    if (colliding[0] || colliding[1]) {
      const average = this.denormalizedVelocityAverage, speed = average.length();
      if (speed > this.velocityLimit) {
        this.velocity.copy(average).multiplyScalar(Math.min(this.jumpMultiplier, this.maxJumpSpeed / speed));
      }
    }

    // décoincer une main restée trop loin
    for (let i = 0; i < 2; i++) {
      const h = hands[i], current = this.currentHand(i);
      if (colliding[i] && current.distanceTo(h.last) > this.unStickDistance) {
        const from = this.head(), dir = current.clone().sub(from);
        if (!this.world.sphereCast(from, handRadius * precision, dir, dir.length() - handRadius)) {
          h.last.copy(current);
          colliding[i] = false;
        }
      }
      h.touching = h.wasTouching = colliding[i];
    }
  }

  // Renvoie la position finale, ou null s'il n'y a pas de contact.
  iterativeCollisionSphereCast(start, radius, movement, precision, singleHand) {
    const hit = this.collisionsSphereCast(start, radius * precision, movement, precision);
    if (hit) {
      const firstPosition = hit.position;
      const target = start.clone().add(movement);
      const slip = hit.collider.slip ?? (singleHand ? 0.001 : this.defaultSlideFactor);
      const slide = target.clone().sub(firstPosition).projectOnPlane(hit.normal).multiplyScalar(slip);
      const second = this.collisionsSphereCast(firstPosition, radius, slide, precision ** 2);
      if (second) return second.position;
      const slid = slide.add(firstPosition);
      const third = this.collisionsSphereCast(slid, radius, target.sub(slid), precision ** 3);
      return third ? third.position : firstPosition;
    }
    const length = movement.length();
    if (length > 0) {
      const longer = movement.clone().setLength(length + radius * precision * 0.34);
      if (this.collisionsSphereCast(start, radius * precision * 0.66, longer, precision * 0.66)) return start.clone();
    }
    return null;
  }

  collisionsSphereCast(start, radius, movement, precision) {
    const length = movement.length();
    const hit = this.world.sphereCast(start, radius * precision, movement, length + radius * (1 - precision));
    if (hit) {
      const position = hit.point.clone().addScaledVector(hit.normal, radius);
      const path = position.clone().sub(start), pathLength = path.length(), p2 = precision * precision;
      let inner = this.world.sphereCast(start, radius * p2, path, pathLength + radius * (1 - p2));
      if (inner) {
        position.copy(start).addScaledVector(path.normalize(), Math.max(0, hit.distance - radius * (1 - p2)));
        return { position, normal: inner.normal, collider: inner.collider };
      }
      inner = this.world.rayCast(start, path, pathLength + radius * p2 * 0.999);
      if (inner) return { position: start.clone(), normal: inner.normal, collider: inner.collider };
      return { position, normal: hit.normal, collider: hit.collider };
    }
    const ray = this.world.rayCast(start, movement, length + radius * precision * 0.999);
    return ray ? { position: start.clone(), normal: ray.normal, collider: ray.collider } : null;
  }

  storeVelocities(dt) {
    this.velocityIndex = (this.velocityIndex + 1) % this.velocityHistorySize;
    const slot = this.velocityHistory[this.velocityIndex];
    const current = this.origin.clone().sub(this.lastPosition).divideScalar(dt);
    this.denormalizedVelocityAverage.addScaledVector(current.clone().sub(slot), 1 / this.velocityHistorySize);
    slot.copy(current);
    this.lastPosition.copy(this.origin);
  }
}
