// Les autres joueurs : chacun envoie sa tête et ses mains 20 fois par seconde, on dessine un singe pour chacun.
import * as THREE from 'three';
import { createNet } from './net.js';
import { grabPoints } from './ragdoll.js?v=4';
import { Destruction } from './destruction.js?v=2';

const SEND_EVERY = 50, TIMEOUT = 6000, MAX_PLAYERS = 8, LIMIT = 400;
const now = () => performance.now();
const numbers = (a, n, max) => Array.isArray(a) && a.length === n && a.every(x => Number.isFinite(x) && Math.abs(x) <= max);
const round = (o, k = 1000) => o.toArray().map(x => Math.round(x * k) / k);

// une pose bien faite : { h: tête, q: rotation, m: [[position, rotation, doigts] x 2] }
// et pour un joueur K.O. : { b: rotation du corps, k: [qui le tient, par quelle main, par quel endroit] }
const index = (x, n) => Number.isInteger(x) && x >= 0 && x < n;
const isId = x => typeof x === 'string' && x.length < 100;
const validKO = m => m.k === undefined ? m.b === undefined
  : numbers(m.b, 4, 1.01) && Array.isArray(m.k) && (m.k.length === 3 || (m.k.length === 4 && m.k[3] === 1)) && isId(m.k[0]) && index(m.k[1], 2) && index(m.k[2], 5);
// { s: [coups reçus, vies], c: l'heure de l'hôte, e: le personnage équipé, v: le micro est allumé } : facultatifs
const validExtra = m => (m.s === undefined || (Array.isArray(m.s) && m.s.length === 2 && m.s.every(x => index(x, 20))))
  && (m.e === undefined || index(m.e, 6) && (m.w === undefined || index(m.w, 4))) && (m.v === undefined || m.v === 1) && (m.c === undefined || (Number.isFinite(m.c) && Math.abs(m.c) < 1e11))
  && (m.j === undefined || (Array.isArray(m.j) && m.j.length === 5 && isId(m.j[0]) && Number.isFinite(m.j[1]) && m.j[1] >= 0 && m.j[1] <= 1.2 && numbers(m.j.slice(2), 3, 1)));
// j : planté par le sabre de Maki [par qui, où sur la lame, écart de la tête]
const validPose = m => validKO(m) && validExtra(m) && numbers(m.h, 3, LIMIT) && numbers(m.q, 4, 1.01) && Array.isArray(m.m) && m.m.length === 2
  && m.m.every(x => Array.isArray(x) && numbers(x[0], 3, LIMIT) && numbers(x[1], 4, 1.01) && numbers(x[2], 3, 1));

// les messages de bagarre, pour un seul joueur (to) : coup (f, p : un éclair noir, et où), prise, lâcher
const validEvent = m => isId(m.to) && (m.t === 'hit' ? numbers(m.d, 3, 10) && (m.f === undefined || (m.f === 1 && numbers(m.p, 3, LIMIT))) : m.t === 'psy' ? index(m.k, 2) && index(m.i, 2) && numbers(m.d, 3, 20) : m.t === 'grab' ? index(m.i, 2) && index(m.p, 5) : m.t === 'drop' && numbers(m.v, 3, 20));

// la destruction : un mur vient de casser (tout le monde), ou tous les trous de la salle (de l'hôte, à l'arrivée)
const validBoom = m => m.t === 'boom' && Destruction.valid(m);
// la télékinésie : un objet (voiture, arbre) bouge ; s : 1 tenu, 2 lancé, 3 posé
const validTk = m => m.t === 'tk' && index(m.o, 256) && numbers(m.p, 3, LIMIT) && numbers(m.q, 4, 1.01) && Number.isInteger(m.s) && m.s >= 1 && m.s <= 3;
// Hakari : 0 une boule part (p, d), 1 elle touche quelqu'un (to, d, p), 2 des portes (p, a, et to s'il y a une cible)
const validHk = m => m.t === 'hk' && index(m.k, 3) && numbers(m.p, 3, LIMIT) && (m.to === undefined || isId(m.to))
  && (m.k === 2 ? Number.isFinite(m.a) && Math.abs(m.a) < 7 : numbers(m.d, 3, 30)) && (m.k !== 1 || isId(m.to));
// Maki : 0 coup de sabre (to, d, p ; s, o : où sur la lame, écart de la tête), 1 frappé par la téléportation (to, d), 2 le trait de la téléportation (p, q)
const validMk = m => m.t === 'mk' && index(m.k, 3) && (m.k === 2 ? numbers(m.p, 3, LIMIT) && numbers(m.q, 3, LIMIT)
  : isId(m.to) && numbers(m.d, 3, 20) && (m.k !== 0 || (numbers(m.p, 3, LIMIT) && numbers(m.o, 3, 1) && Number.isFinite(m.s) && m.s >= 0 && m.s <= 1.2)));
const validHoles = m => m.t === 'holes' && Array.isArray(m.h) && m.h.length <= 100;
const BOOM_EVERY = 300; // un joueur ne peut pas casser plus vite que ça (ms)

export class Players {
  // makeGorilla() : un nouveau singe (ou null s'il n'est pas encore chargé) ; onStatus() : l'état a changé
  constructor(scene, { makeGorilla, onStatus }) {
    Object.assign(this, { scene, makeGorilla, onStatus, others: new Map(), booms: new Map(), full: false, pose: null, sent: 0, late: 0 });
    this.net = createNet({
      onMessage: m => this.receive(m),
      onStatus: s => { if (s !== 'connecté') this.clear(); this.onStatus?.(); },
      onPeerJoin: id => {
        if (this.net.conns.size < MAX_PLAYERS) { this.net.sendTo(id, { t: 'holes', h: this.getHoles?.() ?? [] }); return; }
        this.net.sendTo(id, { t: 'full' });
        setTimeout(() => this.net.kick(id), 1000);
      },
      onPeerLeave: id => { this.drop(id); this.net.send({ t: 'bye', id }); },
      allow: (m, id) => (m.t === 'p' ? validPose(m) : m.t === 'boom' ? validBoom(m) && this.boomAllowed(id) : m.t === 'tk' ? validTk(m) : m.t === 'hk' ? validHk(m) : m.t === 'mk' ? validMk(m) : validEvent(m)) && [...this.net.conns.keys()].indexOf(id) < MAX_PLAYERS - 1,
    });
    // onglet caché ou casque posé : le jeu ne tourne plus, mais on reste dans la salle
    setInterval(() => { if (now() - this.sent > 900) this.send(); }, 1000);
    addEventListener('pagehide', () => this.net.leave());
  }

  boomAllowed(id) {
    if (now() - (this.booms.get(id) ?? -1e9) < BOOM_EVERY) return false;
    this.booms.set(id, now());
    return true;
  }

  get online() { return this.net.online(); }
  // l'heure commune à la salle (s) : celle de l'hôte
  get time() { return Date.now() / 1000 + this.late; }
  get count() { return this.others.size + 1; }

  join(code) { this.full = false; this.net.join(code); }
  leave() { this.full = false; this.net.leave(); }

  receive(m) {
    if (m.t === 'full' && !this.net.isHost) { this.net.leave(); this.full = true; this.onStatus?.(); return; }
    if (m.t === 'bye' && !this.net.isHost) { this.drop(m.id); return; }
    if (validBoom(m)) { if (m.from !== this.net.myId) this.onBoom?.(m); return; }
    if (m.t === 'tk') { if (validTk(m) && m.from !== this.net.myId) this.onThing?.(m); return; }
    if (m.t === 'hk') { if (validHk(m) && m.from !== this.net.myId) { this.onHakari?.(m); if (m.to) this.onEvent?.(m); } return; }
    if (m.t === 'mk') { if (validMk(m) && m.from !== this.net.myId) { this.onMaki?.(m); if (m.to) this.onEvent?.(m); } return; }
    if (m.t === 'holes') { if (!this.net.isHost && validHoles(m)) this.onHoles?.(m.h.filter(Destruction.validHole)); return; }
    if (validEvent(m) && m.f && m.from !== this.net.myId) this.onFlash?.(m); // tout le monde voit l'éclair noir
    if (validEvent(m)) { this.onEvent?.(m); return; }
    if (m.t !== 'p' || typeof m.from !== 'string' || m.from === this.net.myId || !validPose(m)) return;
    if (m.c !== undefined && !this.net.isHost && m.from === this.net.host?.peer) {
      const gap = m.c - this.time;
      this.late += Math.abs(gap) > 0.5 ? gap : gap * 0.05; // grand écart : d'un coup ; petit : en douceur
    }
    let o = this.others.get(m.from);
    if (!o) {
      if (this.others.size >= MAX_PLAYERS) return;
      o = { gorilla: null, fresh: true, head: new THREE.Vector3(), quat: new THREE.Quaternion(), body: new THREE.Quaternion(),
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
    if (this.pose && this.online) this.net.send({ t: 'p', ...this.pose, ...(this.net.isHost && { c: Math.round(this.time * 1000) / 1000 }) });
  }

  // à chaque image : head, headQuat, hands et bodyQuat comme pour Gorilla.pose ; ko : l'état d'un joueur K.O. (Fight.state)
  update(dt, head, headQuat, hands, bodyQuat, ko, score, character) {
    this.pose = { h: round(head), q: round(headQuat), m: hands.map(h => [round(h.position), round(h.quaternion), h.curl.map(c => Math.round(c * 100) / 100)]) };
    if (score) this.pose.s = score;
    if (character) this.pose.e = character;
    if (this.mic) this.pose.v = 1;
    if (this.weapon !== undefined) this.pose.w = this.weapon;
    if (this.pin) this.pose.j = this.pin;
    if (ko) Object.assign(this.pose, { b: round(bodyQuat), k: ko });
    if (now() - this.sent >= SEND_EVERY) this.send();
    const k = 1 - Math.exp(-18 * dt);
    this.others.forEach((o, id) => {
      if (now() - o.time > TIMEOUT) { this.drop(id); return; }
      if (!o.gorilla) {
        o.gorilla = this.makeGorilla();
        if (!o.gorilla) return;
        this.scene.add(o.gorilla.root);
      }
      const { h, q, m, b, k: held } = o.target, target = new THREE.Vector3(...h), a = o.fresh || o.head.distanceTo(target) > 5 ? 1 : k; // arrivée ou retour au départ : tout de suite
      o.fresh = false;
      o.head.lerp(target, a);
      o.quat.slerp(new THREE.Quaternion(...q).normalize(), a);
      m.forEach(([p, r, c], i) => {
        o.hands[i].position.lerp(new THREE.Vector3(...p), a);
        o.hands[i].quaternion.slerp(new THREE.Quaternion(...r).normalize(), a);
        o.hands[i].curl = o.hands[i].curl.map((x, j) => x + (c[j] - x) * a);
      });
      if (b) o.body.slerp(new THREE.Quaternion(...b).normalize(), o.down ? a : 1);
      o.down = !!b;
      o.shift = held?.[0] && !held[3] ? held : null; // tenu par la télékinésie : pas collé à la main
    });
    // en dernier : un corps porté est collé à la main du porteur, sans le retard du réseau
    this.others.forEach(o => {
      if (!o.gorilla) return;
      if (o.shift) {
        const [by, hand, point] = o.shift, holder = by === this.net.myId ? hands : this.others.get(by)?.hands;
        const move = holder?.[hand].position.clone().sub(grabPoints(o.head, o.quat, o.body, o.hands, o.gorilla.neckToEyes)[point]);
        if (move && move.length() < 5) [o.head, o.hands[0].position, o.hands[1].position].forEach(p => p.add(move));
      } else if (o.target.j) { // planté : collé à la lame, sans le retard du réseau
        const move = this.glue?.(o.target.j)?.sub(o.head);
        if (move && move.length() < 3) [o.head, o.hands[0].position, o.hands[1].position].forEach(p => p.add(move));
      }
      o.gorilla.wear([0, 1, 2, 2, 3, 4][o.target.e ?? 0] ?? 0);
      o.gorilla.pose(o.head, o.quat, o.hands, o.down ? o.body : null);
    });
  }
}
