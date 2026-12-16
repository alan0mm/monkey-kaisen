// Ce qui s'affiche dans le monde : la barre de K.O. au-dessus des joueurs que j'ai tapés, mes vies, le message de mort.
import * as THREE from 'three';
import { HITS_TO_KO, LIVES } from './bagarre.js?v=2';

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

export class Display {
  constructor(scene, camera, players, fight) {
    Object.assign(this, { scene, players, fight, bars: new Map() });
    this.lives = new Panel(scene, 0.2, 0.045, 256);
    this.death = new Panel(camera, 1.1, 0.4, 512, true);
    this.death.sprite.position.set(0, 0.05, -1.5);
    this.death.sprite.visible = this.lives.sprite.visible = false;
    this.death.draw('mort', (g, w, h) => {
      g.fillStyle = '#12101ce0'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#ff4d5e'; g.font = '800 70px system-ui, sans-serif'; g.fillText('TU ES MORT', w / 2, h * 0.38);
      g.fillStyle = '#ffffff'; g.font = '500 32px system-ui, sans-serif'; g.fillText('Retour au départ…', w / 2, h * 0.75);
    });
  }

  update() {
    const { players, fight } = this;
    this.death.sprite.visible = fight.dead;
    // mes vies, au-dessus de ma main gauche
    this.lives.sprite.visible = players.online && !fight.ko;
    this.lives.sprite.position.copy(fight.player.hands[0].last);
    this.lives.sprite.position.y += 0.13;
    this.lives.draw(fight.lives, (g, w, h) => hearts(g, fight.lives, w / 2, h / 2, 50));

    // la barre de K.O. : seulement pour les joueurs que j'ai tapés
    players.others.forEach((other, id) => {
      if (!fight.canSeeBar(id)) return;
      if (!this.bars.has(id)) this.bars.set(id, new Panel(this.scene, 0.62, 0.2, 384));
      const bar = this.bars.get(id), [hits, lives] = other.target.s ?? [0, LIVES], ko = !!other.target.k;
      bar.sprite.position.copy(other.head);
      bar.sprite.position.y += 0.38;
      bar.draw(`${hits} ${lives} ${ko}`, (g, w, h) => {
        const full = ko ? 1 : hits / HITS_TO_KO, top = h * 0.5, x = 8, size = w - 16, tall = h * 0.42;
        hearts(g, lives, w / 2, h * 0.24, 46);
        g.fillStyle = '#12101cd0'; g.fillRect(x, top, size, tall);
        g.fillStyle = ko ? '#ff3b3b' : full > 0.7 ? '#ff7b2e' : '#ffd43b'; g.fillRect(x + 5, top + 5, (size - 10) * full, tall - 10);
        g.fillStyle = '#12101c';
        for (let i = 1; i < HITS_TO_KO && !ko; i++) g.fillRect(x + size * i / HITS_TO_KO - 2, top, 4, tall);
        if (ko) { g.fillStyle = '#ffffff'; g.font = `800 ${tall * 0.7}px system-ui, sans-serif`; g.fillText(lives ? 'K.O.' : 'MORT', w / 2, top + tall / 2 + 2); }
      });
    });
    this.bars.forEach((bar, id) => {
      if (players.others.has(id) && fight.canSeeBar(id)) return;
      bar.dispose();
      this.bars.delete(id);
    });
  }
}
