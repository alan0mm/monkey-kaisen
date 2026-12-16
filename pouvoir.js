// Le pouvoir du personnage « Yuji » : poings d'énergie bleue en permanence, et l'éclair noir.
// Éclair noir : appuyer sur A au moment où le poing touche. Ensuite 10 s d'attente,
// sauf si on tape dans le dos : un coup dans le dos enlève l'attente.
import * as THREE from 'three';

export const FLASH_COOLDOWN = 10;  // attente entre deux éclairs noirs (s)
const TIMING = 0.3;                // écart permis entre A et le coup, avant ou après (s)
export const FLASH_HITS = 2;       // l'éclair noir compte pour autant de coups
const FLASH_PUSH = 9;              // sa force (m/s)
const BACK = -0.35;                // à partir d'où on est « dans le dos » (-1 : pile derrière, 0 : sur le côté)
const FLASH_TIME = 0.7, REDRAW = 0.045, MAX_FISTS = 16;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rnd = (a, b) => a + Math.random() * (b - a);
const now = () => performance.now() / 1000;

// attacker est-il derrière ce joueur ? (bodyQuat : la rotation de son corps, regard vers -Z)
export function isBehind(attacker, body, bodyQuat) {
  const facing = V(0, 0, -1).applyQuaternion(bodyQuat).setY(0), to = attacker.clone().sub(body).setY(0);
  return facing.normalize().dot(to.normalize()) < BACK;
}

export class Power {
  // onFlash({ id, point, push, hand }) : l'éclair noir part ; onReset() : l'attente vient d'être enlevée
  constructor({ onFlash, onReset }) {
    Object.assign(this, { onFlash, onReset, equipped: false, readyAt: 0, pressedAt: -9, last: null });
  }
  toggle() { this.equipped = !this.equipped; this.last = null; this.pressedAt = -9; return this.equipped; }
  get wait() { return Math.max(0, this.readyAt - now()); }

  // le bouton A
  press() {
    if (!this.equipped) return;
    this.pressedAt = now();
    if (this.last && now() - this.last.time < TIMING) this.flash(this.last);
  }

  // mon poing vient de toucher quelqu'un : true si c'est un éclair noir. touch = { id, point, velocity, hand, behind }
  touch(touch) {
    if (!this.equipped) return false;
    if (touch.behind && this.wait) { this.readyAt = 0; this.onReset?.(); }
    this.last = { ...touch, time: now() };
    return now() - this.pressedAt < TIMING && this.flash(this.last);
  }

  flash(touch) {
    if (this.wait) return false;
    this.readyAt = touch.behind ? 0 : now() + FLASH_COOLDOWN;
    this.last = null;
    this.pressedAt = -9; // il faut rappuyer pour le suivant
    const push = touch.velocity.clone().setY(Math.max(0, touch.velocity.y) * 0.5).setLength(FLASH_PUSH);
    this.onFlash({ ...touch, push });
    return true;
  }
}

// --- Ce qu'on voit ---
const NOISE = `float wave(vec3 p, float t){ return sin(p.x*5.0+t*7.0)*sin(p.y*6.0-t*9.0)*0.5 + sin(p.z*7.0+p.y*4.0-t*11.0)*0.3 + sin((p.x-p.z)*11.0+t*13.0)*0.2; }`;

export class PowerEffects {
  constructor(scene) {
    this.time = { value: 0 };
    // toutes les flammes bleues en un seul objet
    this.fists = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 5), new THREE.ShaderMaterial({
      uniforms: { time: this.time }, transparent: true, depthWrite: false,
      vertexShader: `uniform float time; varying vec3 vP; varying float vRim; ${NOISE}
        void main(){
          vec4 base = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float t = time + base.w * float(gl_InstanceID) * 1.7, w = wave(position, t), up = max(position.y, 0.0);
          vec3 p = position * (1.0 + 0.2 * w);
          p.xz *= 1.0 - 0.5 * up; // une flamme qui monte en pointe
          p.y += up * up * (0.9 + 0.7 * w);
          vec4 view = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
          vRim = abs(dot(normalize(normalMatrix * normal), normalize(-view.xyz)));
          vP = position;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `uniform float time; varying vec3 vP; varying float vRim; ${NOISE}
        void main(){
          float w = wave(vP * 1.6, time * 1.3), vein = smoothstep(0.13, 0.0, abs(w)), hot = vein * (0.45 + 0.55 * vRim);
          vec3 c = mix(vec3(0.01, 0.16, 1.0), vec3(0.03, 0.42, 1.0), smoothstep(-0.5, 0.5, w));
          c = mix(c, vec3(0.55, 0.92, 1.0), hot);
          float a = (0.42 + 0.45 * hot) * smoothstep(0.0, 0.55, vRim) * (1.0 - 0.75 * smoothstep(0.35, 1.0, vP.y));
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
    }), MAX_FISTS);
    this.fists.frustumCulled = false;
    this.fists.renderOrder = 3;
    this.fists.count = 0;
    scene.add(this.fists);

    // les éclairs : des rubans rouges, puis les mêmes en noir et plus fins par-dessus
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'color']) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(60000), 3).setUsage(THREE.DynamicDrawUsage));
    this.bolts = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, depthWrite: false, fog: false }));
    this.bolts.frustumCulled = false;
    this.bolts.renderOrder = 6;
    this.bolts.visible = false;
    scene.add(this.bolts);
    this.flashes = [];
    this.redraw = 0;
  }

  // un éclair noir éclate ici, dans cette direction
  flash(point, push) {
    this.flashes.push({ point: point.clone(), dir: push.clone().normalize(), age: 0 });
    if (this.flashes.length > 4) this.flashes.shift();
    this.redraw = 0;
  }

  // gorillas : les singes qui ont le pouvoir, déjà placés
  update(dt, gorillas, eyes) {
    this.time.value = (this.time.value + dt) % 1000;
    const m = new THREE.Matrix4(), from = V(0, 0, 0), to = V(0, 0, 0);
    let n = 0;
    for (const { bones, firstPerson } of gorillas) for (const [hand, finger] of [['Main_G', 'DoigtMid2L'], ['Main_D', 'DoigtMid2R']]) {
      if (n >= MAX_FISTS) break;
      bones[hand].getWorldPosition(from);
      (bones[finger] ?? bones[hand]).getWorldPosition(to);
      this.fists.setMatrixAt(n++, m.makeScale(0.12, firstPerson ? 0.07 : 0.12, 0.12).setPosition(from.lerp(to, 0.6)));
    }
    this.fists.count = n;
    this.fists.visible = n > 0;
    if (n) this.fists.instanceMatrix.needsUpdate = true;

    this.flashes = this.flashes.filter(f => (f.age += dt) < FLASH_TIME);
    this.bolts.visible = this.flashes.length > 0;
    this.redraw -= dt;
    if (!this.bolts.visible || this.redraw > 0) return;
    this.redraw = REDRAW;
    const red = [], black = [];
    this.flashes.forEach(f => this.burst(f, eyes, red, black));
    const { position, color } = this.bolts.geometry.attributes, limit = position.count;
    const all = red.concat(black).slice(0, limit * 3), split = red.length;
    for (let i = 0; i < all.length; i += 3) {
      position.array[i] = all[i]; position.array[i + 1] = all[i + 1]; position.array[i + 2] = all[i + 2];
      color.array[i] = i < split ? 1 : 0.004; color.array[i + 1] = i < split ? 0.01 : 0; color.array[i + 2] = i < split ? 0.03 : 0.004;
    }
    this.bolts.geometry.setDrawRange(0, all.length / 3);
    position.needsUpdate = color.needsUpdate = true;
  }

  // dessine un éclat : une étoile au centre et des éclairs en zigzag, redessinés au hasard plusieurs fois par seconde
  burst({ point, dir, age }, eyes, red, black) {
    const k = age / FLASH_TIME, power = Math.sqrt(1 - k), reach = 0.5 + 0.9 * Math.min(1, age / 0.12);
    const toEye = eyes.clone().sub(point).normalize(), center = point.clone().addScaledVector(toEye, 0.18); // devant le corps touché
    const random = () => V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1));
    const ribbon = (points, width) => {
      for (const [out, extra] of [[red, 0.016 + width * 0.35], [black, 0]]) {
        let a = null, b = null;
        points.forEach((p, i) => {
          const along = (points[i + 1] ?? p).clone().sub(points[i - 1] ?? p);
          const side = along.cross(eyes.clone().sub(p)).normalize().multiplyScalar((width + extra) * (1 - 0.85 * i / (points.length - 1)) * power);
          const c = p.clone().add(side), d = p.clone().sub(side);
          if (a) for (const q of [a, b, c, b, d, c]) out.push(q.x, q.y, q.z);
          a = c; b = d;
        });
      }
    };
    const bolt = (start, heading, length, width, branches) => {
      const points = [start.clone()], steps = 7;
      for (let i = 1; i <= steps; i++) points.push(points[i - 1].clone().addScaledVector(heading, length / steps).add(random().multiplyScalar(length * 0.085)));
      ribbon(points, width);
      for (let i = 0; i < branches; i++) bolt(points[2 + Math.floor(Math.random() * 4)], heading.clone().add(random().multiplyScalar(0.9)).normalize(), length * 0.45, width * 0.55, 0);
    };
    for (let i = 0; i < 13; i++) bolt(center, random().addScaledVector(dir, 0.5).normalize(), reach * rnd(0.6, 1.15), rnd(0.014, 0.03), i % 2 ? 1 : 2);
    // l'étoile
    const u = V(0, 1, 0).cross(toEye).normalize(), w = toEye.clone().cross(u), size = 0.34 * (1 - k) ** 0.7;
    const rays = Array.from({ length: 22 }, (_, i) => (i % 2 ? 0.32 : rnd(0.7, 1.2)));
    for (const [out, grow] of [[red, 0.05 * power], [black, 0]]) {
      const tip = i => { const a = i / 22 * Math.PI * 2, r = rays[i % 22] * size + grow; return center.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(w, Math.sin(a) * r); };
      for (let i = 0; i < 22; i++) for (const q of [center, tip(i), tip(i + 1)]) out.push(q.x, q.y, q.z);
    }
  }
}
