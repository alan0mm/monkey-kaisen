// Le singe (gorille.glb, le même que dans Baseplate VR) : il suit la tête et les deux mains.
// Os utilisés : Torse, Tete, et pour chaque bras BrasHaut / AvantBras / Main (_G = gauche, _D = droite).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { makeCostume } from './costume.js?v=4';

const SCALE = 0.5;          // le modèle fait environ 2 m de haut : on le réduit de moitié
const BODY_LEAN = 0.5;      // part de l'inclinaison de la tête reprise par le corps (0 = toujours droit, 1 = collé à la tête)
const EYES_UP = 1.94;       // hauteur des yeux au-dessus de l'origine du modèle (unités du modèle)
const EYES_FORWARD = 0.24;  // distance des yeux devant l'axe du corps (unités du modèle)
const ELBOW_FOLLOW = 0.8;   // combien le coude suit la rotation de la main
const FINGER_SPREAD = 0.45; // écart des doigts pliés (0 = les bouts se touchent, 1 = doigts très écartés)
const FOREARM_TWIST = 0.5;  // part de la rotation du poignet reprise par l'avant-bras

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const SIDES = ['G', 'D'];   // même ordre que player.hands : gauche = 0, droite = 1
const worldPos = o => o.getWorldPosition(new THREE.Vector3());
const worldQuat = o => o.getWorldQuaternion(new THREE.Quaternion());

// tourne un os pour que son axe Y (sa longueur) pointe vers dir (en monde)
function aimBone(bone, dir) {
  bone.updateWorldMatrix(true, false);
  const q = worldQuat(bone);
  q.premultiply(new THREE.Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(q), dir.clone().normalize()));
  bone.quaternion.copy(worldQuat(bone.parent).invert().multiply(q));
  bone.updateWorldMatrix(false, true);
}

// tourne un os sur lui-même d'une part de l'écart avec la main
function twistToward(bone, handQ, amount) {
  const q = worldQuat(bone), axis = Y.clone().applyQuaternion(q);
  const a = X.clone().applyQuaternion(q), b = X.clone().applyQuaternion(handQ);
  a.addScaledVector(axis, -a.dot(axis)); b.addScaledVector(axis, -b.dot(axis));
  if (a.lengthSq() < 1e-6 || b.lengthSq() < 1e-6) return;
  bone.rotateY(Math.atan2(new THREE.Vector3().crossVectors(a, b).dot(axis), a.dot(b)) * amount);
  bone.updateWorldMatrix(false, true);
}

export class Gorilla {
  static async load(url, options) {
    const gltf = await new GLTFLoader().loadAsync(url);
    const model = clone(gltf.scene), gorilla = new Gorilla(gltf.scene, options);
    // un singe de plus, pour un autre joueur : on voit sa tête et son corps
    gorilla.another = () => new Gorilla(clone(model), { ...options, firstPerson: false });
    return gorilla;
  }

  // firstPerson : c'est mon singe, la caméra est dans sa tête ; on ne voit que les bras
  constructor(root, { handRadius = 0.05, firstPerson = true } = {}) {
    this.root = root;
    this.handRadius = handRadius;
    this.firstPerson = firstPerson;
    root.scale.setScalar(SCALE);
    const bones = this.bones = {};
    root.traverse(o => {
      if (o.isBone) bones[o.name] = o;
      if (o.isMesh) o.frustumCulled = false;
    });
    for (const name of ['Torse', 'Tete', 'BrasHaut_G', 'AvantBras_G', 'Main_G', 'BrasHaut_D', 'AvantBras_D', 'Main_D']) {
      if (!bones[name]) throw new Error(`gorille.glb : il manque l'os ${name}`);
    }
    root.updateMatrixWorld(true);
    root.traverse(o => { if (o.isMesh && !o.name.startsWith('Bras')) o.visible = !firstPerson; });
    // du cou aux yeux, dans le repère de la tête (regard vers -Z), et du cou à l'origine du modèle
    const neck = worldPos(bones.Tete).sub(worldPos(root));
    this.neckToEyes = new THREE.Vector3(0, EYES_UP * SCALE - neck.y, neck.z - EYES_FORWARD * SCALE);
    this.neckToRoot = new THREE.Vector3(neck.x, -neck.y, neck.z);
    this.setCostume = makeCostume(root, bones, firstPerson);
    this.wear(0);
    this.rest = Object.values(bones).map(bone => ({ bone, q: bone.quaternion.clone() }));
    this.arms = SIDES.map(s => this.prepareArm(s));
  }

  // la tenue du personnage : 0 rien, 1 Yuji, 2 Mob, 3 Hakari, 4 Maki
  wear(style) {
    if (style === this.dressed) return;
    this.dressed = style;
    this.setCostume(style);
  }

  // la géométrie et les matières sont partagées entre tous les singes : on ne libère que le squelette
  dispose() {
    this.root.removeFromParent();
    this.root.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
  }

  // le bout du doigt du milieu, en monde
  fingertip(i) { return this.bones[`DoigtMid3${i ? 'R' : 'L'}`].localToWorld(new THREE.Vector3(0, 0.15, 0)); }

  prepareArm(s) {
    const { [`BrasHaut_${s}`]: upper, [`AvantBras_${s}`]: fore, [`Main_${s}`]: hand } = this.bones;
    // correspondance os de la main → manette, calculée une fois dans la pose de repos (paume vers le sol)
    const palm = DOWN.clone().applyQuaternion(worldQuat(hand).invert());
    palm.addScaledVector(Y, -palm.dot(Y)).normalize();
    const gripFingers = new THREE.Vector3(0, -1, -1).normalize(), gripPalm = new THREE.Vector3(0, -1, 1).normalize();
    const basis = (a, b) => new THREE.Matrix4().makeBasis(a, b, new THREE.Vector3().crossVectors(a, b));
    const toGrip = new THREE.Quaternion().setFromRotationMatrix(basis(gripFingers, gripPalm).multiply(basis(Y, palm).transpose()));
    return {
      upper, fore, hand, toGrip,
      outward: s === 'D' ? 1 : -1,
      upperLength: fore.position.length() * SCALE, foreLength: hand.position.length() * SCALE,
      foreRest: fore.position.clone(), handRest: hand.position.clone(),
      fingers: this.prepareFingers(s === 'G' ? 'L' : 'R'),
    };
  }

  // 3 doigts de 3 os. L'axe de pliage est entre le côté du doigt (les bouts se rejoindraient au centre)
  // et celui du doigt du milieu (les doigts s'écarteraient trop) : voir FINGER_SPREAD.
  prepareFingers(k) {
    const list = [];
    let middle = null;
    ['Mid', 'Out', 'In'].forEach((name, input) => {
      const chain = [1, 2, 3].map(j => this.bones[`Doigt${name}${j}${k}`]);
      if (!chain.every(Boolean)) return;
      const side = new THREE.Vector3().crossVectors(worldPos(chain[1]).sub(worldPos(chain[0])), DOWN).normalize();
      middle ??= side.clone();
      side.lerp(middle, FINGER_SPREAD).normalize();
      chain.forEach(bone => list.push({ bone, input, axis: side.clone().applyQuaternion(worldQuat(bone).invert()).normalize() }));
    });
    return list;
  }

  // Le corps pend sous le cou. Il tourne à fond avec la tête, et se penche d'une partie seulement.
  // La rotation à plat est extraite du quaternion : elle reste stable même en regardant tout en haut ou tout en bas.
  bodyFromHead(headPos, headQuat, bodyQuat = null) {
    const neck = this.neckToEyes.clone().applyQuaternion(headQuat).negate().add(headPos);
    if (bodyQuat) return { neck, bodyQuat };
    const yaw = new THREE.Quaternion(0, headQuat.y, 0, headQuat.w);
    if (yaw.lengthSq() < 1e-6) yaw.copy(this.lastYaw ?? yaw.identity()); else yaw.normalize();
    this.lastYaw = yaw.clone();
    return { neck, bodyQuat: yaw.clone().slerp(headQuat, BODY_LEAN) };
  }

  // headPos, headQuat : la tête en monde.
  // hands : [gauche, droite], chacune { position, quaternion (manette), curl: [gâchette, grip, pouce] de 0 à 1 }, en monde.
  // bodyQuat : la rotation du corps, seulement pour un joueur K.O. (sinon elle est déduite de la tête)
  pose(headPos, headQuat, hands, bodyQuat = null) {
    const { root } = this;
    this.rest.forEach(({ bone, q }) => bone.quaternion.copy(q));
    const { neck, bodyQuat: bodyQ } = this.bodyFromHead(headPos, headQuat, bodyQuat);
    root.quaternion.copy(bodyQ).multiply(new THREE.Quaternion().setFromAxisAngle(Y, Math.PI)); // le modèle regarde vers +Z
    root.position.copy(this.neckToRoot).applyQuaternion(bodyQ).add(neck);
    root.updateMatrixWorld(true);

    // la tête du modèle suit le casque, autour du cou
    const { Tete } = this.bones, turn = headQuat.clone().multiply(bodyQ.clone().invert());
    Tete.quaternion.copy(worldQuat(Tete.parent).invert().multiply(turn).multiply(worldQuat(Tete)));
    Tete.updateWorldMatrix(false, true);

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(bodyQ), right = X.clone().applyQuaternion(bodyQ);
    hands.forEach((h, i) => this.poseArm(this.arms[i], h, fwd, right, !!bodyQuat));
  }

  poseArm(arm, { position, quaternion, curl }, fwd, right, limp) {
    arm.fingers.forEach(({ bone, input, axis }) => {
      const amount = THREE.MathUtils.clamp(curl?.[input] || 0, 0, 1);
      bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis, 0.1 + 0.95 * amount));
    });
    const handQ = quaternion.clone().multiply(arm.toGrip);
    // la sphère de collision est la paume : le poignet est à son bord
    const wrist = position.clone().addScaledVector(Y.clone().applyQuaternion(handQ), -this.handRadius);
    const shoulder = worldPos(arm.upper), d = wrist.sub(shoulder);

    // main trop loin : le bras s'étire
    const k = Math.max(1, d.length() / (0.97 * (arm.upperLength + arm.foreLength)));
    const lu = arm.upperLength * k, lf = arm.foreLength * k;
    arm.fore.position.copy(arm.foreRest).multiplyScalar(k);
    arm.hand.position.copy(arm.handRest).multiplyScalar(k);
    const dist = THREE.MathUtils.clamp(d.length(), Math.abs(lu - lf) + 1e-3, lu + lf - 1e-4);
    const dn = d.lengthSq() > 1e-8 ? d.clone().normalize() : fwd.clone();

    // le coude plie vers le bas, l'arrière et l'extérieur, et tourne un peu avec la main
    const cos = THREE.MathUtils.clamp((lu * lu + dist * dist - lf * lf) / (2 * lu * dist), -1, 1);
    const pole = DOWN.clone().addScaledVector(fwd, -0.4).addScaledVector(right, arm.outward * 0.6).normalize()
      .addScaledVector(DOWN.clone().applyQuaternion(quaternion), ELBOW_FOLLOW);
    if (limp) { // K.O. : le coude part sur le côté, à plat, pour ne pas s'enfoncer dans le sol
      pole.crossVectors(Y, dn);
      if (pole.dot(right) * arm.outward < 0) pole.negate();
      pole.addScaledVector(Y, 0.3 * pole.length());
    }
    pole.addScaledVector(dn, -pole.dot(dn));
    if (pole.lengthSq() < 1e-6) pole.copy(right).addScaledVector(dn, -right.dot(dn));
    pole.normalize();
    const bend = dn.clone().multiplyScalar(cos * lu).addScaledVector(pole, Math.sqrt(1 - cos * cos) * lu); // épaule → coude
    aimBone(arm.upper, bend);
    aimBone(arm.fore, dn.multiplyScalar(dist).sub(bend));
    twistToward(arm.fore, handQ, FOREARM_TWIST);

    // la main prend la rotation de la manette
    arm.hand.quaternion.copy(worldQuat(arm.fore).invert().multiply(handQ));
    arm.hand.updateWorldMatrix(false, true);
  }
}
