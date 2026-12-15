// Une baseplate et une petite structure de test.
import * as THREE from 'three';
import { PhysicsWorld } from './locomotion.js';

export const SPAWN = new THREE.Vector3(0, 0.9, 8);
const SIZE = 60;

// Quadrillage : une case = 1 mètre
function gridMaterial(color, line, width, height) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }), c = canvas.getContext('2d');
  c.fillStyle = color; c.fillRect(0, 0, 128, 128);
  c.strokeStyle = line; c.lineWidth = 4; c.strokeRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(width, height);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshLambertMaterial({ map });
}

export function buildWorld(scene) {
  const physics = new PhysicsWorld();

  function box(x, y, z, w, h, d, color, tilt = 0) {
    const pos = new THREE.Vector3(x, y, z), quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, 0, 0));
    const side = (a, b) => gridMaterial(color, '#00000055', a, b);
    const x2 = side(d, h), y2 = side(w, d), z2 = side(w, h);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [x2, x2, y2, y2, z2, z2]);
    mesh.position.copy(pos); mesh.quaternion.copy(quat);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    physics.add({ type: 'box', pos, quat, half: new THREE.Vector3(w / 2, h / 2, d / 2) });
  }

  box(0, -0.5, 0, SIZE, 1, SIZE, '#7d8590'); // baseplate

  // Structure de test : marches, plateforme, rampe, couloir de murs, pilier
  box(-3, 0.5, 1, 2, 1, 2, '#e8913a');
  box(-3, 1, -1, 2, 2, 2, '#e8913a');
  box(0, 1.5, -4, 8, 3, 4, '#4f8fd8');
  box(2.5, 1.31, 0.53, 2, 0.3, 6, '#58b368', 0.5);
  box(-1.5, 5, -5.5, 3, 4, 1, '#d8574f');
  box(7, 2.5, -4, 1, 5, 5, '#d8574f');
  box(10, 2.5, -4, 1, 5, 5, '#d8574f');

  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 5, 24), gridMaterial('#d9c24a', '#00000055', 3, 5));
  pillar.position.set(-7, 2.5, -3);
  pillar.castShadow = pillar.receiveShadow = true;
  scene.add(pillar);
  physics.add({ type: 'cyl', pos: pillar.position.clone(), radius: 0.4, halfHeight: 2.5 });

  scene.background = new THREE.Color(0x8fc4f2);
  scene.fog = new THREE.Fog(0x8fc4f2, 35, 90);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(12, 22, 14);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  return physics;
}