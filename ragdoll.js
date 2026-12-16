// Le corps tout mou d'un joueur K.O. : quelques boules reliées entre elles, qui tombent et roulent sur le décor.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Y = V(0, 1, 0), FINGERS = V(0, -1, -1).normalize(); // direction des doigts dans le repère de la manette
const THROW_SPEED = 2;  // en dessous, on l'a posé, pas lancé (m/s)
const SLAM_SPEED = 2.5; // vitesse minimale contre un mur, le sol, un plafond... pour que l'impact compte (m/s)
const CRASH_SPEED = 3;  // vitesse minimale pour casser un mur, lancé, porté ou poussé par un coup (m/s)
const CRASH_FLOOR = 6.5; // et pour fissurer le sol en tombant, sans être lancé (m/s)
const STEP = 1 / 120, GRAVITY = 9.8, MAX_SPEED = 20, FRICTION = 0.12, ITERATIONS = 10;

// Les boules, dans le repère du corps : origine au cou, regard vers -Z.
const HEAD = 0, NECK = 1, LEFT = 2, RIGHT = 3, PELVIS = 4, HAND_L = 5, HAND_R = 6;
const REST = [V(0, 0.11, -0.03), V(0, 0, 0), V(-0.12, -0.09, 0), V(0.12, -0.09, 0), V(0, -0.3, 0)];
const RADIUS = [0.13, 0.08, 0.1, 0.1, 0.11, 0.05, 0.05];
// [a, b, distance min, distance max]
const rigid = (a, b) => { const d = REST[a].distanceTo(REST[b]); return [a, b, d, d]; };
const LINKS = [
  rigid(NECK, LEFT), rigid(NECK, RIGHT), rigid(LEFT, RIGHT), rigid(NECK, PELVIS), rigid(LEFT, PELVIS), rigid(RIGHT, PELVIS),
  rigid(HEAD, NECK), [HEAD, PELVIS, 0.3, 9], [HEAD, LEFT, 0.14, 9], [HEAD, RIGHT, 0.14, 9],
  [LEFT, HAND_L, 0.3, 0.76], [RIGHT, HAND_R, 0.3, 0.76], [PELVIS, HAND_L, 0.15, 9], [PELVIS, HAND_R, 0.15, 9],
];

// Les endroits par où on peut attraper un corps : tête, cou, bassin, main gauche, main droite.
const GRAB = [HEAD, NECK, PELVIS, HAND_L, HAND_R];
export function grabPoints(eyes, headQuat, bodyQuat, hands, neckToEyes) {
  const neck = neckToEyes.clone().applyQuaternion(headQuat).negate().add(eyes);
  return [REST[HEAD].clone().applyQuaternion(headQuat).add(neck), neck, REST[PELVIS].clone().applyQuaternion(bodyQuat).add(neck),
    hands[0].position.clone(), hands[1].position.clone()];
}

export class Ragdoll {
  // neck, bodyQuat, hands : la pose au moment du K.O. ; velocity : la vitesse du joueur ; push : l'élan du dernier coup
  constructor(physics, neckToEyes, { neck, bodyQuat, hands, velocity, push }) {
    Object.assign(this, { physics, neckToEyes, pin: -1, pinAt: V(0, 0, 0), time: 0, flying: false, slammed: false, crash: null, near: [], center: V(Infinity, 0, 0) });
    this.p = REST.map(r => r.clone().applyQuaternion(bodyQuat).add(neck)).concat(hands.map(h => h.clone()));
    // le coup part surtout dans la tête : le corps bascule
    this.v = this.p.map((_, i) => velocity.clone().addScaledVector(push, i === HEAD ? 1.5 : i === PELVIS ? 0.3 : 0.9));
  }

  grab(point) { this.flying = false; this.pin = GRAB[point]; this.pinAt.copy(this.p[this.pin]); }
  throw(velocity) { this.pin = -1; this.flying = velocity.length() > THROW_SPEED; this.v.forEach(v => v.copy(velocity)); }

  step(dt) {
    if (this.pin >= 0 && this.pinAt.distanceTo(this.p[this.pin]) > 2) { // le porteur a fait un grand saut : on le suit d'un coup
      const move = this.pinAt.clone().sub(this.p[this.pin]);
      this.p.forEach(p => p.add(move));
    }
    this.time = Math.min(this.time + dt, 0.1);
    const steps = Math.floor(this.time / STEP);
    this.time -= steps * STEP;
    this.movers = this.physics.moversNear(this.p[NECK], 2.5);
    const from = this.pin >= 0 ? this.p[this.pin].clone() : null;
    for (let s = 1; s <= steps; s++) this.substep(from && from.clone().lerp(this.pinAt, s / steps));
  }

  substep(pinned) {
    const { p, v, pin } = this, before = p.map(x => x.clone());
    if (p[NECK].distanceTo(this.center) > 1 || this.version !== this.physics.version) {
      this.version = this.physics.version;
      this.center.copy(p[NECK]);
      this.near = this.physics.near(this.center, 2.5);
    }
    p.forEach((x, i) => { v[i].y -= GRAVITY * STEP; v[i].clampLength(0, MAX_SPEED); x.addScaledVector(v[i], STEP); });
    const d = V(0, 0, 0), n = V(0, 0, 0);
    for (let k = 0; k < ITERATIONS; k++) {
      if (pinned) p[pin].copy(pinned);
      for (const [a, b, min, max] of LINKS) {
        d.copy(p[b]).sub(p[a]);
        const length = d.length() || 1e-6, wanted = THREE.MathUtils.clamp(length, min, max);
        if (wanted === length) continue;
        // une main est légère, ce qui est tenu ne bouge pas
        const wa = a === pin ? 0 : 1, wb = b === pin ? 0 : b >= HAND_L ? 4 : 1;
        d.multiplyScalar((length - wanted) / length / (wa + wb));
        p[a].addScaledVector(d, wa);
        p[b].addScaledVector(d, -wb);
      }
      p.forEach((x, i) => {
        if (i === pin) return;
        for (const c of this.movers.length ? this.near.concat(this.movers) : this.near) {
          const gap = PhysicsWorld.distance(c, x.x, x.y, x.z, n) - RADIUS[i];
          if (gap >= 0) continue;
          x.addScaledVector(n, -gap);
          const speed = i < HAND_L ? -v[i].dot(n) : 0; // le choc le plus fort : c'est là que le mur casse
          if (speed > (n.y > 0.6 && !this.flying ? CRASH_FLOOR : CRASH_SPEED) && speed > (this.crash?.speed ?? 0)) {
            this.crash = { point: x.clone().addScaledVector(n, -RADIUS[i]), normal: n.clone(), speed, collider: c };
          }
          // lancé contre n'importe quoi : mur, sol, plafond, voiture (les mains ne comptent pas)
          if (this.flying && i < HAND_L && v[i].dot(n) < -SLAM_SPEED) {
            this.flying = false;
            this.slammed = true;
          }
          // frottement : on annule une partie du glissement
          d.copy(x).sub(before[i]).projectOnPlane(n);
          x.addScaledVector(d, -FRICTION);
        }
      });
    }
    p.forEach((x, i) => v[i].copy(x).sub(before[i]).divideScalar(STEP).multiplyScalar(0.998));
  }

  // La pose à dessiner et à envoyer : mêmes informations que pour un joueur debout, plus la rotation du corps.
  pose() {
    const { p } = this, up = p[NECK].clone().sub(p[PELVIS]).normalize();
    const right = p[RIGHT].clone().sub(p[LEFT]).projectOnPlane(up).normalize();
    const bodyQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, right.clone().cross(up)));
    const turn = (q, axis, to) => new THREE.Quaternion().setFromUnitVectors(axis.clone().applyQuaternion(q).normalize(), to.normalize()).multiply(q);
    const headQuat = turn(bodyQuat, REST[HEAD], p[HEAD].clone().sub(p[NECK]));
    const hands = [0, 1].map(i => ({ position: p[HAND_L + i].clone(), curl: [0.3, 0.3, 0.3],
      quaternion: turn(bodyQuat, FINGERS, p[HAND_L + i].clone().sub(p[LEFT + i])) }));
    const eyes = this.neckToEyes.clone().applyQuaternion(headQuat).add(p[NECK]);
    return { eyes, headQuat, hands, bodyQuat };
  }

  // où remettre la tête au réveil
  standUp() { return this.p[NECK].clone().addScaledVector(Y, 0.3); }
}
