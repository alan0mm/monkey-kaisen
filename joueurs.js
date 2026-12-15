// Les autres joueurs : chacun envoie sa tête et ses mains 20 fois par seconde, on dessine un singe pour chacun.
import * as THREE from 'three';
import { createNet } from './net.js';

const SEND_EVERY = 50, TIMEOUT = 6000, MAX_PLAYERS = 8, LIMIT = 400;
const now = () => performance.now();
const numbers = (a, n, max) => Array.isArray(a) && a.length === n && a.every(x => Number.isFinite(x) && Math.abs(x) <= max);
const round = (o, k = 1000) => o.toArray().map(x => Math.round(x * k) / k);

// une pose bien faite : { h: tête, q: rotation, m: [[position, rotation, doigts] x 2] }
const validPose = m => numbers(m.h, 3, LIMIT) && numbers(m.q, 4, 1.01) && Array.isArray(m.m) && m.m.length === 2
  && m.m.every(x => Array.isArray(x) && numbers(x[0], 3, LIMIT) && numbers(x[1], 4, 1.01) && numbers(x[2], 3, 1));

export class Players {
  // makeGorilla() : un nouveau singe (ou null s'il n'est pas encore chargé) ; onStatus() : l'état a changé
  constructor(scene, { makeGorilla, onStatus }) {
    Object.assign(this, { scene, makeGorilla, onStatus, others: new Map(), full: false, pose: null, sent: 0 });
    this.net = createNet({
      onMessage: m => this.receive(m),
      onStatus: s => { if (s !== 'connecté') this.clear(); this.onStatus?.(); },
      onPeerJoin: id => {
        if (this.net.conns.size < MAX_PLAYERS) return;
        this.net.sendTo(id, { t: 'full' });
        setTimeout(() => this.net.kick(id), 1000);
      },
      onPeerLeave: id => { this.drop(id); this.net.send({ t: 'bye', id }); },
      allow: (m, id) => m.t === 'p' && validPose(m) && [...this.net.conns.keys()].indexOf(id) < MAX_PLAYERS - 1,
    });
    // onglet caché ou casque posé : le jeu ne tourne plus, mais on reste dans la salle
    setInterval(() => { if (now() - this.sent > 900) this.send(); }, 1000);
    addEventListener('pagehide', () => this.net.leave());
  }

  get online() { return this.net.online(); }
  get count() { return this.others.size + 1; }

  join(code) { this.full = false; this.net.join(code); }
  leave() { this.full = false; this.net.leave(); }

  receive(m) {
    if (m.t === 'full' && !this.net.isHost) { this.net.leave(); this.full = true; this.onStatus?.(); return; }
    if (m.t === 'bye' && !this.net.isHost) { this.drop(m.id); return; }
    if (m.t !== 'p' || typeof m.from !== 'string' || m.from === this.net.myId || !validPose(m)) return;
    let o = this.others.get(m.from);
    if (!o) {
      if (this.others.size >= MAX_PLAYERS) return;
      o = { gorilla: null, fresh: true, head: new THREE.Vector3(), quat: new THREE.Quaternion(),
        hands: [0, 1].map(() => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), curl: [0, 0, 0] })) };
      this.others.set(m.from, o);
      this.onStatus?.();
    }
    o.target = m; o.time = now();
  }

  drop(id) {
    const o = this.others.get(id);
    if (!o) return;
    o.gorilla?.dispose();
    this.others.delete(id);
    this.onStatus?.();
  }
  clear() { [...this.others.keys()].forEach(id => this.drop(id)); }

  send() {
    this.sent = now();
    if (this.pose && this.online) this.net.send({ t: 'p', ...this.pose });
  }

  // à chaque image : head, headQuat et hands comme pour Gorilla.pose
  update(dt, head, headQuat, hands) {
    this.pose = { h: round(head), q: round(headQuat), m: hands.map(h => [round(h.position), round(h.quaternion), h.curl.map(c => Math.round(c * 100) / 100)]) };
    if (now() - this.sent >= SEND_EVERY) this.send();
    const k = 1 - Math.exp(-18 * dt);
    this.others.forEach((o, id) => {
      if (now() - o.time > TIMEOUT) { this.drop(id); return; }
      if (!o.gorilla) {
        o.gorilla = this.makeGorilla();
        if (!o.gorilla) return;
        this.scene.add(o.gorilla.root);
      }
      const { h, q, m } = o.target, target = new THREE.Vector3(...h), a = o.fresh || o.head.distanceTo(target) > 5 ? 1 : k; // arrivée ou retour au départ : tout de suite
      o.fresh = false;
      o.head.lerp(target, a);
      o.quat.slerp(new THREE.Quaternion(...q).normalize(), a);
      m.forEach(([p, r, c], i) => {
        o.hands[i].position.lerp(new THREE.Vector3(...p), a);
        o.hands[i].quaternion.slerp(new THREE.Quaternion(...r).normalize(), a);
        o.hands[i].curl = o.hands[i].curl.map((x, j) => x + (c[j] - x) * a);
      });
      o.gorilla.pose(o.head, o.quat, o.hands);
    });
  }
}
