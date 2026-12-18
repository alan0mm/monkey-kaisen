// La bagarre : taper les autres joueurs, tomber K.O. au bout de quelques coups, ramasser et lancer les K.O.
// Celui qui tape annonce le coup ; celui qui est tapé compte ses coups et calcule sa propre chute.
import * as THREE from 'three';
import { Ragdoll, grabPoints } from './ragdoll.js?v=4';
import { FLASH_HITS, isBehind } from './pouvoir.js?v=1';
import { CLOSE_AT, DOOR_HITS, DOOR_CATCH } from './hakari.js?v=2';
import { bladePoint } from './maki.js?v=3';

export const HITS_TO_KO = 5;  // nombre de coups avant de tomber
export const LIVES = 5;       // nombre de K.O. avant de mourir
const KO_TIME = 8;            // durée du K.O. (s)
const SLAM_TIME = 1;          // lancé contre un mur, le sol, un plafond : on se relève après ce temps, mais on perd une vie de plus (s)
const DEATH_TIME = 3;         // avant de revenir au départ avec toutes ses vies (s)
const SAFE_TIME = 2;          // après le réveil, on ne peut pas être tapé (s)
const BAR_TIME = 30;          // la barre de K.O. reste visible ce temps après mon dernier coup (s)
const FORGET_TIME = 30;       // sans nouveau coup, le compteur revient à zéro (s)
const PUNCH_SPEED = 1.8;      // vitesse minimale de la main, par rapport à son propre corps (m/s)
const HIT_RADIUS = 0.25, COOLDOWN = 0.35, BODY_LENGTH = 0.4;
const REACH = 4;              // au-delà, un coup ou une prise reçus ne comptent pas (m, avec de la marge pour le réseau)
const WALL_REACH = 0.9, WALL_PUNCH = 2.5, CRASH_EVERY = 0.5; // un coup casse le mur juste derrière (m), s'il est assez fort (m/s) ; délai entre deux trous (s)
const PIN_TIME = 10;          // planté par le sabre de Maki : collé à la lame ce temps, sauf si on le tape (s)
const FLUNG_TIME = 2.5, FLUNG_MAX = 16; // jeté du sabre par un coup dans le vide : au sol ce temps (s), vitesse maximale (m/s)
const MAX_THROW = 12, THROW_BOOST = 2; // un lancer en VR va deux fois plus vite que la main

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const now = () => performance.now() / 1000;

export class Fight {
  // gorilla() : mon singe ; onPunch(main), onHurt(force), onKO(), onGrab(main) : sons et vibrations
  constructor({ player, players, physics, gorilla, power, onPunch, onHurt, onKO, onGrab, onSlam, onDeath, onCrash, respawn }) {
    Object.assign(this, { player, players, physics, gorilla, power, onPunch, onHurt, onKO, onGrab, onSlam, onDeath, onCrash, respawn, lastCrash: -9,
      lives: LIVES, dead: false, hits: 0, lastHit: 0, ragdoll: null, wakeAt: 0, safeUntil: 0, holder: null, holding: null, lastFrom: new Map(), lastPunch: new Map(), seen: new Map() });
    this.tracks = [0, 1].map(() => ({ last: null, velocity: V(0, 0, 0), recent: [] }));
    this.lastHead = null;
    players.onEvent = m => this.receive(m);
  }

  get ko() { return !!this.ragdoll; }
  // K.O. ou planté : je ne peux rien faire
  get stuck() { return !!this.ragdoll || !!this.pinned; }

  // la barre de K.O. d'un joueur : seulement pour celui qui l'a tapé, encore un moment après son dernier coup
  canSeeBar(id) {
    const other = this.players.others.get(id), since = now() - (this.seen.get(id) ?? -99);
    return !!other && this.seen.has(id) && (since < BAR_TIME || !!other.target.k);
  }

  // nouvelle salle : on repart à neuf
  reset() { this.lives = LIVES; this.hits = 0; this.pinned = null; this.seen.clear(); }

  loseLife() {
    this.lives = Math.max(0, this.lives - 1);
    if (this.lives) return;
    this.dead = true;
    this.wakeAt = now() + DEATH_TIME;
    this.onDeath?.();
  }

  // --- Ce que je reçois ---
  receive(m) {
    const other = this.players.others.get(m.from);
    if (!other || m.to !== this.players.net.myId) return;
    const close = V(...other.target.h).distanceTo(this.player.head()) < REACH;
    if (m.t === 'hit' && close && !other.target.k) {
      const flash = !!m.f && other.target.e === 1; // un éclair noir : seulement avec le personnage
      this.hurt(m.from, V(...m.d).clampLength(0, flash ? 9 : 6), flash);
    }
    else if (m.t === 'psy' && (other.target.e === 2 || other.target.e === 3) && V(...other.target.h).distanceTo(this.player.head()) < 16 && !this.ragdoll && now() > this.safeUntil && this.gorilla()) {
      // télékinésie : attiré et tenu en l'air, ou projeté
      if (m.k) { this.fall(V(0, 1, 0), KO_TIME); this.holder = { id: m.from, hand: m.i, point: 1, psy: true }; this.ragdoll.grab(1); }
      else { this.fall(V(0, 0, 0), 2.5); this.ragdoll.throw(V(...m.d).clampLength(0, 14)); }
      this.onHurt?.(0.6);
    }
    else if (m.t === 'hk' && other.target.e === 4 && V(...other.target.h).distanceTo(this.player.head()) < 45) {
      if (m.k === 1) this.hurt(m.from, V(...m.d).clampLength(0, 6)); // la boule
      else if (m.k === 2) this.doors = { at: V(...m.p), from: m.from, time: now() + CLOSE_AT - 0.05 }; // les portes : je regarde moi-même si je suis dedans
    }
    else if (m.t === 'mk' && other.target.e === 5) {
      const far = V(...other.target.h).distanceTo(this.player.head());
      if (m.k === 0 && far < REACH) this.stabbed(m); // le sabre : planté, jamais de K.O.
      else if (m.k === 1 && far < 16) this.hurt(m.from, V(...m.d).clampLength(0, 10));   // poussé par la téléportation
    }
    else if (m.t === 'grab' && close && this.ragdoll && !other.target.k && (!this.holder || this.holder.id === m.from)) {
      this.holder = { id: m.from, hand: m.i, point: m.p };
      this.ragdoll.grab(m.p);
    } else if (m.t === 'drop' && this.pinned?.by === m.from) { // jeté du sabre
      this.unpin();
      this.fall(V(0, 0, 0), FLUNG_TIME);
      this.ragdoll.throw(V(...m.v).clampLength(0, FLUNG_MAX));
    } else if (m.t === 'drop' && this.holder?.id === m.from) this.freed(V(...m.v).clampLength(0, this.holder.psy ? 18 : MAX_THROW));
  }

  // je viens de heurter un mur : il casse. crash = { point, normal, speed, collider }
  crash(crash) {
    if (now() - this.lastCrash < CRASH_EVERY) return;
    this.lastCrash = now();
    this.onCrash?.(crash);
  }

  // planté par le sabre : un coup (jamais de K.O.), puis collé à la lame
  stabbed(m) {
    if (this.ragdoll || this.pinned || now() < this.safeUntil) return;
    const before = this.lastHit;
    this.hurt(m.from, V(0, 0, 0), false, 1, true);
    if (this.lastHit === before) return; // pas compté
    this.release(0); this.release(1);
    this.pinned = { by: m.from, s: m.s, offset: V(...m.o), until: now() + PIN_TIME };
  }

  // libéré du sabre ; true si j'étais planté
  unpin() {
    if (!this.pinned) return false;
    this.pinned = null;
    this.player.initializeValues();
    return true;
  }

  // --- Pendant que je suis planté : remplace player.step. Ma tête suit la lame, mes mains pendent. ---
  stepPinned(dt) {
    const pin = this.pinned, sword = this.swordOf?.(pin.by);
    if (!sword || now() > pin.until) { this.unpin(); this.player.step(dt); return; } // le temps est passé, ou le sabre est rangé
    const { player } = this, head = bladePoint(sword, pin.s).add(pin.offset), yaw = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), player.yaw);
    player.origin.add(head.clone().sub(player.head()));
    player.velocity.set(0, 0, 0);
    player.lastHead = player.head();
    player.lastPosition = player.origin.clone();
    player.hands.forEach((h, i) => { h.last.copy(head).add(V(i ? 0.2 : -0.2, -0.72, -0.05).applyQuaternion(yaw)); h.touching = h.wasTouching = false; });
  }

  // envoyé avec ma pose quand je suis planté : [par qui, où sur la lame, écart de la tête]
  pinState() {
    const p = this.pinned;
    return p ? [p.by, p.s, ...p.offset.toArray().map(x => Math.round(x * 100) / 100)] : undefined;
  }

  // écrasé par une voiture ou un arbre lancé : deux coups d'un coup
  crushed(velocity) { this.hurt('voiture', velocity.setY(0).multiplyScalar(1.1).add(V(0, 3, 0)), false, 2); }

  // noKO : le coup compte, mais ne peut pas faire tomber K.O. (le sabre de Maki)
  hurt(from, push, flash = false, amount = flash ? FLASH_HITS : 1, noKO = false) {
    const t = now();
    if (this.ragdoll || t < this.safeUntil || (!flash && t - (this.lastFrom.get(from) ?? -9) < COOLDOWN * 0.3)) return;
    const gorilla = this.gorilla();
    if (!gorilla) return;
    this.lastFrom.set(from, t);
    const freed = this.unpin(); // planté et tapé : propulsé
    if (t - this.lastHit > FORGET_TIME) this.hits = 0;
    this.lastHit = t;
    this.hits += amount;
    if (noKO) this.hits = Math.min(this.hits, HITS_TO_KO - 1);
    if (this.hits < HITS_TO_KO) {
      this.player.velocity.addScaledVector(push, 0.4).add(V(0, 0.8, 0));
      if (freed) this.player.velocity.addScaledVector(push, 1.2).add(V(0, 2, 0));
      this.onHurt?.(this.hits / HITS_TO_KO);
      // dos au mur : c'est le mur qui prend
      const wall = push.length() > WALL_PUNCH ? this.physics.rayCast(this.player.head(), push, flash ? WALL_REACH * 1.7 : WALL_REACH) : null;
      if (wall && wall.normal.y < 0.6) this.crash({ ...wall, speed: push.length() });
      return;
    }
    this.fall(push.clone().multiplyScalar(0.7).add(V(0, 1.5, 0)), KO_TIME);
    this.hits = 0;
    this.onKO?.();
    this.loseLife();
  }

  // le corps devient tout mou pendant ce temps (s)
  fall(push, time) {
    const gorilla = this.gorilla();
    this.release(0); this.release(1);
    this.pinned = null;
    const [head, headQuat, hands] = this.livePose();
    const { neck, bodyQuat } = gorilla.bodyFromHead(head, headQuat);
    this.ragdoll = new Ragdoll(this.physics, gorilla.neckToEyes, { neck, bodyQuat, hands: hands.map(h => h.position),
      velocity: this.player.velocity.clone(), push });
    this.wakeAt = now() + time;
  }

  freed(velocity) {
    if (this.holder?.psy) this.wakeAt = Math.min(this.wakeAt, now() + 3); // lancé par la télékinésie : on se relève vite
    this.holder = null;
    this.ragdoll?.throw(velocity);
  }

  wake() {
    if (!this.ragdoll) return;
    const head = this.ragdoll.standUp();
    this.ragdoll = this.holder = null;
    const died = this.dead;
    this.dead = false;
    this.safeUntil = now() + SAFE_TIME;
    if (died) { this.lives = LIVES; this.respawn(); } else this.player.teleport(head);
  }

  // --- Pendant mon K.O. : remplace player.step ---
  stepKO(dt) {
    if (now() > this.wakeAt) { this.wake(); return; }
    if (this.holder) {
      const other = this.players.others.get(this.holder.id);
      if (!other || other.target.k) this.freed(V(0, 0, 0)); // parti, ou K.O. à son tour
      else if (this.holder.psy) { // tenu en l'air, un peu devant sa main
        const hand = other.hands[this.holder.hand].position, goal = hand.clone().add(hand.clone().sub(other.head).setY(0).normalize().multiplyScalar(1.4)).add(V(0, 0.15, 0));
        this.ragdoll.pinAt.add(goal.sub(this.ragdoll.pinAt).clampLength(0, 12 * dt));
      } else this.ragdoll.pinAt.copy(other.hands[this.holder.hand].position);
    }
    this.ragdoll.step(dt);
    if (this.ragdoll.crash) { this.crash(this.ragdoll.crash); this.ragdoll.crash = null; }
    if (this.ragdoll.slammed) {
      this.ragdoll.slammed = false;
      if (!this.dead) {
        this.wakeAt = Math.min(this.wakeAt, now() + SLAM_TIME);
        this.onSlam?.();
        this.loseLife();
      }
    }
    this.player.teleport(this.ragdoll.pose().eyes); // ma vue suit le corps ; la tête reste libre de regarder autour
  }

  // l'état envoyé avec ma pose : [qui me tient, par quelle main, par quel endroit], ou rien si je suis debout
  state() { return this.ragdoll ? [this.holder?.id ?? '', this.holder?.hand ?? 0, this.holder?.point ?? 0, ...(this.holder?.psy ? [1] : [])] : undefined; }

  // envoyé aussi : mes coups reçus et mes vies
  score() { return [this.hits, this.lives]; }

  // --- Ce que je fais ---
  update(dt) {
    if (this.hits && now() - this.lastHit > FORGET_TIME) this.hits = 0;
    const t = now(), head = this.player.head(), headMove = this.lastHead ? head.clone().sub(this.lastHead) : V(0, 0, 0);
    this.lastHead = head;
    this.player.hands.forEach((hand, i) => {
      const track = this.tracks[i], at = hand.last.clone(), from = track.last ?? at;
      track.last = at;
      const move = at.clone().sub(from);
      if (this.stuck || move.length() > 1.2 || headMove.length() > 1.2) { track.velocity.set(0, 0, 0); track.recent = []; return; } // K.O. ou retour au départ
      const swing = move.sub(headMove).divideScalar(dt); // la main par rapport à mon corps
      track.velocity.lerp(swing, 1 - Math.exp(-30 * dt));
      track.recent = track.recent.filter(r => t - r.t < 0.15).concat({ t, swing: track.velocity.clone(), body: headMove.clone().divideScalar(dt) });
      if (this.holding?.hand !== i && !this.busy?.(i)) this.punch(i, from, at, swing, t); // busy(i) : cette main tient une arme
    });
    if (this.doors && t > this.doors.time) { // les portes claquent : suis-je encore entre elles ?
      const { at, from } = this.doors, flat = head.clone().sub(at).setY(0).length(), up = head.y - at.y;
      this.doors = null;
      if (flat < DOOR_CATCH && up > -0.3 && up < 2.1) this.hurt(from, V(0, 2.5, 0), false, DOOR_HITS);
    }
    if (this.holding) {
      const k = this.players.others.get(this.holding.id)?.target.k;
      if ((!k || k[0] !== this.players.net.myId) && t - this.holding.since > 1) this.holding = null; // (1 s : le temps que le réseau le dise) // réveillé, parti, ou pris par un autre
    }
  }

  punch(i, from, at, velocity, t) {
    const speed = velocity.length();
    if (speed < PUNCH_SPEED) return;
    for (const [id, other] of this.players.others) {
      if (!other.gorilla || other.target.k || t - (this.lastPunch.get(id) ?? -9) < COOLDOWN) continue;
      const { neck, bodyQuat } = other.gorilla.bodyFromHead(other.head, other.quat);
      const behind = isBehind(this.player.head(), other.head, bodyQuat);
      const body = new THREE.Line3(other.head, neck.addScaledVector(V(0, 1, 0).applyQuaternion(bodyQuat), -BODY_LENGTH + 0.1));
      const near = V(0, 0, 0), p = V(0, 0, 0);
      for (let s = 0; s <= 4; s++) { // tout le trajet de la main pendant cette image
        p.lerpVectors(from, at, s / 4);
        body.closestPointToPoint(p, true, near);
        if (p.distanceTo(near) > HIT_RADIUS) continue;
        const point = p.clone();
        if (near.sub(from).normalize().dot(velocity) < PUNCH_SPEED * 0.4) break; // la main s'éloigne ou frôle
        this.lastPunch.set(id, t);
        this.seen.set(id, t);
        if (!this.power.touch({ id, point, velocity: velocity.clone(), hand: i, behind })) {
          this.players.net.send({ t: 'hit', to: id, d: velocity.clone().clampLength(0, 6).toArray() });
          this.onPunch?.(i);
        }
        break;
      }
    }
  }

  // ramasse le K.O. le plus proche de « from » (la main en VR, les yeux au clavier)
  grab(hand, from, range) {
    if (this.stuck || this.holding) return false;
    let best = null;
    this.players.others.forEach((other, id) => {
      const { k } = other.target;
      if (!k || !other.gorilla || k[0]) return;
      grabPoints(other.head, other.quat, other.body, other.hands, other.gorilla.neckToEyes).forEach((point, p) => {
        const distance = point.distanceTo(from);
        if (distance < range && (!best || distance < best.distance)) best = { id, p, distance };
      });
    });
    if (!best) return false;
    this.holding = { id: best.id, hand, since: now() };
    this.players.net.send({ t: 'grab', to: best.id, i: hand, p: best.p });
    this.onGrab?.(hand);
    return true;
  }

  // le geste le plus rapide juste avant de lâcher : on ouvre souvent la main un peu trop tard.
  // Un geste lent pose le joueur par terre au lieu de le lancer.
  throwSpeed(hand) {
    const best = this.tracks[hand].recent.reduce((a, b) => (a && a.swing.length() >= b.swing.length() ? a : b), null);
    if (!best || best.swing.length() < 1) return V(0, 0, 0);
    return best.swing.clone().multiplyScalar(THROW_BOOST).add(best.body);
  }

  // lâche, ou lance avec la vitesse de la main
  release(hand, velocity = this.throwSpeed(hand), max = MAX_THROW) {
    if (this.holding?.hand !== hand) return;
    this.players.net.send({ t: 'drop', to: this.holding.id, v: velocity.clampLength(0, max).toArray() });
    this.lastPunch.set(this.holding.id, now());
    this.holding = null;
  }
}
