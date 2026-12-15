import * as THREE from 'three';
import { GorillaPlayer, SPEEDS } from './locomotion.js';
import { buildWorld, SPAWN } from './world.js';

const $ = id => document.getElementById(id);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const store = {
  get: k => { try { return localStorage.getItem('turbo-gorille:' + k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem('turbo-gorille:' + k, v); } catch { /* navigation privée */ } },
};

// --- Rendu ---------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false; // décor fixe : ombres calculées une seule fois
renderer.shadowMap.needsUpdate = true;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 400);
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

const { physics, bananas: bananaSpots } = buildWorld(scene);
const player = new GorillaPlayer(physics);

// --- Mains et bras -------------------------------------------------------
const fur = new THREE.MeshLambertMaterial({ color: 0x3b2a2a });
const skin = new THREE.MeshLambertMaterial({ color: 0x8a6256 });
const handMeshes = [0, 1].map(i => {
  const g = new THREE.Group(), side = i ? 1 : -1;
  const part = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  part(new THREE.SphereGeometry(0.05, 14, 10), skin, 0, 0, 0).scale.set(1, 0.65, 1.1);
  part(new THREE.SphereGeometry(0.047, 14, 10), fur, 0, 0.012, 0.02).scale.set(1.05, 0.7, 1.1);
  for (let f = 0; f < 4; f++) part(new THREE.CapsuleGeometry(0.012, 0.045, 3, 8), skin, (f - 1.5) * 0.023, 0, -0.068).rotation.x = Math.PI / 2;
  const thumb = part(new THREE.CapsuleGeometry(0.013, 0.035, 3, 8), skin, -side * 0.052, 0, -0.018);
  thumb.rotation.set(Math.PI / 2, 0, side * 0.7);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 1, 10), fur);
  scene.add(g, arm);
  return { group: g, arm };
});
const handQuats = [new THREE.Quaternion(), new THREE.Quaternion()];

// --- Bananes -------------------------------------------------------------
const bananaGeo = new THREE.TorusGeometry(0.28, 0.085, 10, 14, 2.3);
{ // extrémités affinées
  const p = bananaGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getY(i), p.getX(i)), k = Math.sin(Math.PI * THREE.MathUtils.clamp(a / 2.3, 0, 1)) ** 0.5 * 0.8 + 0.2;
    const cx = Math.cos(a) * 0.28, cy = Math.sin(a) * 0.28;
    p.setXYZ(i, cx + (p.getX(i) - cx) * k, cy + (p.getY(i) - cy) * k - 0.15, p.getZ(i) * k);
  }
  bananaGeo.computeVertexNormals();
}
const bananaMat = new THREE.MeshLambertMaterial({ color: 0xffd21f, emissive: 0xb87700, emissiveIntensity: 0.75 });
const bananas = bananaSpots.map(pos => {
  const mesh = new THREE.Mesh(bananaGeo, bananaMat);
  mesh.position.copy(pos);
  scene.add(mesh);
  return { mesh, pos, taken: false };
});

// --- Panneaux de texte en VR --------------------------------------------
function makePanel(w, h, pxW, pxH) {
  const canvas = Object.assign(document.createElement('canvas'), { width: pxW, height: pxH });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: texture, fog: false, side: THREE.DoubleSide }));
  scene.add(mesh);
  return { mesh, draw(fn) { fn(canvas.getContext('2d'), pxW, pxH); texture.needsUpdate = true; } };
}
const board = makePanel(3.6, 2.25, 1024, 640);
board.mesh.position.set(-3.6, 1.6, 21.2);
board.mesh.rotation.y = 0.65;
const FONT = '"Lilita One", "Arial Black", sans-serif';
function drawBoard() {
  board.draw((c, w, h) => {
    c.fillStyle = '#12392f'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd21f'; c.font = `88px ${FONT}`; c.fillText('Turbo Gorille', 56, 118);
    c.fillStyle = '#fff6e0'; c.font = '600 40px Rubik, Arial, sans-serif';
    ['Pousse le sol avec tes mains pour courir.', 'Frappe fort et vite pour sauter loin.', 'Attrape les murs pour grimper.', `Ramasse les ${bananas.length} bananes !`]
      .forEach((t, i) => c.fillText(t, 56, 210 + i * 62));
    c.fillStyle = '#a5ecff';
    ['A / X : recommencer la course', 'B / Y : changer de vitesse', 'Stick droit : tourner'].forEach((t, i) => c.fillText(t, 56, 480 + i * 54));
  });
}
drawBoard();
document.fonts?.load(`40px ${FONT}`).then(drawBoard, () => {});
const wrist = makePanel(0.2, 0.1, 384, 192);

// --- Son -----------------------------------------------------------------
let audio, noise, windGain;
function startAudio() {
  if (audio) { audio.resume(); return; }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio = new Ctx();
  noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const wind = audio.createBufferSource(), filter = audio.createBiquadFilter();
  windGain = audio.createGain();
  wind.buffer = noise; wind.loop = true; filter.type = 'bandpass'; filter.frequency.value = 520; windGain.gain.value = 0;
  wind.connect(filter).connect(windGain).connect(audio.destination);
  wind.start();
}
function thump(strength, hand) {
  if (!audio) return;
  const t = audio.currentTime, src = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain(), pan = audio.createStereoPanner();
  src.buffer = noise; f.type = 'lowpass'; f.frequency.value = 280 + strength * 500;
  g.gain.setValueAtTime(0.2 + strength * 0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
  pan.pan.value = hand ? 0.5 : -0.5;
  src.connect(f).connect(g).connect(pan).connect(audio.destination);
  src.start(t, Math.random() * 0.8, 0.12);
}
function chime(notes) {
  if (!audio) return;
  notes.forEach((hz, i) => {
    const t = audio.currentTime + i * 0.07, o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle'; o.frequency.value = hz;
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.24);
  });
}

// --- Partie --------------------------------------------------------------
const game = { mode: 'menu', time: 0, running: false, done: false, count: 0, speed: SPEEDS[store.get('speed')] ? store.get('speed') : 'rapide' };
const format = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const best = () => parseFloat(store.get('best-' + game.speed)) || null;

function setSpeed(name) {
  game.speed = name;
  player.maxJumpSpeed = SPEEDS[name].maxJumpSpeed;
  player.jumpMultiplier = SPEEDS[name].jumpMultiplier;
  store.set('speed', name);
  document.querySelectorAll('input[name=speed]').forEach(r => { r.checked = r.value === name; });
  restart();
}
function restart() {
  Object.assign(game, { time: 0, running: false, done: false, count: 0 });
  bananas.forEach(b => { b.taken = false; b.mesh.visible = true; });
  // en VR, on se place face au temple quelle que soit l'orientation réelle de la tête
  const lookYaw = game.mode === 'vr' ? headYaw : 0;
  look.yaw = look.pitch = 0;
  player.teleport(SPAWN, game.mode === 'vr' ? -lookYaw : 0);
  drawHud();
}
function nextSpeed() {
  const names = Object.keys(SPEEDS);
  setSpeed(names[(names.indexOf(game.speed) + 1) % names.length]);
  chime([440, 660]);
}
function collect() {
  const points = [player.lastHead, player.hands[0].last, player.hands[1].last];
  for (const b of bananas) {
    if (b.taken || !points.some(p => p.distanceTo(b.pos) < 0.6)) continue;
    b.taken = true; b.mesh.visible = false; game.count++;
    if (game.count === bananas.length) {
      game.running = false; game.done = true;
      const record = best();
      if (!record || game.time < record) store.set('best-' + game.speed, game.time);
      chime([523, 659, 784, 1047, 1319]);
    } else chime([660, 990]);
  }
}
let hudText = '';
function drawHud() {
  const record = best();
  const line1 = `${game.count} / ${bananas.length}`, line2 = format(game.time);
  const line3 = game.done ? 'Course finie !' : `${SPEEDS[game.speed].label}${record ? ` · record ${format(record)}` : ''}`;
  const text = line1 + line2 + line3;
  if (text === hudText) return;
  hudText = text;
  $('count').textContent = line1; $('time').textContent = line2; $('info').textContent = line3;
  if (game.mode === 'desktop') return;
  wrist.draw((c, w, h) => {
    c.fillStyle = '#12392f'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd21f'; c.font = `70px ${FONT}`; c.textAlign = 'left'; c.fillText(line1, 20, 78);
    c.fillStyle = '#fff6e0'; c.font = `56px ${FONT}`; c.textAlign = 'right'; c.fillText(line2, w - 20, 76);
    c.textAlign = 'left'; c.font = '600 30px Rubik, Arial, sans-serif'; c.fillText(line3, 20, 146, w - 40);
  });
}

// --- Entrées VR ----------------------------------------------------------
let headYaw = 0, vrReady = false, snapReady = true;
const pressed = {};
const sources = [null, null];
const tmpQ = new THREE.Quaternion();
function readXR(frame) {
  const space = renderer.xr.getReferenceSpace(), pose = space && frame.getViewerPose(space);
  if (!pose) return false;
  const { position: p, orientation: o } = pose.transform;
  const head = V(p.x, p.y, p.z);
  const ahead = V(0, 0, -1).applyQuaternion(tmpQ.set(o.x, o.y, o.z, o.w));
  headYaw = Math.atan2(-ahead.x, -ahead.z);
  // recentrage du casque : on garde la même place dans le monde
  if (vrReady && head.distanceTo(player.headLocal) > 1) {
    const world = player.head();
    player.headLocal.copy(head);
    player.teleport(world);
  }
  player.headLocal.copy(head);

  for (const source of renderer.xr.getSession().inputSources) {
    const i = source.handedness === 'left' ? 0 : source.handedness === 'right' ? 1 : -1;
    if (i < 0) continue;
    sources[i] = source;
    const hp = frame.getPose(source.gripSpace || source.targetRaySpace, space);
    if (hp) {
      const { position: a, orientation: b } = hp.transform;
      player.hands[i].local.set(a.x, a.y, a.z);
      handQuats[i].set(b.x, b.y, b.z, b.w);
    }
    const pad = source.gamepad;
    if (!pad) continue;
    const click = (button, action) => {
      const key = i + '-' + button, down = !!pad.buttons[button]?.pressed;
      if (down && !pressed[key] && vrReady) action();
      pressed[key] = down;
    };
    click(4, restart);
    click(5, nextSpeed);
    if (i === 1) {
      const x = pad.axes[2] ?? pad.axes[0] ?? 0;
      if (Math.abs(x) > 0.7 && snapReady) { player.turn(-Math.sign(x) * Math.PI / 6); snapReady = false; }
      else if (Math.abs(x) < 0.3) snapReady = true;
    }
  }
  if (!vrReady) { vrReady = true; restart(); }
  return true;
}
function pulse(i, strength) {
  sources[i]?.gamepad?.hapticActuators?.[0]?.pulse?.(Math.min(1, 0.25 + strength * 0.6), 45);
}

// --- Entrées clavier + souris : des bras simulés, même physique -----------
const keys = new Set(), look = { yaw: 0, pitch: 0 };
let stroke = 0, jump = 0;
addEventListener('keydown', e => {
  if (game.mode !== 'desktop') return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'KeyR') restart();
  if (e.code === 'KeyV') nextSpeed();
  if (e.code === 'Space' && jump <= 0) jump = 0.34;
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== renderer.domElement) return;
  look.yaw -= e.movementX * 0.0024;
  look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * 0.0024, -1.5, 1.5);
});
renderer.domElement.addEventListener('click', () => { if (game.mode === 'desktop') lockPointer(); });
function lockPointer() { try { renderer.domElement.requestPointerLock()?.catch?.(() => {}); } catch { /* refusé */ } }

function readDesktop(dt) {
  camera.position.set(0, 1.6, 0);
  camera.rotation.set(look.pitch, look.yaw, 0);
  player.headLocal.copy(camera.position);
  const on = (...codes) => codes.some(c => keys.has(c)) ? 1 : 0;
  const mx = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft'), mz = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown');
  const q = camera.quaternion;
  const down = V(0, -1, 0).applyQuaternion(q), right = V(1, 0, 0).applyQuaternion(q);
  const dir = V(mx, 0, -mz).applyQuaternion(q);
  const moving = dir.lengthSq() > 0;
  if (moving) { dir.normalize(); stroke += dt / 0.62; } else stroke = 0;
  jump = Math.max(0, jump - dt);
  // aide au clavier : regard vers le haut face à un mur = on reste plaqué et on tire vers le bas
  const wall = moving && mz > 0 && jump <= 0 && look.pitch > 0.5 ? physics.rayCast(player.head(), V(down.x, 0, down.z), 0.8) : null;
  if (wall) player.velocity.addScaledVector(wall.normal, -2.5 - player.velocity.dot(wall.normal));
  for (let i = 0; i < 2; i++) {
    let along = 0, depth = 0.34, ahead = 0.34, speed = 14;
    if (jump > 0) {
      const k = 0.34 - jump; // armer, puis frapper
      depth = k < 0.1 ? 0.25 : k < 0.26 ? 1.25 : 0.4;
      along = moving ? (k < 0.1 ? 0.3 : -0.7) : 0;
      ahead = 0.1; speed = 22;
    } else if (moving) {
      const p = (stroke + i * 0.5) % 1;
      // poussée courte et franche, puis phase de vol pendant que l'autre bras revient
      if (p < 0.26) { along = 0.65 - p / 0.26 * 1.2; depth = 0.78; } else { along = -0.55 + (p - 0.26) / 0.74 * 1.2; depth = 0.36; }
      ahead = 0; speed = 30;
    }
    if (wall) {
      const p = (stroke + i * 0.5) % 1, pull = p < 0.5;
      const reach = pull ? 0.5 - p * 1.4 : -0.2 + (p - 0.5) * 1.4;
      const grip = camera.position.clone().addScaledVector(right, i ? 0.22 : -0.22).addScaledVector(wall.normal, -(pull ? Math.min(wall.distance - 0.02, 0.36) : wall.distance * 0.4));
      grip.y += reach;
      player.hands[i].local.lerp(grip, 1 - Math.exp(-30 * dt));
      handQuats[i].copy(q);
      continue;
    }
    const target = camera.position.clone().addScaledVector(right, i ? 0.24 : -0.24).addScaledVector(down, depth).addScaledVector(dir, along);
    target.add(V(0, 0, -ahead).applyQuaternion(q));
    player.hands[i].local.lerp(target, 1 - Math.exp(-speed * dt));
    handQuats[i].copy(q);
  }
}

// --- Boucle --------------------------------------------------------------
const wasTouching = [false, false], shoulder = V(), dirVec = V();
let previous = 0, frames = 0;
function drawPlayer() {
  rig.position.copy(player.origin);
  rig.rotation.y = player.yaw;
  const visible = game.mode !== 'menu', head = player.head();
  const facing = player.yaw + (game.mode === 'vr' ? headYaw : look.yaw);
  handMeshes.forEach(({ group, arm }, i) => {
    group.visible = arm.visible = visible;
    group.position.copy(player.hands[i].last);
    group.quaternion.setFromAxisAngle(UP, player.yaw).multiply(handQuats[i]);
    shoulder.set(i ? 0.17 : -0.17, -0.24, 0.05).applyAxisAngle(UP, facing).add(head);
    dirVec.copy(group.position).sub(shoulder);
    const length = Math.max(0.01, dirVec.length());
    arm.position.copy(shoulder).addScaledVector(dirVec, 0.5);
    arm.scale.set(1, length, 1);
    arm.quaternion.setFromUnitVectors(UP, dirVec.divideScalar(length));
  });
  wrist.mesh.visible = game.mode === 'vr';
  board.mesh.visible = visible;
  wrist.mesh.position.copy(player.hands[0].last);
  wrist.mesh.position.y += 0.14;
  wrist.mesh.lookAt(head);
}
function simulate(dt) {
  const impact = player.velocity.length();
  player.step(dt);
  player.hands.forEach((h, i) => {
    if (h.touching && !wasTouching[i]) {
      const s = Math.min(1, Math.max(impact, player.velocity.length()) / 10);
      thump(s, i); pulse(i, s);
      if (!game.done) game.running = true;
    }
    wasTouching[i] = h.touching;
  });
  if (game.running) game.time += dt;
  collect();
  if (player.origin.y < -30 || player.lastHead.y < -5) player.teleport(SPAWN);
}
function loop(now, frame) {
  const dt = Math.min(0.05, Math.max(0.001, (now - previous) / 1000));
  previous = now;
  if (game.mode === 'vr') {
    if (frame && renderer.xr.isPresenting && readXR(frame)) simulate(dt);
  } else if (game.mode === 'desktop') {
    readDesktop(dt);
    simulate(dt);
  }
  drawPlayer();
  if (game.mode === 'menu') {
    const a = Math.sin(now * 0.00008) * 0.3 - 0.35;
    rig.position.set(0, 0, 0); rig.rotation.y = 0;
    camera.position.set(Math.sin(a) * 29, 13.5, Math.cos(a) * 29);
    camera.lookAt(0, 5, 0);
  }
  bananas.forEach((b, i) => { b.mesh.rotation.y = now * 0.002 + i; b.mesh.position.y = b.pos.y + Math.sin(now * 0.003 + i) * 0.08; });
  if (windGain) windGain.gain.value = game.mode === 'menu' ? 0 : Math.min(0.16, player.velocity.length() ** 2 * 0.0009);
  if (frames++ % 6 === 0) drawHud();
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(loop);

// --- Menu ----------------------------------------------------------------
function setMode(mode) {
  game.mode = mode;
  document.body.dataset.mode = mode;
  camera.fov = mode === 'desktop' ? 85 : 75;
  resize();
  hudText = '';
}
document.querySelectorAll('input[name=speed]').forEach(r => r.addEventListener('change', () => setSpeed(r.value)));
$('keyboard').addEventListener('click', () => { startAudio(); setMode('desktop'); restart(); lockPointer(); });
$('quit').addEventListener('click', () => { document.exitPointerLock?.(); setMode('menu'); });

const vrButton = $('vr');
vrButton.addEventListener('click', async () => {
  startAudio();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] });
    vrReady = false;
    session.addEventListener('end', () => { setMode('menu'); camera.rotation.set(0, 0, 0); });
    await renderer.xr.setSession(session);
    setMode('vr');
    const rates = session.supportedFrameRates;
    if (rates?.includes?.(90)) session.updateTargetFrameRate(90).catch(() => {});
  } catch (error) {
    $('status').textContent = `Impossible de lancer la VR : ${error.message}`;
  }
});
async function checkVR() {
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  vrButton.disabled = !ok;
  $('status').textContent = ok ? 'Casque prêt. Joue dans un espace dégagé.'
    : !isSecureContext ? 'La VR demande une adresse en https.' : 'Aucun casque VR détecté ici. Ouvre cette page dans le navigateur de ton casque.';
}
checkVR();
navigator.xr?.addEventListener?.('devicechange', checkVR);

setMode('menu');
setSpeed(game.speed);
window.turbo = { player, game, bananas, physics, keys, look, readDesktop, simulate, setMode, restart, setSpeed, loop }; // pour le débogage
