// Le pouvoir du personnage « Mob » : la télékinésie. Une seule compétence, 25 s d'attente, sur la touche A :
// - visée sur un joueur, main poussée en avant : il est projeté ; main ramenée vers soi : il est attiré et tenu en l'air ;
// - visée sur une voiture ou un arbre : on le soulève.
// On garde A appuyé pour tenir, on lâche A pour lancer (avec l'élan de la main).
// Celui qui tient un objet le fait bouger et l'envoie aux autres 20 fois par seconde.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';
import { Quads, MATERIALS } from './ville.js?v=1';

export const TK_COOLDOWN = 25;
const PLAYER_RANGE = 14, PLAYER_CONE = 0.45;  // m, rad
const OBJECT_RANGE = 32, OBJECT_CONE = 0.3;
const PUSH_SPEED = 13, PSY_THROW = 18;       // m/s
const HOLD_TIME = 6, REST_TIME = 20, LOST_TIME = 3, SEND_EVERY = 0.05, AURA_TIME = 0.8; // s
const CRUSH_SPEED = 4;                       // une voiture (ou un arbre) plus rapide que ça fait mal (m/s)
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const now = () => performance.now() / 1000;
const round = (a, k = 100) => a.toArray().map(x => Math.round(x * k) / k);

// --- Les arbres : des blocs tournés. Ils sont dessinés ensemble, par pâté de maisons ;
// celui qu'on arrache est effacé de l'ensemble et devient un objet à part ---
export class Trees {
  constructor(planted, scene) {
    const maker = new PhysicsWorld(), chunks = new Map();
    this.list = planted.map(([x, base, z, blocks]) => {
      const group = new THREE.Group();
      group.position.set(x, base, z);
      const list = blocks.map(([color, a, b, c, hx, hy, hz, ...q]) => ({ color, at: V(a, b, c), half: [hx, hy, hz], quat: new THREE.Quaternion(...q) }));
      const bark = list[0].color, leaves = list.filter(b => b.color !== bark);
      const reach = b => [0, 1, 2].reduce((sum, k) => sum + Math.abs(V(0, 0, 0).setComponent(k, b.half[k]).applyQuaternion(b.quat).y), 0);
      const top = Math.max(...list.map(b => b.at.y + reach(b))), crown = leaves.reduce((sum, b) => sum + b.at.y, 0) / Math.max(1, leaves.length) || top;
      // collisions : le tronc et le feuillage (pas les branches)
      const parts = [list[0], ...leaves].map(b => {
        const c = Object.assign(maker.add({ type: 'box', pos: group.position.clone().add(b.at), half: V(...b.half), quat: b.quat }), { box: new THREE.Box3(), moving: true });
        c.box.setFromCenterAndSize(c.pos, V(2, 2, 2).multiplyScalar(c.bound));
        return { c, offset: b.at, quat: b.quat };
      });
      const tree = { x, z, base, group, parts, blocks: list, height: top, crown: { y: base + crown, r: 2.2 } };
      const key = `${Math.round(x / 60)},${Math.round(z / 60)}`;
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(tree);
      return tree;
    });
    const write = (out, tree, origin) => tree.blocks.forEach(b => out.turned(b.at.clone().add(origin), b.half, b.quat, b.color));
    for (const trees of chunks.values()) {
      const out = new Quads(trees.reduce((sum, t) => sum + t.blocks.length * 6, 0));
      for (const tree of trees) { tree.from = out.count * 6; write(out, tree, tree.group.position); tree.to = out.count * 6; }
      const mesh = new THREE.Mesh(out.geometry(), MATERIALS.mat);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      for (const tree of trees) {
        const { index } = mesh.geometry, whole = index.array.slice(tree.from, tree.to);
        tree.lift = up => { // arraché : dessiné à part
          if (up && !tree.group.children.length) {
            const own = new Quads(tree.blocks.length * 6);
            write(own, tree, V(0, 0, 0));
            tree.group.add(new THREE.Mesh(own.geometry(), MATERIALS.mat));
            scene.add(tree.group);
          }
          tree.group.visible = up;
          if (up) index.array.fill(0, tree.from, tree.to); else index.array.set(whole, tree.from);
          index.needsUpdate = true;
        };
      }
    }
    this.solids = this.list.flatMap(t => t.parts.map(p => p.c));
  }
}

// --- L'aura violette : la même flamme que les poings de Yuji, en violet, sur n'importe quelle forme ---
const NOISE = `float wave(vec3 p, float t){ return sin(p.x*5.0+t*7.0)*sin(p.y*6.0-t*9.0)*0.5 + sin(p.z*7.0+p.y*4.0-t*11.0)*0.3 + sin((p.x-p.z)*11.0+t*13.0)*0.2; }`;
class Aura {
  constructor(scene, count) {
    this.time = { value: 0 };
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 4), new THREE.ShaderMaterial({
      uniforms: { time: this.time }, transparent: true, depthWrite: false,
      vertexShader: `uniform float time; varying vec3 vP; varying float vRim; ${NOISE}
        void main(){
          float w = wave(position, time + float(gl_InstanceID) * 1.7), up = max(position.y, 0.0);
          vec3 p = position * (1.0 + 0.16 * w);
          p.xz *= 1.0 - 0.3 * up;
          p.y += up * up * (0.35 + 0.3 * w);
          vec4 view = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
          vRim = abs(dot(normalize(normalMatrix * mat3(instanceMatrix) * normal), normalize(-view.xyz)));
          vP = position;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `uniform float time; varying vec3 vP; varying float vRim; ${NOISE}
        void main(){
          float w = wave(vP * 1.6, time * 1.3), vein = smoothstep(0.13, 0.0, abs(w)), hot = vein * (0.45 + 0.55 * vRim);
          vec3 c = mix(vec3(0.28, 0.0, 0.62), vec3(0.62, 0.12, 1.0), smoothstep(-0.5, 0.5, w));
          c = mix(c, vec3(0.95, 0.78, 1.0), hot);
          float a = (0.3 + 0.45 * hot) * smoothstep(0.0, 0.6, vRim) * (1.0 - 0.7 * smoothstep(0.4, 1.0, vP.y));
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
    }), count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.max = count;
  }
  // shapes : [{ position, quaternion, scale }]
  draw(dt, shapes) {
    this.time.value = (this.time.value + dt) % 1000;
    const m = new THREE.Matrix4();
    shapes.slice(0, this.max).forEach((s, i) => this.mesh.setMatrixAt(i, m.compose(s.position, s.quaternion, s.scale)));
    this.mesh.count = Math.min(shapes.length, this.max);
    this.mesh.visible = this.mesh.count > 0;
    if (this.mesh.count) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// --- La télékinésie ---
export class Telekinesis {
  // aim() : { from: la main, dir: la direction visée, hand: la main droite, eyes } ; throwVelocity() : l'élan de la main au lâcher
  // onCast(type), onImpact(crash), onChange() : sons, destruction, ombres
  constructor({ scene, physics, cars, trees, players, fight, aim, throwVelocity, onCast, onImpact, onChange }) {
    Object.assign(this, { physics, cars, players, fight, aim, throwVelocity, onCast, onImpact, onChange,
      equipped: false, readyAt: 0, held: null, holdUntil: 0, sent: 0, castAt: -9, lastCrush: -9 });
    this.aura = new Aura(scene, 24);
    const parts = (solids, offset) => solids.map((c, i) => ({ c, offset: offset(i) }));
    this.things = cars.list.map(car => ({
      kind: 'car', car, group: car.group, center: V(0, 0.9, 0), size: V(1.35, 1.15, 2.65), radius: 2.6, holdAt: 4,
      parts: car.solids.map(s => ({ c: s.c, offset: V(0, s.y, s.back) })),
      balls: [-0.75, 0.75].flatMap(x => [-1.95, 1.95].flatMap(z => [0.3, 1.0].map(y => ({ o: V(x, y, z), r: 0.22 }))))
        .concat([-0.7, 0.7].flatMap(x => [-1, 1].map(z => ({ o: V(x, 1.65, z + 0.2), r: 0.15 })))),
    })).concat(trees.list.map(tree => ({
      kind: 'tree', tree, group: tree.group, center: V(0, tree.height * 0.55, 0), size: V(tree.crown.r * 1.3, tree.height * 0.6, tree.crown.r * 1.3),
      radius: tree.height, holdAt: 6, parts: tree.parts,
      balls: [{ o: V(0, 0.3, 0), r: 0.3 }, { o: V(0, tree.crown.y - tree.base, 0), r: tree.crown.r * 0.9 }],
    })));
    this.things.forEach((t, i) => Object.assign(t, { id: i, mode: null, owner: null, velocity: V(0, 0, 0), spin: V(0, 0, 0), last: t.group.position.clone(), restAt: 0, heard: 0, target: null, hitAt: 0 }));
  }

  toggle() { this.letGo(); this.equipped = !this.equipped; return this.equipped; }
  get wait() { return Math.max(0, this.readyAt - now()); }
  get active() { return !!this.held || !!this.fight.holding?.psy || now() - this.castAt < AURA_TIME; }
  centerOf(t) { return t.center.clone().applyQuaternion(t.group.quaternion).add(t.group.position); }

  // la touche A. pull : la main revient vers moi
  press(pull) {
    if (!this.equipped || this.wait || this.held || this.fight.holding || this.fight.ko) return;
    const { dir, eyes, hand } = this.aim();
    const angle = p => p.clone().sub(eyes).angleTo(dir);
    let victim = null;
    this.players.others.forEach((o, id) => {
      if (!o.gorilla || o.target.k || o.head.distanceTo(eyes) > PLAYER_RANGE || angle(o.head) > PLAYER_CONE) return;
      if (!victim || angle(o.head) < angle(victim.o.head)) victim = { id, o };
    });
    if (victim) {
      if (pull) {
        this.players.net.send({ t: 'psy', to: victim.id, k: 1, i: 1, d: [0, 0, 0] });
        this.fight.holding = { id: victim.id, hand: 1, since: now(), psy: true };
        this.holdUntil = now() + HOLD_TIME;
      } else this.players.net.send({ t: 'psy', to: victim.id, k: 0, i: 1, d: round(dir.clone().setY(Math.max(dir.y, 0) + 0.2).setLength(PUSH_SPEED)) });
      return this.cast(pull ? 'pull' : 'push');
    }
    let best = null;
    for (const t of this.things) {
      if (t.owner && t.owner !== this.players.net.myId && (t.mode === 'held' || t.mode === 'fly')) continue; // un autre le tient
      const c = this.centerOf(t), d = c.distanceTo(eyes);
      if (d > OBJECT_RANGE || angle(c) > OBJECT_CONE + Math.atan(t.radius * 0.4 / d)) continue;
      if (!best || angle(c) < angle(this.centerOf(best))) best = t;
    }
    if (!best) return;
    this.take(best);
    best.mode = 'held';
    best.hold = THREE.MathUtils.clamp(this.centerOf(best).distanceTo(hand), 3, 9);
    this.held = best;
    this.holdUntil = now() + HOLD_TIME;
    this.cast('grab');
  }

  cast(type) {
    this.readyAt = now() + TK_COOLDOWN;
    this.castAt = now();
    this.onCast?.(type);
  }

  // la touche A relâchée : on lance ce qu'on tient
  letGo() {
    if (this.fight.holding?.psy) this.fight.release(1, this.throwVelocity().multiplyScalar(1.3), PSY_THROW);
    const t = this.held;
    if (!t) return;
    this.held = null;
    t.mode = 'fly';
    t.velocity.copy(this.throwVelocity()).multiplyScalar(1.4).clampLength(0, 26);
    t.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(3);
    this.send(t);
    this.onCast?.('throw');
  }

  // l'objet quitte sa route ou sa place
  take(t) {
    if (t.car) t.car.taken = true; else if (!t.mode) t.tree.lift(true);
    t.owner = this.players.net.myId;
    t.spin.set(0, 0, 0);
    t.velocity.copy(t.car?.velocity ?? V(0, 0, 0));
  }

  home(t) {
    t.mode = t.owner = t.target = null;
    t.group.quaternion.identity();
    if (t.car) t.car.taken = false;
    else { t.group.position.set(t.tree.x, t.tree.base, t.tree.z); this.place(t); t.tree.lift(false); }
    this.onChange?.();
  }

  // tout revient à sa place (nouvelle salle)
  reset() { this.letGo(); this.things.forEach(t => { if (t.mode) this.home(t); }); }

  send(t) {
    this.sent = now();
    this.players.net.send({ t: 'tk', o: t.id, p: round(t.group.position), q: round(t.group.quaternion, 1000), s: t.mode === 'held' ? 1 : t.mode === 'fly' ? 2 : 3 });
  }

  // un autre joueur fait bouger un objet
  receive(m) {
    const t = this.things[m.o];
    if (!t || (t.owner === this.players.net.myId && t.mode && t.mode !== 'rest')) return; // c'est moi qui le tiens
    if (!t.mode) this.take(t);
    t.owner = m.from;
    t.mode = ['held', 'fly', 'rest'][m.s - 1];
    t.target = { p: V(...m.p), q: new THREE.Quaternion(...m.q).normalize() };
    t.heard = now();
    if (t.mode === 'rest') t.restAt = now();
  }

  // les collisions d'un objet sur le décor ; renvoie le choc le plus fort
  collide(t) {
    const center = this.centerOf(t), near = this.physics.near(center, t.radius + 1), n = V(0, 0, 0);
    let crash = null;
    for (const ball of t.balls) {
      const offset = ball.o.clone().applyQuaternion(t.group.quaternion), p = offset.clone().add(t.group.position);
      for (const c of near) {
        const gap = PhysicsWorld.distance(c, p.x, p.y, p.z, n) - ball.r;
        if (gap >= 0) continue;
        t.group.position.addScaledVector(n, -gap);
        p.addScaledVector(n, -gap);
        const into = t.velocity.dot(n);
        if (into >= 0) continue;
        if (-into > (crash?.speed ?? 0)) crash = { point: p.clone().addScaledVector(n, -ball.r), normal: n.clone(), speed: -into, collider: c };
        t.velocity.addScaledVector(n, -into * 1.25);
        const slide = t.velocity.clone().projectOnPlane(n);
        t.velocity.addScaledVector(slide, -0.12);
        t.spin.add(offset.clone().cross(n).multiplyScalar(-into * 0.15 / t.radius));
      }
    }
    return crash;
  }

  // place les blocs de collision sur l'objet
  place(t) {
    const { position, quaternion: whole } = t.group, quaternion = new THREE.Quaternion();
    for (const { c, offset, quat } of t.parts) {
      quaternion.copy(whole);
      c.pos.copy(offset).applyQuaternion(quaternion).add(position);
      if (quat) quaternion.multiply(quat);
      c.ax.set(1, 0, 0).applyQuaternion(quaternion); c.ay.set(0, 1, 0).applyQuaternion(quaternion); c.az.set(0, 0, 1).applyQuaternion(quaternion);
      c.box.setFromCenterAndSize(c.pos, V(2, 2, 2).multiplyScalar(c.bound));
    }
  }

  update(dt) {
    const t0 = now(), me = this.players.net.myId;
    if (this.held && t0 > this.holdUntil) this.letGo();
    if (this.fight.holding?.psy && t0 > this.holdUntil) this.letGo();
    for (const t of this.things) {
      if (!t.mode) { t.last.copy(t.group.position); continue; }
      const { position, quaternion } = t.group, mine = t.owner === me;
      if (mine && t.mode === 'held') { // vers l'endroit visé, devant la main
        const { dir, hand } = this.aim();
        t.hold += (t.holdAt - t.hold) * (1 - Math.exp(-2 * dt));
        const goal = hand.clone().addScaledVector(dir, t.hold).sub(t.center.clone().applyQuaternion(quaternion));
        goal.y = Math.max(goal.y, 0.3);
        t.velocity.copy(goal.sub(position).multiplyScalar(7)).clampLength(0, 22);
        const yaw = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.atan2(dir.x, dir.z) + (t.car ? 0 : 0));
        quaternion.slerp(yaw, 1 - Math.exp(-2.5 * dt));
        position.addScaledVector(t.velocity, dt);
        this.hit(t, this.collide(t));
      } else if (mine && t.mode === 'fly') { // il vole et rebondit
        t.velocity.y -= 9.8 * dt;
        position.addScaledVector(t.velocity, dt);
        if (t.spin.lengthSq() > 1e-6) quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(t.spin.clone().normalize(), t.spin.length() * dt));
        t.spin.multiplyScalar(Math.exp(-0.6 * dt));
        this.hit(t, this.collide(t));
        t.still = t.velocity.length() < 0.5 ? (t.still ?? 0) + dt : 0;
        if (t.still > 0.6 || position.y < -20) { t.mode = 'rest'; t.restAt = t0; this.send(t); this.onChange?.(); }
      } else if (t.target) { // un autre joueur le fait bouger
        const k = position.distanceTo(t.target.p) > 6 ? 1 : 1 - Math.exp(-15 * dt);
        position.lerp(t.target.p, k);
        quaternion.slerp(t.target.q, k);
        if (t.mode !== 'rest' && t0 - t.heard > LOST_TIME) { t.mode = 'rest'; t.restAt = t0; } // il est parti
      }
      if (!mine || t.mode === 'rest') t.velocity.copy(position).sub(t.last).divideScalar(Math.max(dt, 1e-3));
      if (t.car) { t.car.move.copy(position).sub(t.last); t.car.velocity.copy(t.velocity); }
      t.last.copy(position);
      this.place(t);
      if (t.mode === 'rest' && t0 - t.restAt > REST_TIME) this.home(t);
    }
    if (this.held && t0 - this.sent > SEND_EVERY) this.send(this.held);
    for (const t of this.things) if (t.owner === me && t.mode === 'fly' && t !== this.held && t0 - (t.sentAt ?? 0) > SEND_EVERY) { t.sentAt = t0; this.send(t); }
    this.checkCrush();
  }

  hit(t, crash) {
    if (!crash || crash.speed < 6 || now() - t.hitAt < 0.3) return;
    t.hitAt = now();
    this.onImpact?.(crash);
  }

  // une voiture ou un arbre lancé m'écrase : ça fait mal
  checkCrush() {
    const { fight } = this, head = fight.player.head();
    if (fight.ko || now() - this.lastCrush < 1.5) return;
    const points = [head, head.clone().add(V(0, -0.35, 0))], n = V(0, 0, 0);
    for (const t of this.things) {
      const velocity = t.mode ? t.velocity : t.car?.velocity;
      if (!velocity || velocity.length() < CRUSH_SPEED || (t.mode === 'held' && t.owner === this.players.net.myId)) continue;
      if (t.car && this.cars.carrier === t.car) continue; // je suis dessus
      if (this.centerOf(t).distanceTo(head) > t.radius + 1.5) continue;
      const touch = points.some(p => t.parts.some(({ c }) => PhysicsWorld.distance(c, p.x, p.y, p.z, n) < 0.3 && velocity.dot(n) > 1)); // n : du véhicule vers moi
      if (!touch) continue;
      this.lastCrush = now();
      fight.crushed(velocity.clone());
      return;
    }
  }

  // les auras : ma main et celle des autres quand le pouvoir est actif, les objets tenus ou lancés, les joueurs tenus
  draw(dt, hands) {
    const shapes = hands.map(position => ({ position, quaternion: new THREE.Quaternion(), scale: V(0.15, 0.15, 0.15) }));
    for (const t of this.things) {
      if (t.mode !== 'held' && t.mode !== 'fly') continue;
      // seulement ce que Mob a pris (pas ce que la téléportation de Maki a poussé)
      const psy = t.owner === this.players.net.myId ? this.equipped : [2, 3].includes(this.players.others.get(t.owner)?.target.e);
      if (!psy) continue;
      shapes.push({ position: this.centerOf(t), quaternion: t.group.quaternion, scale: t.size });
    }
    this.players.others.forEach(o => { if (o.gorilla && o.target.k?.[3] === 1) shapes.push({ position: o.head.clone().add(V(0, -0.2, 0)), quaternion: o.body, scale: V(0.45, 0.55, 0.45) }); });
    if (this.fight.holder?.psy && this.fight.ragdoll) shapes.push({ position: this.fight.ragdoll.p[1].clone(), quaternion: new THREE.Quaternion(), scale: V(0.45, 0.55, 0.45) });
    this.aura.draw(dt, shapes);
  }
}
