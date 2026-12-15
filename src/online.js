// Jeu en ligne : connexion directe entre le navigateur de l'hôte et celui de chaque invité (WebRTC, par PeerJS).
//
// L'hôte, qui crée la partie, fait foi : il garde l'état, fait tourner le moteur, lance les dés et joue les
// ordinateurs. Chaque invité affiche l'état reçu et envoie ses intentions. Les sessions ci-dessous ne connaissent
// qu'une connexion abstraite { send, close, on('open' | 'data' | 'close' | 'error') } : les tests leur en
// donnent une en mémoire, le jeu celle de PeerJS (fin du fichier).
//
// Messages, en JSON :
//   invité → hôte : hello { v, name, token }, move { act, i }, ping
//   hôte → invité : welcome { seat, token }, state { game, ui { aiPick, aiDecision, away } }, rolling, ping,
//                   full, version, replaced (place confiée à l'ordinateur), closed

export const PROTOCOL = 2;
const PREFIX = 'meije-';
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // sans 0, o, 1, i, l : un code se dicte sans ambiguïté
const PING = 4000; // chaque côté signale qu'il est là ...
const SILENCE = 12000; // ... et tient la connexion pour perdue après ce silence (téléphone en veille, réseau coupé)
const RETRY = 2500;

const random = (n, alphabet) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => alphabet[x % alphabet.length]).join('');
export const newCode = () => random(6, ALPHABET);
export const newToken = () => random(16, ALPHABET);
export const codeFromHash = (hash) => /^#rejoindre=([a-z0-9]{6})$/.exec(hash ?? '')?.[1] ?? null;
export const linkFor = (code, { origin, pathname, search } = location) => `${origin}${pathname}${search}#rejoindre=${code}`;

/* ---------- messages ----------
   Ce qui arrive de l'autre navigateur n'est jamais cru sur parole : type connu, champs bornés. L'état de
   partie reçu par l'invité est en plus vérifié par main.js, comme une sauvegarde. */

const MOVES = new Set(['roll', 'choose', 'stop', 'next']);
const object = (m) => m !== null && typeof m === 'object' && !Array.isArray(m);
const text = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : null);

export function readGuest(m) {
  if (!object(m)) return null;
  if (m.type === 'ping') return { type: 'ping' };
  if (m.type === 'hello' && Number.isInteger(m.v) && typeof m.name === 'string') return { type: 'hello', v: m.v, name: text(m.name, 18), token: text(m.token, 40) };
  if (m.type === 'move' && MOVES.has(m.act) && (m.i === undefined || (Number.isInteger(m.i) && m.i >= 0 && m.i < 6))) return { type: 'move', act: m.act, i: m.i };
  return null;
}

export function readHost(m) {
  if (!object(m)) return null;
  if (['ping', 'rolling', 'full', 'version', 'replaced', 'closed'].includes(m.type)) return { type: m.type };
  if (m.type === 'welcome' && Number.isInteger(m.seat) && m.seat >= 0 && m.seat < 4 && typeof m.token === 'string') return { type: 'welcome', seat: m.seat, token: text(m.token, 40) };
  if (m.type === 'state' && object(m.game)) {
    const ui = object(m.ui) ? m.ui : {};
    return {
      type: 'state',
      game: m.game,
      ui: {
        aiPick: Number.isInteger(ui.aiPick) ? ui.aiPick : null,
        aiDecision: ['roll', 'stop'].includes(ui.aiDecision) ? ui.aiDecision : null,
        // places des invités déconnectés, pour que chacun sache qui on attend
        away: Array.isArray(ui.away) ? ui.away.filter((x) => Number.isInteger(x) && x >= 0 && x < 4).slice(0, 4) : [],
      },
    };
  }
  return null;
}

/** Tient la connexion pour perdue quand l'autre côté se tait trop longtemps. */
function watch(conn, onSilence) {
  let last = Date.now();
  const timer = setInterval(() => {
    if (Date.now() - last > SILENCE) onSilence();
    else conn.send({ type: 'ping' });
  }, PING);
  return { heard: () => (last = Date.now()), stop: () => clearInterval(timer) };
}

/* ---------- hôte ---------- */

/**
 * Session de l'hôte. listen({ onConnection, onStatus }) ouvre l'écoute et renvoie de quoi la fermer.
 * places() donne les places ouvertes aux invités (couleurs des pions). Chaque place prise reçoit un jeton,
 * gardé dans tokens (place → jeton, à sauvegarder par l'appelant) : seul ce jeton y ramène, après une coupure
 * ou un rechargement. Une personne de plus, quand toutes les places sont prises, reçoit « full ».
 * onJoin(place, nom, nouveau) à chaque arrivée, onMove(place, coup), onPresence() quand quelqu'un arrive ou part.
 * Statuts du service de connexion : starting, ready, offline, unsupported.
 */
export function hostSession({ listen, places, tokens, onJoin, onMove, onPresence, onStatus }) {
  const guests = new Map(); // place → { conn, watcher }
  const placeOf = (conn) => [...guests].find(([, g]) => g.conn === conn)?.[0];
  const drop = (conn) => {
    const seat = placeOf(conn);
    if (seat === undefined) return;
    guests.get(seat).watcher.stop();
    guests.delete(seat);
    onPresence();
  };
  const refuse = (conn, type) => {
    conn.send({ type });
    setTimeout(() => conn.close(), 200); // le temps que le refus parte
  };
  const hello = (conn, msg) => {
    if (msg.v !== PROTOCOL) return refuse(conn, 'version');
    if (placeOf(conn) !== undefined) return; // déjà accueilli
    const open = places();
    let seat = open.find((s) => msg.token && tokens[s] === msg.token);
    const fresh = seat === undefined;
    if (fresh) {
      seat = open.find((s) => !tokens[s]);
      if (seat === undefined) return refuse(conn, 'full');
      tokens[seat] = newToken();
    }
    // le même invité revient alors que son ancienne connexion n'est pas encore tombée : elle est remplacée
    const old = guests.get(seat);
    if (old) {
      old.watcher.stop();
      guests.delete(seat);
      old.conn.close();
    }
    guests.set(seat, { conn, watcher: watch(conn, () => {
      conn.close();
      drop(conn);
    }) });
    conn.send({ type: 'welcome', seat, token: tokens[seat] });
    onPresence();
    onJoin(seat, msg.name, fresh);
  };
  onStatus('starting');
  const stop = listen({
    onStatus,
    onConnection(conn) {
      conn.on('data', (raw) => {
        const msg = readGuest(raw);
        if (!msg) return;
        const seat = placeOf(conn);
        if (seat !== undefined) guests.get(seat).watcher.heard();
        if (msg.type === 'hello') hello(conn, msg);
        else if (msg.type === 'move' && seat !== undefined) onMove(seat, msg);
      });
      conn.on('close', () => drop(conn));
      conn.on('error', () => drop(conn));
    },
  });
  const all = () => [...guests.values()].map((g) => g.conn);
  const quit = (farewell) => {
    for (const g of guests.values()) g.watcher.stop();
    for (const conn of all()) {
      if (!farewell) conn.close();
      else {
        conn.send({ type: 'closed' });
        setTimeout(() => conn.close(), 200);
      }
    }
    guests.clear();
    stop();
  };
  return {
    present: (seat) => guests.has(seat),
    get count() {
      return guests.size;
    },
    send: (msg) => all().forEach((conn) => conn.send(msg)),
    /** La place est rendue (confiée à l'ordinateur) : son jeton ne vaut plus rien. */
    release(seat) {
      delete tokens[seat];
      const g = guests.get(seat);
      if (g) {
        g.watcher.stop();
        guests.delete(seat);
        refuse(g.conn, 'replaced');
      }
    },
    /** La page se ferme ou se recharge : on raccroche sans annoncer la fin, les invités attendront le retour. */
    hangUp: () => quit(false),
    close: () => quit(true),
  };
}

/* ---------- invité ---------- */

/**
 * Session de l'invité. connect() renvoie une connexion vers l'hôte ; elle est retentée tant que la partie
 * n'est pas refusée ou close. hello() donne { name, token } au moment d'ouvrir.
 * Statuts : connecting, connected, unreachable (pas d'hôte), lost, offline, unsupported, full, version, replaced,
 * closed.
 */
export function guestSession({ connect, hello, onMessage, onStatus, retry = RETRY }) {
  let conn = null;
  let watcher = null;
  let timer = null;
  let ended = false;
  let welcomed = false;

  const fail = (c, reason) => {
    if (c !== conn || ended) return;
    conn = null;
    watcher?.stop();
    onStatus(reason === 'unreachable' || reason === 'offline' || reason === 'unsupported' ? reason : welcomed ? 'lost' : 'connecting');
    if (reason !== 'unsupported') timer = setTimeout(attempt, retry);
  };

  function attempt() {
    if (ended) return;
    const c = connect();
    conn = c;
    c.on('open', () => {
      if (c !== conn) return;
      watcher = watch(c, () => {
        c.close();
        fail(c, 'lost');
      });
      c.send({ type: 'hello', v: PROTOCOL, ...hello() });
    });
    c.on('data', (raw) => {
      if (c !== conn) return;
      const msg = readHost(raw);
      if (!msg) return;
      watcher?.heard();
      if (msg.type === 'ping') return;
      if (['full', 'version', 'replaced', 'closed'].includes(msg.type)) {
        ended = true;
        watcher?.stop();
        onStatus(msg.type);
        return;
      }
      if (msg.type === 'welcome') {
        welcomed = true;
        onStatus('connected');
      }
      onMessage(msg);
    });
    c.on('close', () => fail(c, 'lost'));
    c.on('error', (reason) => fail(c, reason));
  }

  onStatus('connecting');
  attempt();
  return {
    send: (msg) => conn?.send(msg),
    hangUp() {
      this.close();
    },
    close() {
      ended = true;
      clearTimeout(timer);
      watcher?.stop();
      conn?.close();
      conn = null;
    },
  };
}

/* ---------- PeerJS ----------
   Chargé seulement pour le jeu en ligne. VITE_PEER_HOST (et VITE_PEER_PORT, VITE_PEER_PATH) désigne un serveur
   PeerJS à soi, pour les essais en local ; sinon, le service public de PeerJS met les navigateurs en relation. */

function peerOptions() {
  const env = import.meta.env ?? {};
  if (!env.VITE_PEER_HOST) return { debug: 0 };
  return { host: env.VITE_PEER_HOST, port: Number(env.VITE_PEER_PORT || 9000), path: env.VITE_PEER_PATH || '/', secure: false, debug: 0, config: { iceServers: [] } };
}

const loadPeer = () => import('peerjs').then((m) => m.Peer ?? m.default);
const NETWORK = ['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id'];

/** Connexion PeerJS vue par les sessions. */
function wrap(dc) {
  return {
    send: (msg) => dc.open && dc.send(msg),
    close: () => dc.close(),
    on: (event, fn) => dc.on(event, event === 'error' ? () => fn('lost') : fn),
  };
}

/** Écoute de l'hôte, sous l'identifiant tiré du code de la partie. */
export function peerListen(code) {
  return ({ onConnection, onStatus }) => {
    let peer = null;
    let timer = null;
    let stopped = false;
    const start = async () => {
      const Peer = await loadPeer().catch(() => null);
      if (stopped) return;
      if (!Peer) {
        onStatus('offline'); // le module n'a pas pu être chargé : pas de réseau
        timer = setTimeout(start, 3000);
        return;
      }
      peer = new Peer(PREFIX + code, peerOptions());
      peer.on('open', () => onStatus('ready'));
      peer.on('connection', (dc) => onConnection(wrap(dc)));
      peer.on('disconnected', () => !stopped && setTimeout(() => !stopped && !peer.destroyed && peer.reconnect(), 2000));
      peer.on('error', (err) => {
        if (stopped) return;
        if (err.type === 'browser-incompatible') return onStatus('unsupported');
        if (!NETWORK.includes(err.type)) return;
        // après un rechargement, le service garde un moment l'identifiant précédent : on réessaie
        onStatus('offline');
        peer.destroy();
        timer = setTimeout(start, 3000);
      });
    };
    start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      peer?.destroy();
    };
  };
}

/** Côté invité : connect() pour la session, destroy() en quittant. */
export function peerJoin(code) {
  let peer = null;
  let current = null; // la tentative en cours, prévenue des erreurs signalées par le pair
  const ready = async () => {
    if (peer && !peer.destroyed && peer.open) return peer;
    const Peer = await loadPeer().catch(() => null);
    if (!Peer) throw 'offline';
    peer?.destroy();
    peer = new Peer(peerOptions());
    return new Promise((resolve, reject) => {
      peer.once('open', () => resolve(peer));
      peer.on('error', (err) => {
        const reason = err.type === 'peer-unavailable' ? 'unreachable' : err.type === 'browser-incompatible' ? 'unsupported' : NETWORK.includes(err.type) ? 'offline' : 'lost';
        if (reason === 'offline') peer.destroy();
        reject(reason);
        current?.(reason);
      });
    });
  };
  return {
    connect() {
      const handlers = { open: [], data: [], close: [], error: [] };
      const emit = (event, value) => handlers[event].forEach((fn) => fn(value));
      let dc = null;
      current = (reason) => emit('error', reason);
      ready().then((p) => {
        dc = p.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        dc.on('open', () => emit('open'));
        dc.on('data', (d) => emit('data', d));
        dc.on('close', () => emit('close'));
        dc.on('error', () => emit('error', 'lost'));
      }, (reason) => emit('error', reason));
      return {
        send: (msg) => dc?.open && dc.send(msg),
        close: () => dc?.close(),
        on: (event, fn) => handlers[event].push(fn),
      };
    },
    destroy: () => peer?.destroy(),
  };
}
