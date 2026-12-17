// Le chat vocal : la voix de chaque joueur sort de la tête de son singe (plus fort de près).
// Les voix passent directement d'un joueur à l'autre (appels PeerJS), pas par l'hôte.
// Pour chaque paire de joueurs, un seul appel : celui qui a un micro appelle (les deux en ont un : le plus petit identifiant).
import * as THREE from 'three';

const RETRY = 3;        // délai avant de rappeler après un échec (s)
const TALKING = 10;     // au-dessus de ce niveau, le joueur parle
const now = () => performance.now() / 1000;

export class Voice {
  // listener : THREE.AudioListener (sur la caméra) ; onChange() : le micro vient de changer
  constructor(scene, players, listener, onChange) {
    Object.assign(this, { scene, players, listener, onChange, stream: null, muted: false, asking: false, links: new Map() });
    players.net.onCall = call => this.answer(call);
  }

  // le micro est-il allumé ?
  get on() { return !!this.stream && !this.muted; }

  // le navigateur a-t-il déjà donné le micro ? (alors pas besoin de demander)
  async allowed() {
    try { return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch { return false; }
  }

  // demande le micro au navigateur ; renvoie true s'il est allumé
  async start() {
    if (this.stream) { this.muted = false; this.apply(); return true; }
    if (this.asking) return false;
    this.asking = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      this.muted = false;
      return true;
    } catch (error) {
      console.warn('micro refusé :', error.name);
      return false;
    } finally {
      this.asking = false;
      this.resume();
      this.onChange?.();
    }
  }

  // la touche MICRO : allume, ou coupe / remet le son
  async toggle() {
    if (this.stream) { this.muted = !this.muted; this.apply(); this.onChange?.(); return this.on; }
    return this.start();
  }

  apply() { this.stream?.getAudioTracks().forEach(t => { t.enabled = !this.muted; }); }

  // le son ne démarre qu'après un clic ou une touche
  resume() { if (this.listener.context.state === 'suspended') this.listener.context.resume().catch(() => {}); }

  // un autre joueur m'appelle
  answer(call) {
    if (!this.players.others.has(call.peer)) { call.close(); return; }
    const them = this.players.others.get(call.peer).target.v === 1;
    call.answer(this.stream ?? undefined);
    this.wire(call.peer, call, `${this.stream ? 1 : 0}${them ? 1 : 0}`);
  }

  wire(id, call, key) {
    this.drop(id);
    const link = { call, key, at: now(), audio: null, element: null, analyser: null, anchor: new THREE.Object3D() };
    this.scene.add(link.anchor);
    this.links.set(id, link);
    call.on('stream', stream => this.play(link, stream));
    const gone = () => { if (this.links.get(id) === link) { this.drop(id); this.links.set(id, { failed: now() }); } };
    call.on('close', gone);
    call.on('error', gone);
  }

  play(link, stream) {
    if (link.audio) return;
    // Chrome ne joue une voix venue du réseau que si elle est aussi branchée sur un élément <audio> (muet)
    link.element = Object.assign(new Audio(), { srcObject: stream, muted: true });
    link.element.play?.().catch(() => {});
    const audio = link.audio = new THREE.PositionalAudio(this.listener);
    audio.setMediaStreamSource(stream);
    audio.setRefDistance(2.5);
    audio.setRolloffFactor(1.2);
    audio.setMaxDistance(60);
    audio.setDistanceModel('inverse');
    link.anchor.add(audio);
    link.analyser = new THREE.AudioAnalyser(audio, 32);
  }

  drop(id) {
    const link = this.links.get(id);
    if (!link) return;
    this.links.delete(id);
    try { link.call?.close(); } catch { /* déjà fermé */ }
    link.audio?.disconnect();
    link.anchor?.removeFromParent();
    if (link.element) link.element.srcObject = null;
  }

  update() {
    const { players } = this, me = players.net.myId, mine = !!this.stream;
    players.mic = mine;
    if (!players.online) { [...this.links.keys()].forEach(id => this.drop(id)); return; }
    for (const id of this.links.keys()) if (!players.others.has(id)) this.drop(id);
    players.others.forEach((o, id) => {
      const theirs = o.target.v === 1, key = `${mine ? 1 : 0}${theirs ? 1 : 0}`, link = this.links.get(id);
      const caller = mine && (!theirs || me < id);
      if (!mine && !theirs) { if (link) this.drop(id); }
      else if (caller && (!link || (link.key !== key && !link.failed) || (link.failed && now() - link.failed > RETRY))) {
        const call = players.net.call(id, this.stream);
        if (call) this.wire(id, call, key);
      }
      const live = this.links.get(id);
      if (live?.anchor) live.anchor.position.copy(o.head);
      o.talking = !!live?.analyser && live.analyser.getAverageFrequency() > TALKING;
    });
  }
}
