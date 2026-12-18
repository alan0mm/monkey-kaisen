import * as THREE from 'three';
import { GorillaPlayer, SPEEDS } from './locomotion.js';
import { buildWorld, SPAWN } from './world.js?v=11';
import { Gorilla } from './gorille.js?v=10';
import { Players } from './joueurs.js?v=13';
import { Fight } from './bagarre.js?v=10';
import { Display } from './affichage.js?v=10';
import { Destruction } from './destruction.js?v=2';
import { Computer } from './pc.js?v=6';
import { Power, PowerEffects, FLASH_COOLDOWN } from './pouvoir.js?v=1';
import { Telekinesis, TK_COOLDOWN } from './telekinesie.js?v=4';
import { Hakari, DOOR_COOLDOWN, BALL_COOLDOWN } from './hakari.js?v=2';
import { Maki, STAB_COOLDOWN, DASH_COOLDOWN, hipPose } from './maki.js?v=3';
import { Voice } from './voix.js?v=1';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// --- Rendu ---------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false; // décor fixe : ombres calculées une seule fois
renderer.shadowMap.needsUpdate = true;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(80, 1, 0.05, 600);
camera.rotation.order = 'YXZ';
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
function resize() {
  if (renderer.xr.isPresenting) return;
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const { physics, sky, cars, trees, city } = buildWorld(scene);
const player = new GorillaPlayer(physics); // vitesse « rapide » par défaut, voir SPEEDS dans locomotion.js

// Mains : deux sphères, de la taille exacte de la collision (cachées dès que le singe est chargé)
const handMeshes = player.hands.map(() => {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(player.minimumRaycastDistance, 24, 16), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  scene.add(mesh);
  return mesh;
});

// Le singe : il remplace les deux sphères. « rot » et « curl » viennent des manettes, dans le repère du rig.
let gorilla = null;
const headRot = new THREE.Quaternion();
const handPose = [0, 1].map(() => ({ rot: new THREE.Quaternion(), curl: [0, 0, 0] }));
const FLAT_HAND = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 4); // au clavier : main à plat, doigts devant
Gorilla.load('gorille.glb', { handRadius: player.minimumRaycastDistance }).then(g => {
  gorilla = g;
  scene.add(g.root);
  handMeshes.forEach(mesh => { mesh.visible = false; });
}).catch(error => console.warn('Singe non chargé, on garde les sphères :', error));
function poseGorilla() {
  if (fight.ko) {
    const { eyes, headQuat, hands, bodyQuat } = fight.ragdoll.pose();
    gorilla.pose(eyes, headQuat, hands, bodyQuat);
    return [eyes, headQuat, hands, bodyQuat];
  }
  const pose = livePose();
  gorilla?.pose(...pose);
  return pose;
}
function livePose() {
  const yaw = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), player.yaw);
  return [player.head(), yaw.clone().multiply(headRot), player.hands.map((hand, i) => (
    { position: hand.last, quaternion: yaw.clone().multiply(handPose[i].rot), curl: handPose[i].curl }))];
}

// --- Multijoueur : le PC de la place, et les autres joueurs -----------------
const players = new Players(scene, { makeGorilla: () => gorilla?.another() ?? null, onStatus: showStatus });
const computer = new Computer(scene, physics, {
  onEnter: code => { fight.reset(); destruction.setHoles([]); tk.reset(); hakari.reset(); maki.reset(); players.join(code); },
  onQuit: () => players.leave(),
  onOption: label => {
    if (label === 'MICRO') { toggleMic(); return voice.stream ? (voice.muted ? 'MICRO…' : 'MICRO COUPÉ') : 'AUTORISE LE MICRO…'; }
    return null;
  },
  // OPTION 1 ouvre le menu des personnages ; un seul à la fois
  characters: () => roster.map(c => ({ ...c, on: c.who().equipped })),
  onChoose: i => {
    const { name, who } = roster[i], chosen = who(), on = !chosen.equipped;
    roster.forEach(c => { if (c.who().equipped) c.who().toggle(); });
    if (on) { chosen.toggle(); sound(90, 700, 0.5, 0.25, 'sawtooth'); return `${name} ÉQUIPÉ !`; }
    sound(500, 90, 0.35, 0.15, 'sawtooth');
    return `${name} ENLEVÉ`;
  },
  onKey: hand => { clickSound(); sources[hand]?.gamepad?.hapticActuators?.[0]?.pulse?.(0.6, 30); },
});
computer.load('clavier.glb').then(() => { renderer.shadowMap.needsUpdate = true; }).catch(error => console.error('Clavier non chargé :', error));
function showStatus() {
  const { net } = players, text = net.status.toUpperCase();
  computer.setStatus(players.full ? { text: 'SALLE PLEINE, ESSAIE UN AUTRE CODE', color: '#ff8787', room: null, players: 0 }
    : players.online ? { text: 'CONNECTÉ', color: '#69db7c', room: net.code, players: players.count }
      : { text, color: net.code ? '#ffd43b' : '#9aa7b4', room: null, players: 0 });
}
let audio = null;
function clickSound() { sound(900, 250, 0.05, 0.08, 'square'); }
function sound(from, to, length, volume, type) {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
    const t = audio.currentTime, osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length * 0.8);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(t); osc.stop(t + length + 0.01);
  } catch { /* pas de son */ }
}
// --- Bagarre : taper, tomber K.O., ramasser ----------------------------------
const buzz = (i, strength, ms) => sources[i]?.gamepad?.hapticActuators?.[0]?.pulse?.(strength, ms);
const slamSound = volume => sound(120, 28, 0.45, volume, 'square');
// Le personnage « Yuji » : poings bleus et éclair noir (A au moment où le poing touche)
const effects = new PowerEffects(scene);
const power = new Power({
  onFlash: ({ id, point, push, hand }) => {
    players.net.send({ t: 'hit', to: id, d: round2(push), f: 1, p: round2(point) });
    showFlash(point, push);
    buzz(hand, 1, 300); buzz(1 - hand, 0.5, 150);
  },
  onReset: () => { sound(500, 1300, 0.12, 0.2, 'triangle'); },
});
const round2 = v => v.toArray().map(x => Math.round(x * 100) / 100);
function showFlash(point, push) {
  effects.flash(point, push);
  const near = 1 / (1 + point.distanceTo(player.head()) / 6);
  sound(1800, 40, 0.25, 0.4 * near, 'sawtooth');
  sound(70, 22, 0.9, 0.8 * near, 'square');
  crashSound(0.8 * near, 0);
}
players.onFlash = m => showFlash(V(...m.p), V(...m.d));
const fight = new Fight({
  player, players, physics, power, gorilla: () => gorilla,
  onPunch: i => { sound(220, 60, 0.12, 0.35, 'triangle'); buzz(i, 0.9, 60); },
  onHurt: force => { sound(150, 45, 0.16, 0.4, 'triangle'); buzz(0, 0.3 + force * 0.6, 90); buzz(1, 0.3 + force * 0.6, 90); },
  onKO: () => { sound(320, 35, 0.7, 0.4, 'sawtooth'); buzz(0, 1, 400); buzz(1, 1, 400); },
  onSlam: () => { slamSound(0.6); display.bang(fight.ragdoll.p[0]); buzz(0, 1, 250); buzz(1, 1, 250); },
  onCrash: crash => { const boom = destruction.impact(crash); if (boom) players.net.send(boom); },
  onDeath: () => { sound(440, 55, 1.4, 0.35, 'sawtooth'); buzz(0, 1, 700); buzz(1, 1, 700); },
  respawn: () => respawn(),
  onGrab: i => { sound(300, 420, 0.07, 0.15, 'triangle'); buzz(i, 0.5, 40); },
});
fight.livePose = livePose;
const display = new Display(scene, camera, players, fight, (type, where) => {
  const volume = 0.6 / (1 + where.distanceTo(player.head()) / 4); // plus faible de loin
  if (type === 'slam') slamSound(volume); else sound(320, 35, 0.7, volume * 0.6, 'sawtooth');
});
// --- Destruction : un joueur écrasé contre un mur y laisse un trou, le même chez tout le monde ---
const destruction = new Destruction(scene, physics, city, {
  onCrash: (where, force) => {
    const distance = where.distanceTo(player.head()), near = 1 / (1 + distance / 5);
    crashSound(near * (0.5 + 0.5 * force), force);
    if (distance < 3) { buzz(0, 0.4 + 0.5 * force, 120); buzz(1, 0.4 + 0.5 * force, 120); }
  },
  onCarve: () => { renderer.shadowMap.needsUpdate = true; },
});
players.onBoom = boom => destruction.boom(boom);
players.getHoles = () => destruction.holes;
players.onHoles = holes => { if (JSON.stringify(holes) !== JSON.stringify(destruction.holes)) destruction.setHoles(holes); };
let rubble = null;
function crashSound(volume, force) { // un grondement, puis les gravats
  sound(95, 24, 0.6, volume * 0.6, 'triangle');
  try {
    if (!rubble) {
      rubble = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
      const data = rubble.getChannelData(0);
      for (let i = 0, hit = 0; i < data.length; i++) {
        if (Math.random() < 0.0012) hit = Math.random(); // des petits chocs au hasard
        hit *= 0.9985;
        const t = i / data.length;
        data[i] = (Math.random() * 2 - 1) * (Math.exp(-t * 14) + hit * 0.7 * (1 - t));
      }
    }
    const t = audio.currentTime, noise = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain();
    noise.buffer = rubble; noise.playbackRate.value = 1.15 - 0.45 * force;
    filter.type = 'lowpass'; filter.frequency.value = 2600 - 1200 * force;
    gain.gain.setValueAtTime(volume * 0.7, t);
    noise.connect(filter).connect(gain).connect(audio.destination);
    noise.start(t);
  } catch { /* pas de son */ }
}
// --- Le personnage « Mob » : la télékinésie (A pour prendre, garder A pour tenir, lâcher A pour lancer) ---
function tkAim() {
  const eyes = player.head(), hand = player.hands[1].last.clone();
  const look = V(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), player.yaw).multiply(headRot));
  // en VR on vise avec la tête et la main ; au clavier avec la souris
  // (main contre le corps : surtout la tête, sinon la visée part vers le bas)
  const reach = hand.clone().sub(eyes), share = vr ? 0.45 * THREE.MathUtils.clamp((reach.length() - 0.25) / 0.35, 0, 1) : 0;
  const dir = look.multiplyScalar(1 - share).add(reach.normalize().multiplyScalar(share)).normalize();
  return { eyes, hand, dir };
}
// main ramenée vers soi (VR), ou en reculant (clavier) : on attire au lieu de pousser
function pulling() {
  if (!vr) return keys.has('KeyS') || keys.has('ArrowDown');
  const { dir, eyes, hand } = tkAim();
  const along = fight.tracks[1].recent.reduce((a, r) => (Math.abs(r.swing.dot(dir)) > Math.abs(a) ? r.swing.dot(dir) : a), 0);
  if (Math.abs(along) > 0.8) return along < 0;
  return hand.sub(eyes).dot(dir) < 0.3;
}
const tk = new Telekinesis({
  scene, physics, cars, trees, players, fight, aim: tkAim,
  throwVelocity: () => (vr ? fight.throwSpeed(1).multiplyScalar(1.2) : tkAim().dir.multiplyScalar(16).add(V(0, 2.5, 0))),
  onCast: type => {
    if (type === 'push') sound(700, 60, 0.45, 0.35, 'sawtooth');
    else if (type === 'throw') sound(500, 50, 0.5, 0.3, 'triangle');
    else sound(60, 520, 0.55, 0.3, 'sine');
    buzz(1, 0.8, 200);
  },
  onImpact: crash => { const boom = destruction.impact(crash); if (boom) players.net.send(boom); },
  onChange: () => { renderer.shadowMap.needsUpdate = true; },
});
fight.tk = tk;
players.onThing = m => tk.receive(m);
// --- Le personnage « Hakari » : les portes (clap, main gauche) et la boule (coup de poignet, main droite) ---
const hakari = new Hakari({
  scene, physics, players, fight,
  onCast: type => {
    if (type === 'doors') { sound(160, 520, 0.18, 0.3, 'square'); buzz(0, 0.8, 120); buzz(1, 0.8, 120); }
    else if (type === 'marble') { sound(1200, 1600, 0.06, 0.12, 'sine'); buzz(hakari.marble, 0.4, 40); }
    else { sound(700, 1700, 0.14, 0.22, 'sine'); buzz(hakari.marble >= 0 ? hakari.marble : 1, 0.6, 60); }
  },
  onSlam: where => { const near = 1 / (1 + where.distanceTo(player.head()) / 5); sound(150, 40, 0.3, 0.6 * near, 'square'); sound(1400, 380, 0.22, 0.25 * near, 'triangle'); },
  onBurst: where => { const near = 1 / (1 + where.distanceTo(player.head()) / 5); sound(900, 200, 0.16, 0.25 * near, 'triangle'); },
});
players.onHakari = m => hakari.receive(m);
// --- Le personnage « Maki » : le sabre (grip près de la hanche) et la téléportation (A puis un coup dans le vide) ---
const maki = new Maki({
  scene, physics, players, fight, tk,
  teleport: (head, dir) => { player.teleport(head); player.velocity.copy(dir).multiplyScalar(3); },
  onStab: () => { sound(1500, 300, 0.18, 0.3, 'sawtooth'); sound(200, 60, 0.2, 0.3, 'triangle'); buzz(maki.inHand, 1, 120); },
  onDash: () => { sound(200, 2400, 0.16, 0.25, 'sine'); sound(90, 40, 0.3, 0.35, 'square'); buzz(0, 0.8, 100); buzz(1, 0.8, 100); },
  onFling: () => { sound(900, 120, 0.3, 0.3, 'sawtooth'); buzz(maki.inHand, 1, 200); },
  onDraw: sheathed => { sound(sheathed ? 1800 : 900, sheathed ? 600 : 2600, 0.18, 0.15, 'triangle'); },
});
players.onMaki = m => maki.receive(m);
// planté par le sabre : collé à la lame de Maki
fight.swordOf = id => maki.swordOf(id);
players.glue = pin => maki.glue(pin);
// Hakari : ses deux hanches, en monde (pour prendre une bille)
function hips() { const [head, headQuat] = livePose(); return gorilla ? [-1, 1].map(s => hipPose(gorilla, head, headQuat, s).p) : null; }
fight.busy = i => maki.inHand === i;
const roster = [
  { name: 'MOB', who: () => tk, color: '#b05cff', hair: '#1c1612', tall: 40, power: 'Télékinésie' },
  { name: 'YUJI', who: () => power, color: '#ff2436', hair: '#ff8fa6', power: 'Éclair noir' },
  { name: 'MAKI', who: () => maki, color: '#3ddc84', hair: '#1f4a35', tail: true, power: 'Sabre et TP' },
  { name: 'HAKARI', who: () => hakari, color: '#6dff8a', hair: '#e6dcc4', crest: true, power: 'Portes et boule' },
];
display.hud = () => {
  const item = (name, wait, total, color, dark, ready) => ({ name, wait, total, color, dark, ready });
  if (power.equipped) return [null, item('ÉCLAIR', power.wait, FLASH_COOLDOWN, '#ff2436', '#7a1420', 'A')];
  if (tk.equipped) return [null, item('PSY', tk.wait, TK_COOLDOWN, '#b05cff', '#4a1f7a', 'A')];
  if (maki.equipped) return [item('TP', maki.dashWait, DASH_COOLDOWN, '#6fa8ff', '#24406a', vr ? (maki.armed ? 'FRAPPE !' : 'A') : 'A'),
    item('SABRE', maki.stabWait, STAB_COOLDOWN, '#3ddc84', '#1d6b40', maki.inHand >= 0 ? 'PRÊT' : (vr ? 'HANCHE' : 'G'))];
  if (hakari.equipped) return [item('PORTES', hakari.doorWait, DOOR_COOLDOWN, '#6dff8a', '#24602f', vr ? 'CLAP' : 'A'),
    item('BOULE', hakari.ballWait, BALL_COOLDOWN, '#ffd43b', '#7a5d10', vr ? 'FLICK' : 'F')];
  return [null, null];
};
function lookDir() { return V(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), player.yaw).multiply(headRot)); }
// en VR : un clap devant soi (mains qui se rejoignent vite) ; un coup sec du poignet droit (la main tourne très vite)
// (vitesses mesurées sur les 60 dernières ms : un saut du suivi des manettes ne déclenche rien)
const clap = { past: [], ready: true }, flick = { past: [], ready: true }, WINDOW = 0.06;
function since(past, value, t) { // la valeur d'il y a WINDOW secondes, et le temps écoulé
  past.push({ t, value });
  while (past.length > 2 && t - past[1].t >= WINDOW) past.shift();
  return past[0];
}
function hakariGestures(dt) {
  if (!vr || !hakari.equipped || fight.stuck) { clap.past = []; flick.past = []; return; }
  const t = performance.now() / 1000, [left, right] = player.hands.map(h => h.last), gap = left.distanceTo(right), eyes = player.head(), look = lookDir();
  const before = since(clap.past, gap, t), speed = t > before.t ? (before.value - gap) / (t - before.t) : 0;
  if (gap > 0.3) clap.ready = true;
  const middle = left.clone().add(right).multiplyScalar(0.5).sub(eyes), ahead = look.clone().setY(0).normalize();
  const neutral = middle.y < -0.05 && middle.y > -0.9 && middle.dot(ahead) > 0.05 && !player.hands.some(h => h.touching);
  if (clap.ready && gap < 0.17 && speed > 1.2 && neutral) { clap.ready = false; hakari.castDoors(eyes, look); }
  // la boule : un coup sec du poignet de la main qui tient la bille
  const i = hakari.marble;
  if (i < 0) { flick.past = []; flick.ready = false; return; }
  const turn = handPose[i].rot.clone(), old = since(flick.past, turn, t), spin = t > old.t ? old.value.angleTo(turn) / (t - old.t) : 0;
  if (spin < 4) flick.ready = true;
  const from = player.hands[i].last, hand = from.clone().sub(eyes);
  if (flick.ready && spin > 11 && !player.hands[i].touching && hand.dot(ahead) > 0.05 && hand.y > -0.8) {
    flick.ready = false;
    const pointing = V(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), player.yaw).multiply(turn));
    hakari.castBall(from.clone().addScaledVector(look, 0.12), look.multiplyScalar(0.7).add(pointing.multiplyScalar(0.3)).normalize());
  }
}
// VR : après A, un coup de la main droite, poing fermé, rapide vers l'avant, qui ne touche personne, lance la téléportation
function makiGestures() {
  if (!vr || !maki.equipped || fight.stuck || !maki.armed) return;
  const look = lookDir(), t = performance.now() / 1000;
  if ([...fight.lastPunch.values()].some(at => t - at < 0.3) || t - maki.stabAt < 0.3) return; // il a touché quelqu'un : c'est un vrai coup
  for (const i of [1]) {
    const fist = handPose[i].curl[0] > 0.5 || handPose[i].curl[1] > 0.5, speed = fight.tracks[i].velocity.dot(look);
    if (fist && speed > 2.2) { maki.dash(player.head(), look); return; }
  }
}
// --- Chat vocal : on entend les autres depuis leur singe ; touche MICRO du PC pour allumer ou couper ---
const listener = new THREE.AudioListener();
camera.add(listener);
const micButton = Object.assign(document.createElement('button'), { id: 'micro', textContent: '🎤 Activer le chat vocal' });
micButton.style.cssText = 'position:fixed;left:50%;top:20px;transform:translateX(-50%);min-height:44px;padding:0 22px;border:0;border-radius:8px;background:#6b3fd6;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer';
micButton.hidden = true;
document.body.append(micButton);
const voice = new Voice(scene, players, listener, () => {
  computer.setMic(voice.on ? { text: '🎤 MICRO ALLUMÉ', color: '#69db7c' }
    : voice.stream ? { text: '🔇 MICRO COUPÉ (touche MICRO)', color: '#ffc078' }
      : { text: '🎤 CHAT VOCAL DÉSACTIVÉ : touche MICRO', color: '#ff8787' });
  micButton.hidden = !!voice.stream || vr;
  computer.message = '';
  computer.draw();
});
async function toggleMic() {
  const on = await voice.toggle();
  if (!voice.stream) display.say(['MICRO REFUSÉ', 'Autorise le micro dans le navigateur, puis MICRO']);
  else clickSound(), on || sound(300, 120, 0.15, 0.1, 'square');
}
micButton.addEventListener('click', toggleMic);
// au lancement : le micro est déjà autorisé, on l'allume ; sinon on propose de l'activer
voice.allowed().then(ok => { if (ok) voice.start(); else voice.onChange(); });
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => voice.resume());
const aimDot = document.getElementById('aim');
function updateComputer(dt) {
  const aiming = !vr && !fight.stuck && document.pointerLockElement === renderer.domElement;
  if (vr && gorilla && !fight.stuck) computer.updateHands([0, 1].map(i => gorilla.fingertip(i))); else computer.hideHands();
  if (aiming) { // la souris vise une touche
    rig.updateMatrixWorld();
    computer.updateAim(camera.getWorldPosition(V(0, 0, 0)), camera.getWorldDirection(V(0, 0, 0)));
  } else computer.updateAim(null);
  aimDot.hidden = !computer.aim;
  computer.update(dt);
}

let vr = false, headYaw = 0, vrReady = false, snapReady = true;
const look = { yaw: 0, pitch: 0 };
function respawn() {
  look.yaw = look.pitch = 0;
  player.teleport(SPAWN.clone().add(V((Math.random() - 0.5) * 2.4, 0, 0)), vr ? -headYaw : 0);
}

// --- VR ------------------------------------------------------------------
const pressed = [false, false], gripped = [false, false], sources = [null, null], tmpQ = new THREE.Quaternion();
function readXR(frame) {
  const space = renderer.xr.getReferenceSpace(), pose = space && frame.getViewerPose(space);
  if (!pose) return false;
  const { position: p, orientation: o } = pose.transform;
  const head = V(p.x, p.y, p.z), ahead = V(0, 0, -1).applyQuaternion(tmpQ.set(o.x, o.y, o.z, o.w));
  headYaw = Math.atan2(-ahead.x, -ahead.z);
  headRot.copy(tmpQ);
  if (vrReady && head.distanceTo(player.headLocal) > 1) { // recentrage du casque : on garde sa place
    const world = player.head();
    player.headLocal.copy(head);
    player.teleport(world);
  }
  player.headLocal.copy(head);
  for (const source of renderer.xr.getSession().inputSources) {
    const i = source.handedness === 'left' ? 0 : source.handedness === 'right' ? 1 : -1;
    if (i < 0) continue;
    sources[i] = source;
    const hand = frame.getPose(source.gripSpace || source.targetRaySpace, space);
    if (hand) {
      player.hands[i].local.copy(hand.transform.position);
      handPose[i].rot.copy(hand.transform.orientation);
    }
    const pad = source.gamepad;
    if (!pad) continue;
    handPose[i].curl = [pad.buttons[0]?.value ?? 0, pad.buttons[1]?.value ?? 0, pad.buttons[5]?.pressed ? 1 : 0]; // doigts : gâchette, grip, B ou Y
    const grip = pad.buttons[1]?.value ?? 0; // grip : ramasser un joueur K.O., relâcher pour le lancer
    if (!gripped[i] && grip > 0.6) { // Maki : prendre le sabre sur la hanche ; Hakari : une bille sur la hanche
      gripped[i] = true;
      if (!maki.draw(i, player.hands[i].last) && !hakari.takeMarble(i, player.hands[i].last, hips())) fight.grab(i, player.hands[i].last, 0.35);
    } else if (gripped[i] && grip < 0.4) { gripped[i] = false; if (!maki.sheathe(i, player.hands[i].last) && !hakari.dropMarble(i)) fight.release(i); }
    const down = !!pad.buttons[4]?.pressed; // A : le pouvoir du personnage (plus de retour au départ sur A ou X)
    if (down && !pressed[i] && vrReady && !fight.stuck && i === 1) { if (power.equipped) power.press(); else if (tk.equipped) tk.press(pulling()); else if (maki.equipped) maki.arm(); }
    if (!down && pressed[i] && i === 1) tk.letGo();
    pressed[i] = down;
    if (i === 1) {
      const x = pad.axes[2] ?? pad.axes[0] ?? 0;
      if (Math.abs(x) > 0.7 && snapReady) { player.turn(-Math.sign(x) * Math.PI / 6); snapReady = false; }
      else if (Math.abs(x) < 0.3) snapReady = true;
    }
  }
  if (!vrReady) { vrReady = true; respawn(); }
  return true;
}

// --- Clavier + souris : des bras simulés, même physique -------------------
const keys = new Set();
let stroke = 0, jump = 0, punch = 0, punchHand = 0;
addEventListener('keydown', e => {
  if (vr) return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'KeyQ' && !fight.stuck) { power.press(); tk.press(pulling()); hakari.castDoors(player.head(), lookDir()); maki.dash(player.head(), lookDir()); } // la touche A d'un clavier français
  if (e.code === 'KeyG') maki.toggleHand(); // Maki : sortir ou ranger le sabre
  if (e.code === 'KeyF' && !fight.stuck) hakari.castBall(player.hands[1].last.clone().addScaledVector(lookDir(), 0.15), lookDir()); // Hakari : la boule
  if (e.code === 'KeyE' && !fight.stuck) { // ramasser un joueur K.O., puis le lancer devant soi
    if (fight.holding) fight.release(1, camera.getWorldDirection(V(0, 0, 0)).multiplyScalar(7).add(V(0, 2.5, 0)));
    else fight.grab(1, player.head(), 1.8);
  }
  if (e.code === 'Space' && jump <= 0) jump = 0.34;
});
addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'KeyQ') tk.letGo(); });
addEventListener('blur', () => keys.clear());
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== renderer.domElement) return;
  look.yaw -= e.movementX * 0.0024;
  look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * 0.0024, -1.5, 1.5);
});
renderer.domElement.addEventListener('click', () => {
  if (vr) return;
  if (document.pointerLockElement === renderer.domElement) {
    if (maki.victim && performance.now() / 1000 - maki.victim.since > 0.5) { maki.fling(lookDir().multiplyScalar(10).add(V(0, 3, 0))); return; } // Maki : jeter celui qui est sur la lame
    if (!computer.pressAim() && punch <= 0 && !fight.stuck) { punch = 0.28; punchHand = fight.holding ? 0 : 1 - punchHand; }
    return;
  }
  try { renderer.domElement.requestPointerLock()?.catch?.(() => {}); } catch { /* refusé */ }
});

function readDesktop(dt) {
  camera.position.set(0, 1.6, 0);
  camera.rotation.set(look.pitch, look.yaw, 0);
  player.headLocal.copy(camera.position);
  headRot.copy(camera.quaternion);
  handPose.forEach(h => { h.rot.setFromAxisAngle(V(0, 1, 0), look.yaw).multiply(FLAT_HAND); h.curl.fill(0); });
  const on = (...codes) => codes.some(c => keys.has(c)) ? 1 : 0;
  const mx = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft'), mz = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown');
  const q = camera.quaternion;
  const down = V(0, -1, 0).applyQuaternion(q), right = V(1, 0, 0).applyQuaternion(q);
  const dir = V(mx, 0, -mz).applyQuaternion(q), moving = dir.lengthSq() > 0;
  if (moving) { dir.normalize(); stroke += dt / 0.62; } else stroke = 0;
  jump = Math.max(0, jump - dt);
  punch = Math.max(0, punch - dt);
  // regard vers le haut face à un mur : on reste plaqué et on tire vers le bas
  const wall = moving && mz > 0 && jump <= 0 && look.pitch > 0.5 ? physics.rayCast(player.head(), V(down.x, 0, down.z), 0.8) : null;
  if (wall) player.velocity.addScaledVector(wall.normal, -2.5 - player.velocity.dot(wall.normal));
  player.hands.forEach((hand, i) => {
    const side = i ? 1 : -1, p = (stroke + i * 0.5) % 1;
    const hitting = punch > 0.1 && punchHand === i, carrying = fight.holding?.hand === i;
    if (hitting || carrying) { // coup de poing tout droit, ou bras tendu pour porter
      const front = V(side * (hitting ? 0.05 : 0.2), hitting ? -0.12 : -0.15, hitting ? -0.95 : -0.6).applyQuaternion(q);
      hand.local.lerp(front.add(camera.position), 1 - Math.exp(-(hitting ? 26 : 16) * dt));
      return;
    }
    if (wall) {
      const pull = p < 0.5;
      const grip = camera.position.clone().addScaledVector(right, side * 0.22)
        .addScaledVector(wall.normal, -(pull ? Math.min(wall.distance - 0.02, 0.36) : wall.distance * 0.4));
      grip.y += pull ? 0.5 - p * 1.4 : -0.2 + (p - 0.5) * 1.4;
      hand.local.lerp(grip, 1 - Math.exp(-30 * dt));
      return;
    }
    let along = 0, depth = 0.34, ahead = 0.34, speed = 14;
    if (jump > 0) {
      const k = 0.34 - jump; // armer, puis frapper
      depth = k < 0.1 ? 0.25 : k < 0.26 ? 1.25 : 0.4;
      along = moving ? (k < 0.1 ? 0.3 : -0.7) : 0;
      ahead = 0.1; speed = 22;
    } else if (moving) {
      // poussée courte et franche, puis phase de vol pendant que l'autre bras revient
      if (p < 0.26) { along = 0.65 - p / 0.26 * 1.2; depth = 0.78; } else { along = -0.55 + (p - 0.26) / 0.74 * 1.2; depth = 0.36; }
      ahead = 0; speed = 30;
    }
    const target = camera.position.clone().addScaledVector(right, side * 0.24).addScaledVector(down, depth).addScaledVector(dir, along)
      .add(V(0, 0, -ahead).applyQuaternion(q));
    hand.local.lerp(target, 1 - Math.exp(-speed * dt));
  });
}

// --- Boucle --------------------------------------------------------------
const touched = [false, false];
let previous = 0;
function simulate(dt) {
  const carrier = fight.stuck ? null : cars.findCarrier(player);
  cars.update(players.time);
  tk.update(dt);
  hakariGestures(dt);
  makiGestures();
  cars.carry(player, carrier);
  physics.focus(player.head());
  if (fight.ko) fight.stepKO(dt); else if (fight.pinned) fight.stepPinned(dt); else player.step(dt);
  fight.update(dt);
  player.hands.forEach((h, i) => {
    if (vr && h.touching && !touched[i]) sources[i]?.gamepad?.hapticActuators?.[0]?.pulse?.(0.5, 40);
    touched[i] = h.touching;
  });
  if (player.lastHead.y < -15) { fight.wake(); respawn(); } // tombé de la ville
}
function loop(now, frame) {
  const dt = Math.min(0.05, Math.max(0.001, (now - previous) / 1000));
  previous = now;
  if (!vr) { readDesktop(dt); simulate(dt); }
  else if (frame && readXR(frame)) simulate(dt);
  rig.position.copy(player.origin);
  rig.rotation.y = player.yaw;
  handMeshes.forEach((mesh, i) => mesh.position.copy(player.hands[i].last));
  if (maki.inHand >= 0) handPose[maki.inHand].curl = [1, 1, 1]; // Maki : la main se ferme sur la poignée du sabre
  const [head, headQuat, hands, bodyQuat] = poseGorilla();
  // Maki va plus vite que les autres
  const fast = SPEEDS[maki.equipped ? 'turbo' : 'rapide'];
  player.maxJumpSpeed = fast.maxJumpSpeed; player.jumpMultiplier = fast.jumpMultiplier;
  players.weapon = maki.equipped ? maki.place : undefined;
  players.pin = fight.pinState();
  players.update(dt, head, headQuat, hands, bodyQuat, fight.state(), fight.score(), power.equipped ? 1 : tk.equipped ? (tk.active ? 3 : 2) : hakari.equipped ? 4 : maki.equipped ? 5 : undefined);
  gorilla?.wear(power.equipped ? 1 : tk.equipped ? 2 : hakari.equipped ? 3 : maki.equipped ? 4 : 0);
  hakari.update(dt, { hands });
  maki.update(dt, { head, headQuat, hands, gorilla });
  const psy = tk.active && tk.equipped ? [player.hands[1].last] : [];
  players.others.forEach(o => { if (o.gorilla && o.target.e === 3) psy.push(o.hands[1].position); });
  tk.draw(dt, psy);
  const strong = power.equipped && gorilla ? [gorilla] : [];
  players.others.forEach(o => { if (o.gorilla && o.target.e === 1) strong.push(o.gorilla); });
  effects.update(dt, strong, player.head());
  display.update(dt);
  destruction.update(dt, player.head());
  updateComputer(dt);
  voice.update();
  sky.position.copy(player.head());
  city.update(player.head());
  cars.draw(player.head());
  renderer.render(scene, camera);
}
respawn();
renderer.setAnimationLoop(loop);

// --- Bouton VR : visible seulement si un casque est disponible --------------
const button = document.getElementById('vr');
button.addEventListener('click', async () => {
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] });
    session.addEventListener('end', () => { vr = false; button.hidden = false; resize(); respawn(); });
    await renderer.xr.setSession(session);
    vrReady = false; vr = true; button.hidden = true; micButton.hidden = true;
    voice.resume();
    if (!voice.stream) display.say(['CHAT VOCAL DÉSACTIVÉ', 'Appuie sur la touche MICRO du PC pour l’activer']);
    if (session.supportedFrameRates?.includes?.(90)) session.updateTargetFrameRate(90).catch(() => {});
  } catch (error) {
    button.textContent = `VR impossible : ${error.message}`;
  }
});
async function checkVR() {
  button.hidden = vr || !await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
}
checkVR();
navigator.xr?.addEventListener?.('devicechange', checkVR);

window.turbo = { player, physics, city, hips, keys, look, readDesktop, simulate, respawn, scene, renderer, handPose, headRot, poseGorilla, players, fight, cars, display, destruction, power, effects, showFlash, tk, trees, hakari, maki, voice, listener, loop, computer, camera, get gorilla() { return gorilla; } }; // pour le débogage