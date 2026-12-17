// Le PC de la place : un écran et le clavier (clavier.glb) pour taper le code d'une salle.
// En VR on tape avec le bout du doigt ; sur ordinateur on vise une touche et on clique.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const POS = new THREE.Vector3(2.6, 0.325, 11), YAW = -0.72; // sur la place, tourné vers le départ
const DESK = 0.16, TILT = 0.35;      // bureau bas (le singe est petit), clavier penché vers le joueur
const KEY_TOP = 0.128, PRESS = 0.018; // dessus des touches et course, dans le repère du clavier
const CODE_MAX = 6, AIM_RANGE = 3;

export class Computer {
  // characters() : [{ name, color, power, on }] ; onChoose(i) : le message après avoir choisi
  // onEnter(code), onQuit() ; onOption(label) : le message à afficher, ou rien si l'option n'existe pas ; onKey(main) : une touche vient d'être enfoncée
  constructor(scene, physics, { onEnter, onQuit, onKey, onOption, characters, onChoose }) {
    Object.assign(this, { onEnter, onQuit, onKey, onOption, characters, onChoose, menu: null, mic: null, code: '', keys: [], message: '', status: { text: 'HORS LIGNE', color: '#9aa7b4', room: null, players: 0 } });
    this.root = new THREE.Group();
    this.root.position.copy(POS);
    this.root.rotation.y = YAW;
    scene.add(this.root);
    const dark = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.6 }), wood = new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.8 });
    const solid = (x, y, z, w, h, d, material, tilt = 0) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z);
      mesh.rotation.x = tilt;
      mesh.castShadow = mesh.receiveShadow = true;
      this.root.add(mesh);
      mesh.updateWorldMatrix(true, false);
      physics.addSolid({ type: 'box', pos: mesh.getWorldPosition(new THREE.Vector3()), quat: mesh.getWorldQuaternion(new THREE.Quaternion()), half: new THREE.Vector3(w / 2, h / 2, d / 2) });
    };
    const back = Math.sin(TILT) * 0.6; // hauteur gagnée à l'arrière du clavier
    solid(0, DESK / 2, 0, 2.3, DESK, 0.66, wood);
    solid(0, (DESK + back) / 2, -0.62, 2.3, DESK + back, 0.6, wood);
    solid(0, DESK + back / 2 - 0.05, -0.02, 2.2, 0.1, 0.6, dark, TILT); // le support penché
    solid(0, DESK + back + 0.07, -0.68, 0.16, 0.14, 0.12, dark);         // pied de l'écran
    solid(0, DESK + back + 0.58, -0.7, 1.66, 0.96, 0.07, dark);          // écran
    solid(1.45, 0.4, -0.5, 0.36, 0.8, 0.8, dark);                        // la tour du PC
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 0.01), new THREE.MeshBasicMaterial({ color: 0x9b5cff }));
    led.position.set(1.45, 0.62, -0.095);
    this.root.add(led);

    this.canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 576 });
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.8775), new THREE.MeshBasicMaterial({ map: this.texture, fog: false }));
    screen.position.set(0, DESK + back + 0.58, -0.664);
    this.root.add(screen);

    // repère du clavier : y = 0 sous le socle, la face du support
    this.board = new THREE.Group();
    this.board.rotation.x = TILT;
    this.board.position.set(0, DESK + back / 2 - 0.05, -0.02).add(new THREE.Vector3(0, 0.05, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), TILT));
    this.root.add(this.board);
    this.root.updateMatrixWorld(true);
    this.toBoard = this.board.matrixWorld.clone().invert();

    this.tips = [0, 1].map(() => {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      dot.visible = false;
      scene.add(dot);
      return { dot, ready: false, last: null };
    });
    this.aim = null;
    this.draw();
    document.fonts?.ready.then(() => this.draw());
  }

  async load(url) {
    const { scene: model } = await new GLTFLoader().loadAsync(url);
    model.position.x = -0.036; // le socle n'est pas centré sur son origine
    this.board.add(model);
    this.board.updateMatrixWorld(true);
    const parts = [];
    model.traverse(o => {
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
      if (!o.name.startsWith('key_') || o.parent.name.startsWith('key_')) return;
      const meshes = [];
      o.traverse(m => { if (m.isMesh) meshes.push(m); });
      if (o.name === 'key_OPTION_2') { this.arrows(o, meshes, parts); return; }
      const id = this.keys.length, box = new THREE.Box3();
      for (const m of meshes) {
        const geo = new THREE.BufferGeometry();
        for (const name of ['position', 'normal']) geo.setAttribute(name, m.geometry.attributes[name].clone());
        geo.setIndex(m.geometry.index.clone());
        geo.applyMatrix4(this.toBoard.clone().multiply(m.matrixWorld));
        const n = geo.attributes.position.count, { r, g, b } = m.material.color;
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Array.from({ length: n }, () => [r, g, b]).flat()), 3));
        geo.setAttribute('keyId', new THREE.BufferAttribute(new Float32Array(n).fill(id), 1));
        geo.computeBoundingBox();
        box.union(geo.boundingBox);
        parts.push(geo);
      }
      this.keys.push({ label: o.name.slice(4).replace('_', ' '), node: o, box, down: 0 });
    });
    this.keys.forEach(k => k.node.removeFromParent());
    // toutes les touches en un seul objet : une seule chose à dessiner, le shader enfonce chaque touche
    this.state = { value: new Float32Array(this.keys.length * 2) }; // [enfoncée, visée] par touche
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    material.onBeforeCompile = shader => {
      shader.uniforms.uKeys = this.state;
      shader.vertexShader = `attribute float keyId; uniform float uKeys[${this.keys.length * 2}];\n` + shader.vertexShader
        .replace('#include <color_vertex>', '#include <color_vertex>\nint k = int(keyId + 0.5) * 2; vColor.rgb = mix(vColor.rgb, vec3(0.35, 0.12, 0.8), 0.8 * max(uKeys[k], uKeys[k + 1]) * step(vColor.r, 0.5));')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed.y -= uKeys[int(keyId + 0.5) * 2] * ${PRESS};`);
    };
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.castShadow = mesh.receiveShadow = true;
    this.board.add(mesh);
  }

  // la touche OPTION 2 devient deux flèches, ◀ et ▶, pour le menu des personnages
  arrows(node, meshes, parts) {
    const cap = meshes.find(m => m.material.color.r < 0.5) ?? meshes[0], light = meshes.find(m => m !== cap)?.material.color ?? new THREE.Color(0xf9f9f9);
    const geo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) geo.setAttribute(name, cap.geometry.attributes[name].clone());
    geo.setIndex(cap.geometry.index.clone());
    geo.applyMatrix4(this.toBoard.clone().multiply(cap.matrixWorld));
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox, mid = (min.x + max.x) / 2, z = (min.z + max.z) / 2, width = (max.x - min.x - 0.016) / 2;
    const paint = (g, { r, g: gg, b }, id) => {
      const n = g.attributes.position.count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [r, gg, b][i % 3]), 3));
      g.setAttribute('keyId', new THREE.BufferAttribute(new Float32Array(n).fill(id), 1));
      return g;
    };
    for (const [k, label] of [[-1, 'GAUCHE'], [1, 'DROITE']]) {
      const id = this.keys.length, x = mid + k * (width / 2 + 0.008);
      const body = paint(geo.clone().translate(-mid, 0, 0).scale(width / (max.x - min.x), 1, 1).translate(x, 0, 0), cap.material.color, id);
      const shape = new THREE.Shape([new THREE.Vector2(k * 0.032, 0), new THREE.Vector2(-k * 0.018, 0.028), new THREE.Vector2(-k * 0.018, -0.028)]);
      const tip = new THREE.ExtrudeGeometry(shape, { depth: 0.004, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(x, max.y - 0.002, z);
      tip.deleteAttribute('uv'); tip.clearGroups();
      tip.setIndex(Array.from({ length: tip.attributes.position.count }, (_, i) => i));
      parts.push(body, paint(tip, light, id));
      body.computeBoundingBox();
      this.keys.push({ label, node, box: body.boundingBox.clone(), down: 0 });
    }
  }

  keyAt(x, z, margin = 0.008) {
    return this.keys.find(({ box }) => x > box.min.x - margin && x < box.max.x + margin && z > box.min.z - margin && z < box.max.z + margin) ?? null;
  }

  // fingertips : le bout du doigt de chaque main, en monde
  updateHands(fingertips) {
    fingertips.forEach((world, i) => {
      const tip = this.tips[i], p = world.clone().applyMatrix4(this.toBoard), last = tip.last;
      const near = Math.abs(p.x) < 1.3 && Math.abs(p.z) < 0.6 && p.y > -0.2 && p.y < 0.6;
      tip.dot.visible = near;
      tip.dot.position.copy(world);
      tip.last = p;
      if (!near) { tip.ready = false; return; }
      if (p.y > KEY_TOP + 0.012) { tip.ready = true; return; }
      if (!tip.ready) return; // il faut relever le doigt entre deux touches
      tip.ready = false;
      // l'endroit exact où le doigt a traversé le dessus des touches
      const t = last && last.y > KEY_TOP ? THREE.MathUtils.clamp((last.y - KEY_TOP) / (last.y - p.y), 0, 1) : 1;
      const hit = last ? last.clone().lerp(p, t) : p, key = this.keyAt(hit.x, hit.z);
      if (key) this.press(key, i);
    });
  }

  hideHands() { this.tips.forEach(t => { t.dot.visible = false; t.ready = false; t.last = null; }); }

  // souris : la touche au centre de l'écran (origin, direction en monde)
  updateAim(origin, direction) {
    this.aim = null;
    if (!origin || origin.distanceTo(POS) > AIM_RANGE) return;
    const o = origin.clone().applyMatrix4(this.toBoard), d = direction.clone().transformDirection(this.toBoard);
    if (d.y > -0.01 || o.y < KEY_TOP) return;
    const t = (o.y - KEY_TOP) / -d.y;
    this.aim = this.keyAt(o.x + d.x * t, o.z + d.z * t);
  }
  pressAim() { if (this.aim) this.press(this.aim, -1); return !!this.aim; }

  press(key, hand) {
    key.down = 1;
    this.message = '';
    const { label } = key;
    const list = this.characters?.() ?? [];
    if (label === 'OPTION 1') this.menu = this.menu === null ? Math.max(0, list.findIndex(c => c.on)) : null; // ouvre ou ferme le menu
    else if (label === 'GAUCHE' || label === 'DROITE') {
      if (this.menu === null) this.message = 'APPUIE SUR OPTION 1 POUR CHOISIR UN PERSONNAGE';
      else this.menu = (this.menu + (label === 'DROITE' ? 1 : list.length - 1)) % list.length;
    } else if (label === 'ENTREE' && this.menu !== null) { this.message = this.onChoose(this.menu); this.menu = null; }
    else if (label === 'ENTREE') {
      if (this.code) this.onEnter(this.code); else this.message = 'TAPE D’ABORD UN CODE';
    } else if (label === 'DELETE') this.code = this.code.slice(0, -1);
    else if (label === 'QUIT') { this.code = ''; this.onQuit(); }
    else if (label.length === 1) {
      this.menu = null;
      if (this.code.length < CODE_MAX) this.code += label; else this.message = `${CODE_MAX} CARACTÈRES MAXIMUM`;
    } else this.message = this.onOption?.(label) ?? `${label} : PAS ENCORE DISPONIBLE`;
    this.onKey?.(hand);
    this.draw();
  }

  setStatus(status) {
    if (JSON.stringify(status) === JSON.stringify(this.status)) return;
    this.status = status;
    this.draw();
  }

  update(dt) {
    if (!this.state) return;
    this.keys.forEach((k, i) => {
      k.down = Math.max(0, k.down - dt * 5);
      this.state.value[i * 2] = Math.min(1, k.down * 2);
      this.state.value[i * 2 + 1] = k === this.aim ? 0.7 : 0;
    });
  }

  draw() {
    const g = this.canvas.getContext('2d'), { text, color, room, players } = this.status;
    const write = (s, y, size, fill, weight = 700) => { g.fillStyle = fill; g.font = `${weight} ${size}px system-ui, sans-serif`; g.fillText(s, 512, y); };
    g.fillStyle = '#12101c'; g.fillRect(0, 0, 1024, 576);
    g.fillStyle = '#9b5cff'; g.fillRect(0, 0, 1024, 10);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (this.menu !== null) { this.drawMenu(g, write); this.texture.needsUpdate = true; return; }
    write('MONKEY KAISEN', 66, 48, '#ffffff', 800);
    write(room ? 'Tape un autre code pour changer de salle' : 'Tape un code, puis ENTRÉE', 122, 32, '#b9b4cc', 500);
    const w = 108, gap = 16, x0 = 512 - (CODE_MAX * w + (CODE_MAX - 1) * gap) / 2;
    for (let i = 0; i < CODE_MAX; i++) {
      const x = x0 + i * (w + gap), next = i === this.code.length;
      g.fillStyle = '#211d33'; g.fillRect(x, 172, w, 132);
      g.lineWidth = 5; g.strokeStyle = next ? '#9b5cff' : '#3b3558'; g.strokeRect(x, 172, w, 132);
      if (this.code[i]) { g.fillStyle = '#ffffff'; g.font = '800 88px system-ui, sans-serif'; g.fillText(this.code[i], x + w / 2, 242); }
    }
    write(this.message || text, 366, 38, this.message ? '#ffc078' : color);
    if (room) {
      write(`SALLE ${room}`, 432, 46, '#ffffff', 800);
      write(players > 1 ? `${players} joueurs ensemble` : 'Tu es seul : donne ce code à un ami', 486, 32, '#b9b4cc', 500);
    } else write('Le même code = le même serveur', 446, 32, '#b9b4cc', 500);
    write('DELETE : effacer     QUIT : quitter la salle     OPTION 1 : personnages', 542, 26, '#857fa0', 500);
    this.drawMic(g);
    this.texture.needsUpdate = true;
  }

  setMic(mic) { this.mic = mic; this.draw(); }

  drawMic(g) { // l'état du micro, en haut à droite, au-dessus du titre
    if (!this.mic) return;
    g.textAlign = 'right'; g.fillStyle = this.mic.color; g.font = '700 19px system-ui, sans-serif';
    g.fillText(this.mic.text, 1008, 25);
    g.textAlign = 'center';
  }

  // le menu des personnages : trois cartes, celle choisie avec les flèches est encadrée
  drawMenu(g, write) {
    const list = this.characters(), w = 214, gap = 20, x0 = 512 - (list.length * w + (list.length - 1) * gap) / 2;
    write('CHOISIS TON PERSONNAGE', 66, 44, '#ffffff', 800);
    list.forEach((c, i) => {
      const x = x0 + i * (w + gap), chosen = i === this.menu, top = chosen ? 104 : 116, cx = x + w / 2;
      g.fillStyle = chosen ? '#2c2645' : '#1b1829'; g.fillRect(x, top, w, 300);
      g.lineWidth = chosen ? 8 : 4; g.strokeStyle = chosen ? c.color : '#3b3558'; g.strokeRect(x, top, w, 300);
      // une petite tête de singe avec les cheveux du personnage
      g.fillStyle = '#4a3326'; g.beginPath(); g.arc(cx, top + 108, 56, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c9a185'; g.beginPath(); g.ellipse(cx, top + 124, 36, 28, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1a1210'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * 16, top + 112, 6, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = c.hair; g.beginPath(); g.ellipse(cx, top + 70, 62, c.tall ?? 30, 0, Math.PI, Math.PI * 2); g.fill();
      if (c.tail) { g.beginPath(); g.ellipse(cx + 58, top + 70, 16, 36, 0.5, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#1a1210'; g.lineWidth = 3; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * 16, top + 112, 12, 0, Math.PI * 2); g.stroke(); } }
      if (c.crest) { g.beginPath(); g.ellipse(cx + 6, top + 44, 40, 26, -0.25, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#ffffff'; g.font = '800 38px system-ui, sans-serif'; g.fillText(c.name, cx, top + 206);
      g.fillStyle = '#b9b4cc'; g.font = '500 24px system-ui, sans-serif'; g.fillText(c.power, cx, top + 246);
      if (c.on) { g.fillStyle = '#69db7c'; g.font = '800 24px system-ui, sans-serif'; g.fillText('✔ ÉQUIPÉ', cx, top + 280); }
    });
    // les flèches de chaque côté
    g.fillStyle = '#9b5cff';
    for (const k of [-1, 1]) { const x = 512 + k * 498; g.beginPath(); g.moveTo(x, 260); g.lineTo(x - k * 26, 232); g.lineTo(x - k * 26, 288); g.fill(); }
    write(this.message || '◀ ▶ : choisir      ENTRÉE : équiper ou enlever      OPTION 1 : fermer', 462, 28, this.message ? '#ffc078' : '#d8d3ea', 600);
    write('On ne peut avoir qu’un seul personnage à la fois', 512, 24, '#857fa0', 500);
    this.drawMic(g);
  }
}
