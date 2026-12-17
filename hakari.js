// Le personnage « Hakari » : deux attaques, chacune avec son attente.
// - Les portes (main gauche) : on claque des mains devant soi ; deux portes de train couchées à plat apparaissent
//   à la hauteur de la taille de l'adversaire visé, de chaque côté, et se referment sur lui (2 coups).
// - La boule : on prend une bille sur une hanche (grip), puis un coup sec du poignet de cette main lance une étoile
//   blanche qui laisse des étincelles (1 coup). Elle part toujours à l'horizontale.
// Celui qui lance annonce tout aux autres ; celui qui est visé vérifie lui-même s'il est pris dans les portes.
import * as THREE from 'three';

export const DOOR_COOLDOWN = 12;   // attente entre deux portes (s)
export const BALL_COOLDOWN = 4;    // attente entre deux boules (s)
export const CLOSE_AT = 0.45;      // les portes claquent ce temps après le clap (s)
export const DOOR_HITS = 2;        // les portes comptent pour autant de coups
export const DOOR_CATCH = 0.85;    // pris entre les portes : à moins de ça du milieu (m)
const DOOR_RANGE = 14, DOOR_CONE = 0.5, DOOR_AHEAD = 3.5; // portée, cône de visée (rad), sans cible : devant soi (m)
const DOOR_LIFE = 1.35, W = 0.8, D = 0.95, T = 0.06, OPEN = 0.7, WAIST = 0.62; // une porte : largeur, profondeur, épaisseur ; ouverture en plus ; hauteur au-dessus du sol (m)
const HIP_REACH = 0.3; // la main doit être à moins de ça de la hanche pour prendre une bille (m)
const BALL_SPEED = 20, BALL_LIFE = 1.6, BALL_GRAVITY = 0, BALL_HIT = 0.32, BALL_ASSIST = 0.22, BALL_PUSH = 5;
const TRAIL_EVERY = 0.025, SWIRL_TIME = 0.55, MAX_BALLS = 12, MAX_DOORS = 8, MAX_SPARKS = 260, MAX_SWIRLS = 4;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const now = () => performance.now() / 1000;
const round = v => v.toArray().map(x => Math.round(x * 100) / 100);
const rnd = (a, b) => a + Math.random() * (b - a);
const randomDir = () => V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();

export class Hakari {
  // onCast(type) : 'doors' ou 'ball' vient de partir ; onSlam(endroit) : des portes claquent ; onBurst(endroit) : une boule éclate
  constructor({ scene, physics, players, fight, onCast, onSlam, onBurst }) {
    Object.assign(this, { physics, players, fight, onCast, onSlam, onBurst, equipped: false, doorsReady: 0, ballReady: 0, marble: -1, me: null, balls: [], doors: [], sparks: [], swirls: [] });
    this.effects = new HakariEffects(scene);
  }

  toggle() { this.equipped = !this.equipped; this.marble = -1; return this.equipped; }
  get doorWait() { return Math.max(0, this.doorsReady - now()); }
  get ballWait() { return Math.max(0, this.ballReady - now()); }

  // l'adversaire le plus proche de la direction visée
  target(eyes, dir, range, cone) {
    let best = null;
    this.players.others.forEach((o, id) => {
      if (!o.gorilla || o.target.k) return;
      const to = o.head.clone().sub(eyes), distance = to.length(), angle = to.angleTo(dir);
      if (distance > range || angle > cone) return;
      const score = angle + distance * 0.02;
      if (!best || score < best.score) best = { id, o, score };
    });
    return best;
  }

  ground(at) {
    const hit = this.physics.rayCast(at.clone().add(V(0, 0.3, 0)), V(0, -1, 0), 4);
    return hit ? hit.point.clone() : at.clone().setY(at.y - 1.2);
  }

  // le clap : eyes, dir (le regard)
  castDoors(eyes, dir) {
    if (!this.equipped || this.doorWait || this.fight.stuck) return false;
    const flat = dir.clone().setY(0);
    if (flat.lengthSq() < 1e-4) flat.set(0, 0, -1);
    flat.normalize();
    const aim = this.target(eyes, dir, DOOR_RANGE, DOOR_CONE);
    const center = this.ground(aim ? aim.o.head : eyes.clone().addScaledVector(flat, DOOR_AHEAD));
    const side = V(-flat.z, 0, flat.x), angle = Math.atan2(-side.z, side.x);
    this.doorsReady = now() + DOOR_COOLDOWN;
    const m = { t: 'hk', k: 2, p: round(center), a: Math.round(angle * 1000) / 1000, ...(aim && { to: aim.id }) };
    this.players.net.send(m);
    this.addDoors(V(...m.p), m.a);
    this.onCast?.('doors');
    return true;
  }

  // VR : le grip se ferme près d'une hanche : une bille dans la main. hips : les deux hanches, en monde
  takeMarble(hand, at, hips) {
    if (!this.equipped || this.ballWait || this.fight.stuck || this.marble >= 0) return false;
    if (!hips?.some(p => p.distanceTo(at) < HIP_REACH)) return false;
    this.marble = hand;
    this.onCast?.('marble');
    return true;
  }
  // VR : le grip s'ouvre sans lancer : la bille repart
  dropMarble(hand) {
    if (this.marble !== hand) return false;
    this.marble = -1;
    return true;
  }

  // le coup de poignet : from (la main), dir ; toujours à l'horizontale
  castBall(from, dir) {
    if (!this.equipped || this.ballWait || this.fight.stuck) return false;
    const flat = dir.clone().setY(0);
    if (flat.lengthSq() < 1e-4) return false;
    const aim = this.target(from, flat.normalize(), 40, BALL_ASSIST);
    const heading = aim ? aim.o.head.clone().setY(from.y).sub(from) : flat.clone();
    if (heading.lengthSq() < 1e-4) heading.copy(flat);
    heading.normalize();
    this.marble = -1;
    this.ballReady = now() + BALL_COOLDOWN;
    const velocity = heading.multiplyScalar(BALL_SPEED);
    this.players.net.send({ t: 'hk', k: 0, p: round(from), d: round(velocity) });
    this.addBall(from, velocity, this.players.net.myId);
    this.onCast?.('ball');
    return true;
  }

  addBall(p, velocity, owner) {
    this.balls.push({ p: p.clone(), v: velocity.clone(), owner, age: 0, emit: 0, mine: owner === this.players.net.myId });
    if (this.balls.length > MAX_BALLS) this.balls.shift();
    this.swirls.push({ p: p.clone(), age: 0, turn: Math.random() * 6 }); // le tourbillon au départ
    if (this.swirls.length > MAX_SWIRLS) this.swirls.shift();
  }

  addDoors(center, angle) {
    this.doors.push({ center, angle, age: 0, slammed: false });
    if (this.doors.length > MAX_DOORS / 2) this.doors.shift();
  }

  spark(p, v, life, size) {
    this.sparks.push({ p, v, life, size, age: 0, twinkle: Math.random() * 6 });
    if (this.sparks.length > MAX_SPARKS) this.sparks.shift();
  }

  // une boule éclate : un grand éclat blanc et des étincelles qui partent dans tous les sens
  burst(p) {
    this.spark(p.clone(), V(0, 0, 0), 0.3, 1.3);
    for (let i = 0; i < 12; i++) this.spark(p.clone(), randomDir().multiplyScalar(rnd(1, 3.5)), rnd(0.3, 0.6), rnd(0.15, 0.35));
    this.onBurst?.(p);
  }

  // un message d'un autre joueur
  receive(m) {
    if (m.k === 0) this.addBall(V(...m.p), V(...m.d), m.from);
    else if (m.k === 1) { // sa boule a touché quelqu'un : elle éclate là
      const p = V(...m.p), i = this.balls.findIndex(b => b.owner === m.from && b.p.distanceTo(p) < 4);
      if (i >= 0) this.balls.splice(i, 1);
      this.burst(p);
    } else if (m.k === 2) this.addDoors(V(...m.p), m.a);
  }

  reset() { this.marble = -1; this.balls = []; this.doors = []; this.sparks = []; this.swirls = []; this.doorsReady = this.ballReady = 0; }

  // me = { hands } : pour dessiner la bille dans ma main
  update(dt, me) {
    this.me = me;
    if (this.fight.stuck) this.marble = -1;
    this.balls = this.balls.filter(b => {
      b.age += dt;
      if (b.age > BALL_LIFE) { this.burst(b.p); return false; }
      const from = b.p.clone();
      b.v.y -= BALL_GRAVITY * dt;
      const step = b.v.clone().multiplyScalar(dt), length = step.length();
      const wall = this.physics.rayCast(from, step.clone().normalize(), length);
      if (wall) { this.burst(wall.point); return false; }
      b.p.add(step);
      // la traînée : des petites étoiles qui restent en l'air derrière la boule
      for (b.emit -= dt; b.emit < 0; b.emit += TRAIL_EVERY) {
        const k = Math.random();
        this.spark(from.clone().lerp(b.p, k).add(randomDir().multiplyScalar(rnd(0, 0.06))), randomDir().multiplyScalar(0.15), rnd(0.25, 0.6), rnd(0.08, 0.4));
      }
      if (b.mine && this.hit(b, from)) return false;
      return true;
    });
    this.doors.forEach(d => {
      d.age += dt;
      if (!d.slammed && d.age >= CLOSE_AT) { d.slammed = true; this.onSlam?.(d.center); }
    });
    this.doors = this.doors.filter(d => d.age < DOOR_LIFE);
    this.sparks = this.sparks.filter(s => { s.age += dt; s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(Math.exp(-4 * dt)); return s.age < s.life; });
    this.swirls = this.swirls.filter(s => (s.age += dt) < SWIRL_TIME);
    const marble = this.marble >= 0 && me ? [{ p: me.hands[this.marble].position, age: 0, small: true }] : [];
    this.effects.draw(this.balls.concat(marble), this.doors, this.sparks, this.swirls);
  }

  // ma boule touche-t-elle quelqu'un ? (tout le trajet de cette image, contre la ligne tête-bassin)
  hit(ball, from) {
    const p = V(0, 0, 0), near = V(0, 0, 0);
    for (const [id, o] of this.players.others) {
      if (!o.gorilla || o.target.k) continue;
      const body = new THREE.Line3(o.head, o.head.clone().add(V(0, -0.6, 0)));
      for (let s = 0; s <= 4; s++) {
        p.lerpVectors(from, ball.p, s / 4);
        body.closestPointToPoint(p, true, near);
        if (p.distanceTo(near) > BALL_HIT) continue;
        const push = ball.v.clone().setY(0).setLength(BALL_PUSH).add(V(0, 1, 0));
        this.players.net.send({ t: 'hk', k: 1, to: id, d: round(push), p: round(p) });
        this.fight.seen.set(id, now());
        this.burst(p);
        return true;
      }
    }
    return false;
  }
}

// --- Ce qu'on voit ---

// une porte de train couchée : un cadre clair bordé de bleu foncé, une vitre au milieu.
// Repère : x la largeur (le côté qui se ferme est en -x), y la profondeur (centrée), z l'épaisseur (vers le haut)
function doorGeometry() {
  const positions = [], colors = [], color = new THREE.Color();
  const box = (w, h, d, x, y, z, hex) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
    color.setHex(hex);
    positions.push(...g.attributes.position.array);
    for (let i = 0; i < g.attributes.position.count; i++) colors.push(color.r, color.g, color.b);
  };
  const band = 0.2, bar = 0.17, rim = 0.05, panel = 0xc8ccd2, navy = 0x22384c;
  box(W, band, T, 0, -D / 2 + band / 2, 0, panel);                         // le cadre autour de la vitre
  box(W, band, T, 0, D / 2 - band / 2, 0, panel);
  for (const x of [-1, 1]) box(bar, D - 2 * band, T, x * (W / 2 - bar / 2), 0, 0, panel);
  for (const y of [-1, 1]) box(W + rim, rim, T + 0.02, 0, y * (D / 2 + rim / 2), 0, navy); // le bord bleu foncé
  box(rim, D + rim * 2, T + 0.02, W / 2 + rim / 2, 0, 0, navy);
  box(0.05, D, T + 0.03, -W / 2 + 0.025, 0, 0, 0x15181c);                  // le joint en caoutchouc, côté qui se ferme
  box(W - 2 * bar + 0.04, 0.03, T + 0.012, 0, -D / 2 + band + 0.015, 0, 0xffffff); // un liseré blanc
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

// une étoile : une lueur ronde et quatre longs rayons fins, comme un reflet de lumière
function starTexture() {
  const size = 256, c = Object.assign(document.createElement('canvas'), { width: size, height: size }), g = c.getContext('2d'), m = size / 2;
  const glow = g.createRadialGradient(m, m, 0, m, m, m * 0.42);
  glow.addColorStop(0, 'rgba(255,255,255,1)'); glow.addColorStop(0.25, 'rgba(255,255,255,0.75)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow; g.fillRect(0, 0, size, size);
  const ray = (angle, length, width) => {
    g.save(); g.translate(m, m); g.rotate(angle);
    const fade = g.createLinearGradient(-length, 0, length, 0);
    fade.addColorStop(0, 'rgba(255,255,255,0)'); fade.addColorStop(0.5, 'rgba(255,255,255,1)'); fade.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = fade; g.beginPath(); g.moveTo(-length, 0); g.lineTo(0, -width); g.lineTo(length, 0); g.lineTo(0, width); g.fill();
    g.restore();
  };
  ray(0, m, 5); ray(Math.PI / 2, m, 5); ray(Math.PI / 4, m * 0.35, 2.5); ray(-Math.PI / 4, m * 0.35, 2.5);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// le tourbillon : des traits gris en spirale autour d'un trou
function swirlTexture() {
  const size = 256, c = Object.assign(document.createElement('canvas'), { width: size, height: size }), g = c.getContext('2d'), m = size / 2;
  g.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const r = m * (0.55 + 0.4 * Math.random()), start = Math.random() * Math.PI * 2, length = 0.6 + Math.random() * 1.6;
    g.strokeStyle = `rgba(${200 + Math.random() * 55 | 0},${200 + Math.random() * 55 | 0},${205 + Math.random() * 50 | 0},${0.15 + Math.random() * 0.4})`;
    g.lineWidth = 2 + Math.random() * 7;
    g.beginPath(); g.arc(m, m, r, start, start + length); g.stroke();
  }
  return new THREE.CanvasTexture(c);
}

class HakariEffects {
  constructor(scene) {
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.45 });
    this.frames = new THREE.InstancedMesh(doorGeometry(), metal, MAX_DOORS);
    this.glass = new THREE.InstancedMesh(new THREE.BoxGeometry(W - 0.34, D - 0.4, T * 0.4),
      new THREE.MeshStandardMaterial({ color: 0x223040, transparent: true, opacity: 0.55, roughness: 0.1, metalness: 0.3, depthWrite: false }), MAX_DOORS);
    this.glass.renderOrder = 2;
    this.frames.castShadow = true;

    // toutes les étoiles (boules, traînées, éclats) en un seul objet : des carrés toujours tournés vers la caméra
    const quad = new THREE.PlaneGeometry(1, 1), stars = new THREE.InstancedBufferGeometry();
    stars.index = quad.index;
    stars.setAttribute('position', quad.attributes.position);
    stars.setAttribute('uv', quad.attributes.uv);
    stars.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array((MAX_SPARKS + MAX_BALLS * 2) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    stars.setAttribute('look', new THREE.InstancedBufferAttribute(new Float32Array((MAX_SPARKS + MAX_BALLS * 2) * 2), 2).setUsage(THREE.DynamicDrawUsage)); // taille, éclat
    stars.instanceCount = 0;
    this.stars = new THREE.Mesh(stars, new THREE.ShaderMaterial({
      uniforms: { map: { value: starTexture() } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 at; attribute vec2 look; varying vec2 vUv; varying float vA;
        void main(){ vUv = uv; vA = look.y; vec4 view = viewMatrix * vec4(at, 1.0); view.xy += position.xy * look.x; gl_Position = projectionMatrix * view; }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying float vA;
        void main(){ float a = texture2D(map, vUv).a * vA; gl_FragColor = vec4(vec3(1.0, 0.98, 0.94) * a, a); }`,
    }));
    this.stars.renderOrder = 5;

    const swirl = swirlTexture();
    this.swirls = Array.from({ length: MAX_SWIRLS }, () => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: swirl, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      mesh.renderOrder = 4;
      scene.add(mesh);
      return mesh;
    });
    for (const mesh of [this.frames, this.glass, this.stars, ...this.swirls]) { mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh); }
    this.frames.count = this.glass.count = 0;
  }

  draw(balls, doors, sparks, swirls) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), flat = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2), s = V(1, 1, 1), p = V(0, 0, 0), up = V(0, 1, 0);
    let n = 0;
    for (const d of doors) {
      const t = d.age, side = V(Math.cos(d.angle), 0, -Math.sin(d.angle));
      const grow = Math.min(1, t / 0.12), sink = Math.max(0, (t - 1.05) / (DOOR_LIFE - 1.05));
      const shut = THREE.MathUtils.clamp((t - 0.27) / (CLOSE_AT - 0.27), 0, 1) ** 2; // de plus en plus vite : ça claque
      const bounce = t > CLOSE_AT ? 0.035 * Math.exp(-(t - CLOSE_AT) * 14) * Math.sin((t - CLOSE_AT) * 60) : 0;
      const offset = W / 2 + OPEN * (1 - shut) + Math.abs(bounce);
      for (const k of [1, -1]) {
        if (n >= MAX_DOORS) break;
        q.setFromAxisAngle(up, d.angle + (k < 0 ? Math.PI : 0)).multiply(flat); // couchée à plat
        p.copy(d.center).addScaledVector(side, offset * k).y += WAIST - 0.5 * sink;
        m.compose(p, q, s.setScalar(Math.max(0.01, grow * (1 - sink))));
        this.frames.setMatrixAt(n, m);
        this.glass.setMatrixAt(n++, m);
      }
    }
    this.frames.count = this.glass.count = n;
    this.frames.visible = this.glass.visible = n > 0;
    if (n) this.frames.instanceMatrix.needsUpdate = this.glass.instanceMatrix.needsUpdate = true;

    const { at, look } = this.stars.geometry.attributes, time = now();
    n = 0;
    const put = (x, size, glow) => { at.setXYZ(n, x.x, x.y, x.z); look.setXY(n++, size, glow); };
    for (const b of balls) { const k = b.small ? 0.3 : 1; put(b.p, (0.95 + 0.15 * Math.sin(time * 40 + b.age * 7)) * k, 1); put(b.p, 0.38 * k, 1); }
    for (const k of sparks) {
      if (n >= at.count) break;
      const left = 1 - k.age / k.life;
      put(k.p, k.size * (0.4 + 0.6 * left), left * (0.7 + 0.3 * Math.sin(time * 30 + k.twinkle)));
    }
    this.stars.geometry.instanceCount = n;
    this.stars.visible = n > 0;
    if (n) { at.needsUpdate = look.needsUpdate = true; }

    this.swirls.forEach((mesh, i) => {
      const w = swirls[i];
      mesh.visible = !!w;
      if (!w) return;
      const k = w.age / SWIRL_TIME;
      mesh.position.copy(w.p);
      mesh.rotation.y = w.turn + k * 5; // il tourne en s'ouvrant
      mesh.scale.setScalar(0.5 + 0.7 * Math.sqrt(k));
      mesh.material.opacity = Math.min(1, 3 * (1 - k));
    });
  }
}
