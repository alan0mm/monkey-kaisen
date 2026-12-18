// Le personnage « Maki » : plus rapide que les autres, un sabre et une téléportation.
// - Le sabre : rangé sur la hanche gauche ou droite. En VR on le prend avec le grip près de la hanche, on le range
//   en lâchant le grip (il va sur la hanche la plus proche). Planter quelqu'un (un coup vers la pointe, avec le bout de
//   la lame) : 1 coup, jamais de K.O. ; il reste collé au sabre, sans pouvoir rien faire, 10 s ou jusqu'à ce qu'on le tape.
//   Un coup de sabre rapide dans le vide le jette. Puis 10 s d'attente.
// - La téléportation : A, puis un coup de la main droite dans le vide (poing fermé). On part là où on regarde, et tout ce qui
//   est sur le chemin est frappé et poussé : joueurs, voitures, arbres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const STAB_COOLDOWN = 10;  // attente entre deux coups de sabre (s)
export const DASH_COOLDOWN = 5;   // attente entre deux téléportations (s)
const DASH = 9, DASH_HIT = 1.3, DASH_PUSH = 9, ARMED = 0.6, DASH_PUNCH = 2.2; // distance, largeur du passage, poussée ; A reste prêt ce temps ; vitesse du coup (m/s)
const STAB_SPEED = 2.2, STAB_RADIUS = 0.27, DRAW_REACH = 0.32;
const FLING_SPEED = 5, FLING_AFTER = 0.5, FLING_MAX = 16; // jeter celui qui est planté : vitesse du coup (m/s), pas tout de suite après l'avoir planté (s)
const THRUST = 0.6;    // le coup doit aller vers la pointe : 1 tout droit, 0 de côté
const POINT_PART = 0.5; // seule la moitié de la lame côté pointe plante
const BLADE = 0.85, GUARD = 0.07, GRIP = 0.2; // la lame, puis la garde et la poignée, dans le repère du sabre (lame vers -Z)
const LINE_TIME = 0.35, MAX_LINES = 8;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const now = () => performance.now() / 1000;
const round = v => v.toArray().map(x => Math.round(x * 100) / 100);

// un point de la lame, à s mètres de la main (pose : { p, q } du sabre)
export function bladePoint(pose, s) { return pose.p.clone().addScaledVector(V(0, 0, -1).applyQuaternion(pose.q), s); }

// où pend le sabre rangé : side -1 hanche gauche, 1 hanche droite. La lame part vers l'arrière et le bas.
export function hipPose(gorilla, head, headQuat, side) {
  const { neck, bodyQuat } = gorilla.bodyFromHead(head, headQuat);
  const down = V(0, -1, 0).applyQuaternion(bodyQuat), right = V(1, 0, 0).applyQuaternion(bodyQuat), ahead = V(0, 0, -1).applyQuaternion(bodyQuat);
  const p = neck.clone().addScaledVector(down, 0.33).addScaledVector(right, side * 0.25).addScaledVector(ahead, 0.04);
  const blade = ahead.clone().multiplyScalar(-0.75).addScaledVector(down, 0.6).addScaledVector(right, side * 0.12).normalize();
  const z = blade.clone().negate(), y = right.clone().multiplyScalar(side).projectOnPlane(z).normalize(), x = y.clone().cross(z);
  return { p, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)) };
}

export class Maki {
  // teleport(tête) ; onStab(), onDash(), onDraw(rangé) : sons et vibrations
  constructor({ scene, physics, players, fight, tk, teleport, onStab, onDash, onDraw, onFling }) {
    Object.assign(this, { scene, physics, players, fight, tk, teleport, onStab, onDash, onDraw, onFling,
      equipped: false, place: 1, stabReady: 0, stabAt: -9, onBlade: null, dashReady: 0, armedUntil: 0, lastTip: null, lastHead: null, me: null, lines: [], swords: new Map() });
    this.mine = makeSword();
    this.mine.visible = false;
    scene.add(this.mine);
    this.effects = new Lines(scene);
  }

  // place : 0 hanche gauche, 1 hanche droite, 2 main gauche, 3 main droite
  toggle() { this.equipped = !this.equipped; this.place = 1; return this.equipped; }
  get inHand() { return this.equipped && this.place >= 2 ? this.place - 2 : -1; }
  get stabWait() { return Math.max(0, this.stabReady - now()); }
  get dashWait() { return Math.max(0, this.dashReady - now()); }

  hips() { const m = this.me; return m?.gorilla ? [-1, 1].map(s => hipPose(m.gorilla, m.head, m.headQuat, s)) : null; }

  // VR : le grip se ferme près de la hanche où est le sabre
  draw(hand, at) {
    if (!this.equipped || this.inHand >= 0 || this.fight.stuck) return false;
    const hip = this.hips()?.[this.place];
    if (!hip) return false;
    const handle = hip.p.clone().addScaledVector(V(0, 0, 1).applyQuaternion(hip.q), 0.08);
    if (at.distanceTo(handle) > DRAW_REACH) return false;
    this.place = 2 + hand;
    this.lastTip = null;
    this.onDraw?.(false);
    return true;
  }

  // VR : le grip s'ouvre : le sabre va sur la hanche la plus proche de la main
  sheathe(hand, at) {
    if (this.inHand !== hand) return false;
    const hips = this.hips();
    this.place = hips && at.distanceTo(hips[0].p) < at.distanceTo(hips[1].p) ? 0 : 1;
    this.onDraw?.(true);
    return true;
  }

  // celui qui est planté sur ma lame, ou null (juste après le coup, le réseau ne l'a pas encore dit)
  get victim() {
    const v = this.onBlade, other = v && this.players.others.get(v.id);
    if (!other || this.inHand < 0 || (other.target.j?.[0] !== this.players.net.myId && now() - v.since > 1)) this.onBlade = null;
    return this.onBlade;
  }

  // jette celui qui est planté
  fling(velocity) {
    if (!this.victim) return false;
    const { id } = this.victim;
    this.players.net.send({ t: 'drop', to: id, v: round(velocity.clampLength(0, FLING_MAX)) });
    this.fight.lastPunch.set(id, now());
    this.onBlade = null;
    this.onFling?.();
    return true;
  }

  // au clavier : G sort le sabre dans la main droite ou le range sur la hanche droite
  toggleHand() {
    if (!this.equipped || this.fight.stuck) return;
    if (this.inHand >= 0) { this.place = 1; this.onDraw?.(true); } else { this.place = 3; this.lastTip = null; this.onDraw?.(false); }
  }

  // VR : A rend la téléportation prête un court instant ; le coup de poing dans le vide la lance
  arm() { if (this.equipped && !this.dashWait) this.armedUntil = now() + ARMED; }
  get armed() { return now() < this.armedUntil; }

  // la téléportation : eyes, dir (le regard)
  dash(eyes, dir) {
    if (!this.equipped || this.dashWait || this.fight.stuck) return false;
    const d = dir.clone().normalize(), wall = this.physics.rayCast(eyes, d, DASH);
    const length = wall ? Math.max(0, wall.distance - 0.45) : DASH;
    if (length < 0.8) return false;
    const end = eyes.clone().addScaledVector(d, length), path = new THREE.Line3(eyes.clone(), end), near = V(0, 0, 0);
    this.dashReady = now() + DASH_COOLDOWN;
    this.armedUntil = 0;
    const push = d.clone().setY(Math.max(0, d.y)).normalize().multiplyScalar(DASH_PUSH).add(V(0, 2, 0));
    // les joueurs sur le chemin prennent un coup et sont poussés
    this.players.others.forEach((o, id) => {
      if (!o.gorilla || o.target.k) return;
      path.closestPointToPoint(o.head, true, near);
      if (near.distanceTo(o.head) > DASH_HIT) return;
      this.players.net.send({ t: 'mk', k: 1, to: id, d: round(push.clone().clampLength(0, 10)) });
      this.fight.seen.set(id, now());
    });
    // les voitures et les arbres aussi
    for (const t of this.tk?.things ?? []) {
      if (t.owner && t.owner !== this.players.net.myId && (t.mode === 'held' || t.mode === 'fly')) continue;
      const c = this.tk.centerOf(t);
      path.closestPointToPoint(c, true, near);
      if (near.distanceTo(c) > t.radius + 0.6) continue;
      this.tk.take(t);
      t.mode = 'fly';
      t.velocity.copy(push).multiplyScalar(1.4).add(V(0, 3, 0));
      t.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2);
      this.tk.send(t);
    }
    this.players.net.send({ t: 'mk', k: 2, p: round(eyes), q: round(end) });
    this.streak(eyes, end);
    this.teleport(end, d);
    this.onDash?.();
    return true;
  }

  streak(a, b) {
    this.lines.push({ a: a.clone().add(V(0, -0.25, 0)), b: b.clone().add(V(0, -0.25, 0)), width: 0.16, age: 0, life: LINE_TIME, color: 0xe8f4ff });
    this.lines.push({ a: a.clone().add(V(0, -0.25, 0)), b: b.clone().add(V(0, -0.25, 0)), width: 0.42, age: 0, life: LINE_TIME * 0.8, color: 0x6fa8ff });
    this.trim();
  }

  slash(p) {
    const dir = V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(0.32);
    this.lines.push({ a: p.clone().sub(dir), b: p.clone().add(dir), width: 0.02, age: 0, life: 0.28, color: 0xffffff });
    this.lines.push({ a: p.clone().sub(dir), b: p.clone().add(dir), width: 0.07, age: 0, life: 0.22, color: 0xff3b5c });
    this.trim();
  }
  trim() { while (this.lines.length > MAX_LINES) this.lines.shift(); }

  // un message d'un autre joueur
  receive(m) {
    if (m.k === 0) this.slash(V(...m.p));
    else if (m.k === 2) this.streak(V(...m.p), V(...m.q));
  }

  // le sabre d'un joueur (moi compris), s'il l'a en main ; null sinon
  swordOf(id) {
    if (id === this.players.net.myId) return this.inHand >= 0 ? { p: this.mine.position.clone(), q: this.mine.quaternion.clone() } : null;
    const o = this.players.others.get(id);
    if (!o?.gorilla || o.target.e !== 5 || o.target.k || (o.target.w ?? 1) < 2) return null;
    const pose = this.poseOf(o.target.w, o.gorilla, o.head, o.quat, o.hands);
    return pose && { p: pose.p.clone(), q: pose.q.clone() };
  }

  // où doit être la tête d'un joueur planté : pin = [par qui, où sur la lame, écart de la tête]
  glue([by, s, x, y, z]) {
    const sword = this.swordOf(by);
    return sword ? bladePoint(sword, s).add(V(x, y, z)) : null;
  }

  reset() { this.lines = []; this.stabReady = this.dashReady = this.armedUntil = 0; this.place = 1; this.onBlade = null; }

  // le sabre en monde : place (0..3), et la pose du singe (head, headQuat, hands)
  poseOf(place, gorilla, head, headQuat, hands) {
    if (place >= 2) { const h = hands[place - 2]; return { p: h.position, q: h.quaternion }; }
    return gorilla ? hipPose(gorilla, head, headQuat, place ? 1 : -1) : null;
  }

  // à chaque image, après la pose : me = { head, headQuat, hands, gorilla }
  update(dt, me) {
    this.me = me;
    const pose = this.equipped ? this.poseOf(this.place, me.gorilla, me.head, me.headQuat, me.hands) : null;
    this.mine.visible = !!pose;
    if (pose) { this.mine.position.copy(pose.p); this.mine.quaternion.copy(pose.q); }
    if (pose && this.inHand >= 0 && !this.fight.stuck) this.stab(dt, pose, me.head); else this.lastTip = null;
    this.lastHead = me.head.clone();

    // les sabres des autres joueurs qui ont Maki
    const seen = new Set();
    this.players.others.forEach((o, id) => {
      if (!o.gorilla || o.target.e !== 5) return;
      seen.add(id);
      let sword = this.swords.get(id);
      if (!sword) { sword = makeSword(); this.scene.add(sword); this.swords.set(id, sword); }
      const p = this.poseOf(o.target.w ?? 1, o.gorilla, o.head, o.quat, o.hands);
      sword.visible = !!p;
      if (p) { sword.position.copy(p.p); sword.quaternion.copy(p.q); }
    });
    this.swords.forEach((sword, id) => { if (!seen.has(id)) { sword.removeFromParent(); this.swords.delete(id); } });

    this.lines = this.lines.filter(l => (l.age += dt) < l.life);
    this.effects.draw(this.lines);
  }

  // un coup vers la pointe, et le bout de la lame entre dans quelqu'un : planté
  stab(dt, pose, head) {
    const forward = V(0, 0, -1).applyQuaternion(pose.q), guard = pose.p.clone().addScaledVector(forward, GUARD), tip = guard.clone().addScaledVector(forward, BLADE);
    const last = this.lastTip;
    this.lastTip = tip.clone();
    if (!last || !this.lastHead) return;
    const move = tip.clone().sub(last).sub(head.clone().sub(this.lastHead));
    if (move.length() > 1) return; // téléportation
    // la vraie manette par rapport à la tête (la main du singe, elle, peut rester bloquée contre le sol)
    const t = now(), P = this.fight.player, rel = P.hands[this.inHand].local.clone().sub(P.headLocal).applyAxisAngle(V(0, 1, 0), P.yaw).addScaledVector(forward, GUARD + BLADE);
    this.recent = (this.recent ?? []).filter(r => t - r.t < 0.08).concat({ t, rel });
    if (this.victim) { // quelqu'un est planté : un coup rapide dans le vide le jette
      const old = this.recent[0], span = t - old.t, swing = rel.clone().sub(old.rel).divideScalar(Math.max(span, 1e-3));
      if (t - this.victim.since > FLING_AFTER && span > 0.04 && swing.length() > FLING_SPEED) this.fling(swing.multiplyScalar(2.2).add(V(0, 2, 0)));
      return;
    }
    if (this.stabWait) return;
    if (move.dot(forward) / dt < STAB_SPEED || move.length() > 1 || move.clone().normalize().dot(forward) < THRUST) return;
    const p = V(0, 0, 0), near = V(0, 0, 0);
    for (const [id, o] of this.players.others) {
      if (!o.gorilla || o.target.k) continue;
      const body = new THREE.Line3(o.head, o.head.clone().add(V(0, -0.6, 0)));
      for (let s = 0; s <= 6; s++) {
        const along = GUARD + BLADE * (POINT_PART + (1 - POINT_PART) * s / 6);
        p.copy(pose.p).addScaledVector(forward, along);
        body.closestPointToPoint(p, true, near);
        if (p.distanceTo(near) > STAB_RADIUS) continue;
        this.stabReady = now() + STAB_COOLDOWN;
        const push = forward.clone().clampLength(0, 1);
        this.players.net.send({ t: 'mk', k: 0, to: id, d: round(push), p: round(p), s: Math.round(along * 100) / 100, o: round(o.head.clone().sub(p).clampLength(0, 0.9)) });
        this.fight.seen.set(id, now());
        this.stabAt = now();
        this.onBlade = { id, since: now() };
        this.slash(p);
        this.onStab?.();
        return;
      }
    }
  }
}

// --- Le sabre : longue lame droite à la pointe coupée, garde en fourrure blanche, poignée entourée de tissu beige ---
// deux objets seulement (le métal, et le reste) pour ne pas trop charger le casque
const METAL = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.25 });
const SOFT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
let parts = null;
function paint(geometry, hex) {
  const g = (geometry.index ? geometry.toNonIndexed() : geometry), c = new THREE.Color(hex), n = g.attributes.position.count;
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
  g.clearGroups();
  return g;
}
function swordParts() {
  if (parts) return parts;
  // la lame : vue de côté, un long rectangle dont le bout est coupé en biais
  const width = 0.05, shape = new THREE.Shape();
  shape.moveTo(0, -width / 2); shape.lineTo(BLADE - 0.1, -width / 2); shape.lineTo(BLADE, width / 2); shape.lineTo(0, width / 2); shape.lineTo(0, -width / 2);
  const blade = new THREE.ExtrudeGeometry(shape, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 1 })
    .translate(0, 0, -0.005).rotateY(Math.PI / 2).translate(0, 0, -GUARD); // longueur vers -Z, largeur sur Y (tranchant en bas), épaisseur sur X
  const edge = new THREE.BoxGeometry(0.004, 0.008, BLADE - 0.12).translate(0, -width / 2 + 0.002, -GUARD - (BLADE - 0.12) / 2);
  const cap = new THREE.CylinderGeometry(0.024, 0.02, 0.035, 10).rotateX(Math.PI / 2).translate(0, 0, -GUARD + GRIP + 0.035);
  // la fourrure : une boule hérissée autour de la garde
  const fur = new THREE.IcosahedronGeometry(0.055, 1), p = fur.attributes.position, n = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) { n.fromBufferAttribute(p, i); n.multiplyScalar(0.75 + 0.6 * Math.abs(Math.sin(i * 12.9898) * 0.9)); n.z *= 0.6; p.setXYZ(i, n.x, n.y, n.z); }
  fur.translate(0, 0, -GUARD + 0.015);
  const grip = new THREE.CylinderGeometry(0.019, 0.022, GRIP, 10).rotateX(Math.PI / 2).translate(0, 0, -GUARD + GRIP / 2 + 0.02);
  const rings = [0.05, 0.11, 0.17].map(z => paint(new THREE.TorusGeometry(0.021, 0.004, 5, 10).translate(0, 0, -GUARD + 0.02 + z), 0x8f7350));
  const metal = mergeGeometries([paint(blade, 0xd4d9df), paint(edge, 0xf4f7fa), paint(cap, 0x1d2433)]);
  const soft = mergeGeometries([paint(fur, 0xf2efe8), paint(grip, 0xc8a77a), ...rings]);
  metal.computeVertexNormals(); soft.computeVertexNormals();
  parts = [[metal, METAL], [soft, SOFT]];
  return parts;
}
function makeSword() {
  const group = new THREE.Group();
  for (const [geometry, material] of swordParts()) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

// des traits de lumière : la téléportation (un long trait) et les coups de sabre (une entaille)
class Lines {
  constructor(scene) {
    this.meshes = Array.from({ length: MAX_LINES }, () => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0),
        new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 5;
      scene.add(mesh);
      return mesh;
    });
  }
  draw(lines) {
    const up = V(0, 1, 0);
    this.meshes.forEach((mesh, i) => {
      const l = lines[i];
      mesh.visible = !!l;
      if (!l) return;
      const along = l.b.clone().sub(l.a), k = l.age / l.life;
      mesh.position.copy(l.a);
      mesh.quaternion.setFromUnitVectors(up, along.clone().normalize());
      mesh.scale.set(l.width * (1 - 0.6 * k), along.length(), l.width * (1 - 0.6 * k));
      mesh.material.color.setHex(l.color).multiplyScalar(1 - k);
    });
  }
}
