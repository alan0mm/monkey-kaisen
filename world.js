// La ville (ville.glb, faite dans Blender) : décor, ciel, lumière et collisions.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PhysicsWorld } from './locomotion.js';
import { SOLIDS } from './ville-collisions.js';
import { Cars, splitCars } from './voitures.js?v=2';
import { Trees, splitTrees } from './telekinesie.js?v=2';

export const SPAWN = new THREE.Vector3(0, 0.95, 14); // la tête, sur la place, face au ring
const SIZE = 154, HEIGHT = 51; // la ville va de -154 à 154 m
const SKY_TOP = 0x3f86d6, HORIZON = 0xbfe0ff, SUN = new THREE.Vector3(0.35, 0.85, 0.4).normalize();

// Une matière par groupe d'objets de ville.glb ; les couleurs sont dans les sommets.
const MATERIALS = {
  mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
  brillant: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.3 }),
  lumiere: new THREE.MeshBasicMaterial({ vertexColors: true }),
  verre: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
  // les lignes blanches sont presque collées à la route : décalées pour ne pas scintiller de loin
  marquage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
};

// Plus de 1300 blocs : on ne teste que ceux qui sont près du joueur.
class CityPhysics extends PhysicsWorld {
  all = [];
  still = [];
  movers = []; // les voitures
  center = new THREE.Vector3(Infinity, 0, 0);
  version = 0; // change quand un mur est cassé

  build() {
    this.all = this.colliders;
    this.all.forEach(c => this.measure(c));
    this.intact = this.all.slice();
  }

  measure(c) {
    const h = c.half ?? new THREE.Vector3(c.radius, c.halfHeight ?? c.radius, c.radius);
    const e = k => Math.abs(c.ax[k]) * h.x + Math.abs(c.ay[k]) * h.y + Math.abs(c.az[k]) * h.z;
    const size = new THREE.Vector3(e('x'), e('y'), e('z'));
    c.box = new THREE.Box3(c.pos.clone().sub(size), c.pos.clone().add(size));
  }

  // un bloc en plus, une fois la ville construite
  addSolid(shape) {
    this.colliders = this.all;
    const c = this.add(shape);
    c.fixed = true; // incassable
    this.measure(c);
    this.center.x = Infinity; // la liste proche est à refaire
  }

  // destruction : enlève ces boîtes (Box3) des blocs cassables, en les recoupant en blocs plus petits
  carve(cuts, breakable) {
    for (const cut of cuts) {
      const pieces = [];
      this.all = this.all.filter(c => {
        if (!c.box.intersectsBox(cut) || !breakable(c)) return true;
        const { min, max } = c.box.clone();
        const keep = (a, b) => {
          const half = b.clone().sub(a).multiplyScalar(0.5);
          if (Math.min(half.x, half.y, half.z) > 0.005) pieces.push({ type: 'box', pos: a.clone().add(half), half, piece: true });
        };
        for (const k of ['y', 'x', 'z']) { // ce qui dépasse de chaque côté, puis on réduit
          if (cut.min[k] > min[k]) { keep(min, max.clone().setComponent('xyz'.indexOf(k), cut.min[k])); min[k] = cut.min[k]; }
          if (cut.max[k] < max[k]) { keep(min.clone().setComponent('xyz'.indexOf(k), cut.max[k]), max); max[k] = cut.max[k]; }
        }
        return false;
      });
      this.colliders = this.all;
      pieces.forEach(p => this.measure(this.add(p)));
    }
    this.changed();
  }

  // la ville comme neuve
  restore() {
    this.all = this.intact.concat(this.all.filter(c => c.fixed));
    this.changed();
  }
  changed() { this.version++; this.center.x = Infinity; }

  near(point, range) { return this.all.filter(c => c.box.distanceToPoint(point) < range); }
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

function buildPhysics(solids) {
  const physics = new CityPhysics();
  for (const [type, x, y, z, ...v] of solids) {
    const pos = new THREE.Vector3(x, y, z), quat = q => q.length ? new THREE.Quaternion(...q).normalize() : undefined;
    if (type === 'b') physics.add({ type: 'box', pos, half: new THREE.Vector3(...v.slice(0, 3)), quat: quat(v.slice(3)) });
    else if (type === 'c') physics.add({ type: 'cyl', pos, radius: v[0], halfHeight: v[1], quat: quat(v.slice(2)) });
    else physics.add({ type: 'sphere', pos, radius: v[0] });
  }
  physics.build();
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
  scene.add(new THREE.HemisphereLight(0xffffff, 0x667078, 1.5));
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2), cam = sun.shadow.camera;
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
  const { solids, parked } = splitCars(SOLIDS), cars = new Cars(parked);
  const { solids: fixed, trees: planted } = splitTrees(solids), trees = new Trees(planted); // les arbres aussi bougent
  const physics = buildPhysics(fixed), sky = buildSky(scene);
  physics.movers = cars.solids.concat(trees.solids);
  buildLight(scene);
  const ready = new GLTFLoader().loadAsync('ville.glb').then(({ scene: city }) => {
    cars.detach(['mat', 'brillant'].map(name => city.getObjectByName(name)), scene, MATERIALS.brillant);
    trees.detach(['mat', 'brillant'].map(name => city.getObjectByName(name)), scene, MATERIALS.mat);
    city.traverse(o => {
      if (!o.isMesh) return;
      o.material = MATERIALS[o.name] ?? MATERIALS.mat;
      o.castShadow = o.name === 'mat' || o.name === 'brillant';
      o.receiveShadow = o.name !== 'lumiere';
    });
    scene.add(city);
    return city;
  });
  return { physics, sky, cars, trees, ready };
}
