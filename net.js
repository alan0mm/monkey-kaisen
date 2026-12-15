// Multijoueur de Monkey Kaisen, avec PeerJS (les casques se parlent directement).
// Une salle = un code. Le premier joueur qui entre le code devient l'« hôte » de la salle :
// les autres se connectent à lui, et il renvoie à tout le monde ce que chacun envoie.
// Si l'hôte part, un autre joueur reprend sa place tout seul.
// window.Peer vient de <script src="https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js">.

const PREFIX = 'monkey-kaisen-salle-';

// allow(msg, id) : (hôte) ce message d'un joueur est-il permis ? (sinon il n'est ni lu ni relayé)
export function createNet({ onMessage, onStatus, onPeerJoin, onPeerLeave, allow }) {
  const N = {
    code: null,          // le code de la salle (null = hors ligne)
    isHost: false,
    myId: null,
    status: 'hors ligne',
    conns: new Map(),    // (hôte) les joueurs connectés à moi
    host: null,          // (joueur) ma connexion à l'hôte
  };
  let gen = 0;           // chaque nouvelle tentative ignore les vieux évènements
  let peer = null;
  const setStatus = s => { N.status = s; onStatus && onStatus(s); };

  function reset() {
    gen++;
    if (peer) { try { peer.destroy(); } catch (e) { /* déjà fermé */ } }
    peer = null;
    N.conns.forEach((c, id) => onPeerLeave && onPeerLeave(id));
    N.conns.clear();
    N.host = null;
    N.isHost = false;
    N.myId = null;
  }

  // code = ce qu'on affiche ; key = la vraie salle (le code + le mode de jeu : chaque mode a ses salles)
  N.join = (code, key) => {
    reset();
    N.code = String(code);
    N.key = String(key || code);
    if (!window.Peer) { setStatus('erreur : réseau pas chargé'); return; }
    claim();
  };
  N.leave = () => { reset(); N.code = null; setStatus('hors ligne'); };

  // essayer de devenir l'hôte ; si quelqu'un l'est déjà, on se connecte à lui
  // (reset d'abord : jamais deux connexions à la fois, et on oublie qu'on était hôte)
  function claim() {
    reset();
    const g = gen;
    let opened = false;
    setStatus('connexion…');
    const p = peer = new window.Peer(PREFIX + N.key);
    p.on('open', id => {
      if (g !== gen) return;
      opened = true;
      N.isHost = true; N.myId = id;
      setStatus('connecté');
    });
    p.on('connection', c => { if (g === gen) wire(c, g); });
    p.on('call', call => { if (g === gen && N.onCall) N.onCall(call); else call.close(); });   // chat vocal
    p.on('error', err => {
      if (g !== gen) return;
      if (!opened) {
        if (err.type === 'unavailable-id') joinAsClient();
        else retryLater(g, err);
        return;
      }
      // déjà hôte : les joueurs connectés le restent, même si le serveur PeerJS ne répond plus (keepAlive s'en occupe)
      console.warn('réseau (hôte) :', err.type, err);
      if (err.type === 'unavailable-id' && !N.conns.size) retryLater(g, err);   // quelqu'un a pris mon code et je suis seul : je le rejoins
    });
    keepAlive(p, g);
  }

  function joinAsClient() {
    reset();
    const g = gen;
    const hostId = PREFIX + N.key;
    let opened = false;
    const p = peer = new window.Peer();
    p.on('call', call => { if (g === gen && N.onCall) N.onCall(call); else call.close(); });   // chat vocal
    p.on('open', id => {
      if (g !== gen || opened) return;                      // (« open » revient aussi après une reconnexion)
      opened = true;
      N.myId = id;
      N.host = p.connect(hostId, { reliable: true });
      wire(N.host, g);
      // l'hôte ne décroche pas : on recommence
      setTimeout(() => { if (g === gen && !N.host.open) retryLater(g, { type: 'host-timeout' }); }, 15000);
    });
    p.on('error', err => {
      if (g !== gen) return;
      if (N.host && N.host.open) { console.warn('réseau :', err.type, err); return; }   // la partie marche : un appel vocal raté n'est pas grave
      if (!opened) { retryLater(g, err); return; }
      if (err.type === 'peer-unavailable') {
        // c'est l'hôte qui n'existe plus (et pas un joueur qu'on appelait) : on essaie de prendre sa place
        if (String(err.message).endsWith(hostId)) takeOver();
      } else if (err.type !== 'network') retryLater(g, err);
    });
    keepAlive(p, g);
  }

  // le serveur PeerJS a coupé : on s'y rebranche toutes les 2 s (les joueurs déjà connectés ne sont pas touchés)
  function keepAlive(p, g) {
    p.on('disconnected', () => {
      setTimeout(() => {
        if (g !== gen || p.destroyed || !p.disconnected) return;
        try { p.reconnect(); } catch (e) { /* rien */ }
      }, 2000);
    });
  }

  // reprendre la salle (petit délai au hasard pour ne pas tous y aller en même temps)
  function takeOver() {
    reset();
    const g = gen;
    setTimeout(() => { if (g === gen && N.code) claim(); }, 200 + Math.random() * 800);
  }

  function retryLater(g, err) {
    if (g !== gen) return;
    console.warn('réseau :', err && err.type, err);
    reset();
    const g2 = gen;
    setStatus('erreur réseau, on réessaie…');
    setTimeout(() => { if (g2 === gen && N.code) claim(); }, 3000);
  }

  function wire(c, g) {
    c.on('open', () => {
      if (g !== gen) return;
      N.lastRecv = Date.now();
      if (N.isHost) { N.conns.set(c.peer, c); onPeerJoin && onPeerJoin(c.peer); }
      else setStatus('connecté');
    });
    c.on('data', msg => {
      if (g !== gen || !msg || typeof msg !== 'object') return;
      N.lastRecv = Date.now();
      if (N.isHost) {
        if (N.conns.get(c.peer) !== c) return;
        msg.from = c.peer;                                  // l'hôte sait qui parle
        if (allow && !allow(msg, c.peer)) return;           // message interdit ou mal fait : on le jette
        N.conns.forEach((o, id) => { if (id !== c.peer && o.open) o.send(msg); });
      }
      try { onMessage(msg); } catch (e) { console.warn('message illisible :', msg.t, e); }
    });
    const gone = () => {
      if (g !== gen) return;
      if (N.isHost) {
        if (N.conns.get(c.peer) !== c) return;
        N.conns.delete(c.peer);
        try { c.close(); } catch (e) { /* rien */ }
        onPeerLeave && onPeerLeave(c.peer);
      } else {
        // l'hôte est parti : quelqu'un doit reprendre la salle
        setStatus('l’hôte est parti, on reprend…');
        takeOver();
      }
    };
    c.on('close', gone);
    c.on('error', gone);
  }

  // envoyer à tout le monde (l'hôte envoie à chacun, un joueur envoie à l'hôte qui relaie)
  N.send = msg => {
    msg.from = N.myId;
    if (N.isHost) N.conns.forEach(c => { if (c.open) c.send(msg); });
    else if (N.host && N.host.open) N.host.send(msg);
  };
  // (hôte) envoyer à un seul joueur
  N.sendTo = (id, msg) => {
    msg.from = N.myId;
    const c = N.conns.get(id);
    if (c && c.open) c.send(msg);
  };
  N.online = () => !!N.myId && (N.isHost || (N.host && N.host.open));
  // (hôte) fermer la connexion d'un joueur (salle pleine)
  N.kick = id => { const c = N.conns.get(id); if (c) { try { c.close(); } catch (e) { /* rien */ } } };
  // chat vocal : appeler un joueur (directement, sans passer par l'hôte) pour lui envoyer ma voix
  N.call = (id, stream) => (peer && !peer.destroyed && N.myId ? peer.call(id, stream) : null);
  N.onCall = null;

  // l'hôte ne répond plus du tout (casque éteint, wifi coupé) alors que la connexion a l'air ouverte :
  // au bout de 15 s sans rien recevoir, on considère qu'il est parti et quelqu'un reprend la salle
  N.lastRecv = 0;
  setInterval(() => {
    if (N.isHost || !N.code || !N.host || !N.host.open) return;
    if (Date.now() - N.lastRecv < 15000) return;
    setStatus('l’hôte ne répond plus, on reprend…');
    takeOver();
  }, 1000);
  return N;
}
