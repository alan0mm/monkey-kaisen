// Ce qui s'affiche dans le monde : les vies de chaque joueur (tout le monde les voit), la barre de K.O. (seulement
// pour les joueurs que j'ai tapés), mes vies, les impacts, le message de mort.
import * as THREE from 'three';
import { FLASH_COOLDOWN } from './pouvoir.js?v=1';
import { TK_COOLDOWN } from './telekinesie.js?v=1';
import { HITS_TO_KO, LIVES } from './bagarre.js?v=6';

// une petite image toujours tournée vers la caméra, redessinée seulement si « key » change
class Panel {
  constructor(parent, width, height, pixels, onTop = false) {
    this.canvas = Object.assign(document.createElement('canvas'), { width: pixels, height: Math.round(pixels * height / width) });
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false, depthTest: !onTop, fog: false }));
    this.sprite.scale.set(width, height, 1);
    if (onTop) this.sprite.renderOrder = 10;
    parent.add(this.sprite);
  }
  draw(key, paint) {
    if (key === this.key) return;
    this.key = key;
    const g = this.canvas.getContext('2d');
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    paint(g, this.canvas.width, this.canvas.height);
    this.texture.needsUpdate = true;
  }
  dispose() { this.sprite.removeFromParent(); this.sprite.material.dispose(); this.texture.dispose(); }
}

function hearts(g, lives, x, y, size) {
  g.font = `${size}px system-ui, sans-serif`;
  for (let i = 0; i < LIVES; i++) {
    g.fillStyle = i < lives ? '#ff4d5e' : '#00000080';
    g.fillText('♥', x + (i - (LIVES - 1) / 2) * size * 0.95, y);
  }
}

const BANG_TIME = 0.7; // durée de l'effet d'impact (s)

export class Display {
  // onEvent('slam' ou 'ko', endroit) : un autre joueur vient de s'écraser ou de tomber K.O.
  constructor(scene, camera, players, fight, onEvent) {
    Object.assign(this, { scene, players, fight, onEvent, bars: new Map(), bangs: [] });
    this.lives = new Panel(scene, 0.2, 0.045, 256);
    this.power = new Panel(scene, 0.24, 0.07, 256);
    this.death = new Panel(camera, 1.1, 0.4, 512, true);
    this.death.sprite.position.set(0, 0.05, -1.5);
    this.death.sprite.visible = this.lives.sprite.visible = false;
    this.death.draw('mort', (g, w, h) => {
      g.fillStyle = '#12101ce0'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#ff4d5e'; g.font = '800 70px system-ui, sans-serif'; g.fillText('TU ES MORT', w / 2, h * 0.38);
      g.fillStyle = '#ffffff'; g.font = '500 32px system-ui, sans-serif'; g.fillText('Retour au départ…', w / 2, h * 0.75);
    });
  }

  // un message devant les yeux pendant quelques secondes
  say(lines, time = 6) {
    this.notice?.panel.dispose();
    const panel = new Panel(this.death.sprite.parent, 1.2, 0.36, 640, true);
    panel.sprite.position.set(0, -0.15, -1.6);
    panel.draw(lines.join('|'), (g, w, h) => {
      g.fillStyle = '#12101ce8'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#9b5cff'; g.fillRect(0, 0, w, 8);
      lines.forEach((line, i) => { g.fillStyle = i ? '#d8d3ea' : '#ffffff'; g.font = `${i ? 500 : 800} ${i ? 32 : 42}px system-ui, sans-serif`; g.fillText(line, w / 2, h * (0.34 + i * 0.36)); });
    });
    this.notice = { panel, age: 0, time };
  }

  // une étoile « BAM ! » qui grossit puis disparaît
  bang(position) {
    const panel = new Panel(this.scene, 1, 1, 256);
    panel.sprite.position.copy(position);
    panel.draw('bam', (g, w) => {
      g.beginPath();
      for (let i = 0; i < 20; i++) {
        const r = w * (i % 2 ? 0.3 : 0.48), a = i * Math.PI / 10;
        g.lineTo(w / 2 + r * Math.cos(a), w / 2 + r * Math.sin(a));
      }
      g.closePath();
      g.fillStyle = '#ffd43b'; g.fill(); g.lineWidth = 8; g.strokeStyle = '#ff5a1f'; g.stroke();
      g.fillStyle = '#b3200b'; g.font = '900 62px system-ui, sans-serif'; g.fillText('BAM !', w / 2, w / 2);
    });
    this.bangs.push({ panel, age: 0 });
  }

  update(dt) {
    this.bangs = this.bangs.filter(b => {
      b.age += dt;
      const k = b.age / BANG_TIME;
      if (k >= 1) { b.panel.dispose(); return false; }
      b.panel.sprite.scale.setScalar(0.3 + 1.1 * Math.sqrt(k));
      b.panel.sprite.material.opacity = Math.min(1, 2 - 2 * k);
      return true;
    });
    const { players, fight } = this;
    this.death.sprite.visible = fight.dead;
    if (this.notice) {
      this.notice.age += dt;
      this.notice.panel.sprite.visible = this.notice.age < this.notice.time;
      if (!this.notice.panel.sprite.visible) { this.notice.panel.dispose(); this.notice = null; }
    }
    // mes vies, au-dessus de ma main gauche
    this.lives.sprite.visible = players.online;
    this.lives.sprite.position.copy(fight.player.hands[0].last);
    this.lives.sprite.position.y += 0.13;
    this.lives.draw(fight.lives, (g, w, h) => hearts(g, fight.lives, w / 2, h / 2, 50));

    // le pouvoir, au-dessus de ma main droite : prêt, ou combien de secondes à attendre
    const yuji = fight.power.equipped, power = yuji ? fight.power : fight.tk ?? fight.power;
    const wait = Math.ceil(power.wait), done = 1 - power.wait / (yuji ? FLASH_COOLDOWN : TK_COOLDOWN);
    const [name, color, dark] = yuji ? ['ÉCLAIR', '#ff2436', '#7a1420'] : ['PSY', '#b05cff', '#4a1f7a'];
    this.power.sprite.visible = power.equipped;
    this.power.sprite.position.copy(fight.player.hands[1].last);
    this.power.sprite.position.y += 0.2;
    if (power.equipped) this.power.draw(`${name} ${Math.round(done * 40)}`, (g, w, h) => {
      g.fillStyle = '#0b0910e0'; g.fillRect(0, 0, w, h);
      g.lineWidth = 6; g.strokeStyle = color; g.strokeRect(3, 3, w - 6, h - 6);
      g.fillStyle = wait ? dark : color; g.fillRect(12, h - 20, (w - 24) * done, 8);
      g.fillStyle = '#ffffff'; g.font = '800 30px system-ui, sans-serif';
      g.fillText(wait ? `${name} : ${wait} s` : `${name} : A`, w / 2, h * 0.42);
    });

    players.others.forEach((other, id) => {
      if (!other.gorilla) return;
      if (!this.bars.has(id)) this.bars.set(id, new Panel(this.scene, 0.62, 0.2, 384));
      const bar = this.bars.get(id), [hits, lives] = other.target.s ?? [0, LIVES], ko = !!other.target.k, mine = fight.canSeeBar(id);
      // une vie perdue alors qu'il était déjà K.O. : il s'est écrasé
      if (ko && bar.ko && lives < bar.seenLives) { this.bang(other.head); this.onEvent?.('slam', other.head); }
      else if (ko && bar.ko === false) this.onEvent?.('ko', other.head);
      bar.ko = ko; bar.seenLives = lives;
      bar.sprite.position.copy(other.head);
      bar.sprite.position.y += 0.38;
      bar.draw(`${lives} ${mine ? `${hits} ${ko}` : ''} ${!!other.talking}`, (g, w, h) => {
        const full = ko ? 1 : hits / HITS_TO_KO, top = h * 0.5, x = 8, size = w - 16, tall = h * 0.42;
        hearts(g, lives, w / 2, h * 0.24, 46);
        if (other.talking) { // il parle : un haut-parleur vert
          const x = w - 22, y = h * 0.24;
          g.fillStyle = '#51cf66'; g.fillRect(x - 16, y - 7, 8, 14);
          g.beginPath(); g.moveTo(x - 8, y - 7); g.lineTo(x, y - 14); g.lineTo(x, y + 14); g.lineTo(x - 8, y + 7); g.fill();
          g.strokeStyle = '#51cf66'; g.lineWidth = 3;
          for (const r of [7, 13]) { g.beginPath(); g.arc(x + 2, y, r, -0.9, 0.9); g.stroke(); }
        }
        if (!mine) return; // la barre n'est que pour celui qui tape
        g.fillStyle = '#12101cd0'; g.fillRect(x, top, size, tall);
        g.fillStyle = ko ? '#ff3b3b' : full > 0.7 ? '#ff7b2e' : '#ffd43b'; g.fillRect(x + 5, top + 5, (size - 10) * full, tall - 10);
        g.fillStyle = '#12101c';
        for (let i = 1; i < HITS_TO_KO && !ko; i++) g.fillRect(x + size * i / HITS_TO_KO - 2, top, 4, tall);
        if (ko) { g.fillStyle = '#ffffff'; g.font = `800 ${tall * 0.7}px system-ui, sans-serif`; g.fillText(lives ? 'K.O.' : 'MORT', w / 2, top + tall / 2 + 2); }
      });
    });
    this.bars.forEach((bar, id) => {
      if (players.others.has(id)) return;
      bar.dispose();
      this.bars.delete(id);
    });
  }
}
