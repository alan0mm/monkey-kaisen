// La ville « Monkey Kaizen 2 » (faite dans Blender) : décor, ciel, lumière et collisions.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';
import { ROOF, CAR, TREES } from './ville-blocs.js?v=1';
import { City, cutBox, SOLID, WALL } from './ville.js?v=1';
import { Cars } from './voitures.js?v=3';
import { Trees } from './telekinesie.js?v=4';

export const SPAWN = new THREE.Vector3(0, 0.99, 14); // la tête, sur la place, face au ring
const SIZE = 161, HEIGHT = 20; // la ville va de -161 à 161 m
const SKY_TOP = 0x6f9fd8, HORIZON = 0xe6dccf, SUN = new THREE.Vector3(-0.53, 0.57, 0.63).normalize();
const CELL = 8; // les blocs sont rangés par carrés de 8 m

// Plus de 17000 blocs : on ne teste que ceux qui sont près du joueur.
class CityPhysics extends PhysicsWorld {
  still = [];
  movers = []; // les voitures et les arbres
  center = new THREE.Vector3(Infinity, 0, 0);
  version = 0; // change quand un mur est cassé
  cells = new Map();
  wide = [];  // les blocs immenses (la route)
  broken = []; // les murs intacts qu'on a remplacés par des morceaux
  pieces = new Set();
  stamp = 0;

  // un bloc droit, de min à max. info : { wall, color }
  addBox(min, max, info) {
    const half = new THREE.Vector3((max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2);
    const c = { type: 'box', half, pos: new THREE.Vector3(...min).add(half), ax: X, ay: Y, az: Z, bound: half.length(), min, max, ...info };
    c.box = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
    return this.store(c);
  }

  // un bloc incassable de n'importe quelle forme
  addSolid(shape) {
    const c = this.add(shape), e = k => Math.abs(c.ax[k]) * c.half.x + Math.abs(c.ay[k]) * c.half.y + Math.abs(c.az[k]) * c.half.z;
    const size = new THREE.Vector3(e('x'), e('y'), e('z'));
    c.box = new THREE.Box3(c.pos.clone().sub(size), c.pos.clone().add(size));
    this.store(c);
    this.center.x = Infinity; // la liste proche est à refaire
    return c;
  }

  *keys({ min, max }) {
    for (let x = Math.floor(min.x / CELL); x <= Math.floor(max.x / CELL); x++) for (let z = Math.floor(min.z / CELL); z <= Math.floor(max.z / CELL); z++) yield x * 1000 + z;
  }
  store(c) {
    c.stamp = 0;
    if (c.box.max.x - c.box.min.x > 100) { this.wide.push(c); return c; }
    for (const key of this.keys(c.box)) { if (!this.cells.has(key)) this.cells.set(key, []); this.cells.get(key).push(c); }
    return c;
  }
  drop(c) {
    for (const key of this.keys(c.box)) { const list = this.cells.get(key); list.splice(list.indexOf(c), 1); }
  }

  // destruction : enlève ces boîtes des murs, en les recoupant en blocs plus petits
  carve(cuts) {
    for (const cut of cuts) {
      const middle = new THREE.Vector3(), reach = new THREE.Vector3(...cut.max).sub(middle.set(...cut.min)).length() / 2;
      middle.add(new THREE.Vector3(...cut.max)).multiplyScalar(0.5);
      for (const c of this.near(middle, reach + 0.1)) {
        if (!c.wall) continue;
        const rest = [];
        if (!cutBox(c.min, c.max, cut, (min, max) => rest.push([min, max]))) continue;
        this.drop(c);
        if (!this.pieces.delete(c)) this.broken.push(c);
        for (const [min, max] of rest) this.pieces.add(this.addBox(min, max, { wall: true, color: c.color }));
      }
    }
    this.changed();
  }

  // la ville comme neuve
  restore() {
    this.pieces.forEach(c => this.drop(c));
    this.pieces.clear();
    this.broken.splice(0).forEach(c => this.store(c));
    this.changed();
  }
  changed() { this.version++; this.center.x = Infinity; }

  near(point, range) {
    const found = this.wide.filter(c => c.box.distanceToPoint(point) < range), stamp = ++this.stamp;
    const x1 = Math.floor((point.x + range) / CELL), z1 = Math.floor((point.z + range) / CELL);
    for (let x = Math.floor((point.x - range) / CELL); x <= x1; x++) for (let z = Math.floor((point.z - range) / CELL); z <= z1; z++) {
      for (const c of this.cells.get(x * 1000 + z) ?? []) {
        if (c.stamp === stamp) continue;
        c.stamp = stamp;
        if (c.box.distanceToPoint(point) < range) found.push(c);
      }
    }
    return found;
  }
  moversNear(point, range) { return this.movers.filter(c => c.box.distanceToPoint(point) < range); }

  // à appeler avant chaque pas de simulation
  focus(head) {
    if (head.distanceToSquared(this.center) >= 4) {
      this.center.copy(head);
      this.still = this.near(head, 8);
    }
    this.colliders = this.still.concat(this.moversNear(head, 6));
  }
}
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

function buildPhysics(city) {
  const physics = new CityPhysics();
  for (let i = 0; i < city.flags.length; i++) {
    if (city.flags[i] & SOLID) physics.addBox(city.min[i], city.max[i], { wall: !!(city.flags[i] & WALL), color: city.color[i] });
  }
  // le toit en pente : deux grandes plaques
  const { lo, hi, top } = ROOF, middle = top[0][0];
  for (const side of [-1, 1]) {
    const run = (hi[0] - lo[0]) / 2, rise = hi[1] - lo[1], tilt = Math.atan2(rise, run), thick = 0.4;
    const quat = new THREE.Quaternion().setFromAxisAngle(Z, -side * tilt);
    const pos = new THREE.Vector3(middle + side * run / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2).add(new THREE.Vector3(0, -thick, 0).applyQuaternion(quat));
    physics.addSolid({ type: 'box', pos, half: new THREE.Vector3(Math.hypot(run, rise) / 2, thick, (hi[2] - lo[2]) / 2), quat });
  }
  return physics;
}

// Un dégradé (bleu en haut, clair à l'horizon) avec un soleil doux
function buildSky(scene) {
  scene.background = new THREE.Color(HORIZON);
  scene.fog = new THREE.Fog(HORIZON, 100, 420);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), new THREE.ShaderMaterial({
    uniforms: { top: { value: new THREE.Color(SKY_TOP) }, horizon: { value: new THREE.Color(HORIZON) }, sunDir: { value: SUN } },
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); vec3 c = mix(horizon, top, pow(max(d.y, 0.0), 0.6));
        float s = max(dot(d, sunDir), 0.0); c += vec3(1.0, 0.95, 0.8) * (pow(s, 400.0) * 1.2 + pow(s, 12.0) * 0.12);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);
  return sky;
}

// Une seule ombre pour toute la ville, calculée une fois.
function buildLight(scene) {
  scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x8d8a86, 1.7));
  const sun = new THREE.DirectionalLight(0xffeed2, 2.3), cam = sun.shadow.camera;
  sun.position.copy(SUN).multiplyScalar(300);
  sun.castShadow = true;
  const view = new THREE.Matrix4().lookAt(sun.position, sun.target.position, cam.up).setPosition(sun.position).invert();
  const box = new THREE.Box3(new THREE.Vector3(-SIZE, 0, -SIZE), new THREE.Vector3(SIZE, HEIGHT, SIZE)).applyMatrix4(view);
  Object.assign(cam, { left: box.min.x, right: box.max.x, bottom: box.min.y, top: box.max.y, near: -box.max.z - 2, far: -box.min.z + 2 });
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.08;
  scene.add(sun);
}

export function buildWorld(scene) {
  const city = new City(scene), cars = new Cars(CAR, scene), trees = new Trees(TREES, scene);
  const physics = buildPhysics(city), sky = buildSky(scene);
  physics.movers = cars.solids.concat(trees.solids);
  buildLight(scene);
  return { physics, sky, cars, trees, city };
}
