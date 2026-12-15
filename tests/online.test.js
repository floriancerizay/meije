import test from 'node:test';
import assert from 'node:assert/strict';
import { hostSession, guestSession, readGuest, readHost, codeFromHash, newCode, PROTOCOL } from '../src/online.js';

/* Réseau en mémoire : chaque connexion a deux bouts, les messages passent par JSON et arrivent plus tard,
   comme sur une vraie connexion. */
function network() {
  let listener = null;
  const end = () => {
    const handlers = { open: [], data: [], close: [], error: [] };
    const self = {
      other: null,
      closed: false,
      emit: (event, value) => handlers[event].forEach((fn) => fn(value)),
      on: (event, fn) => handlers[event].push(fn),
      send(msg) {
        if (self.closed) return;
        const copy = JSON.parse(JSON.stringify(msg));
        setTimeout(() => !self.other.closed && self.other.emit('data', copy));
      },
      close() {
        if (self.closed) return;
        self.closed = self.other.closed = true;
        setTimeout(() => {
          self.emit('close');
          self.other.emit('close');
        });
      },
    };
    return self;
  };
  return {
    listen({ onConnection, onStatus }) {
      listener = { onConnection };
      setTimeout(() => onStatus('ready'));
      return () => (listener = null);
    },
    connect() {
      const guest = end();
      const host = end();
      guest.other = host;
      host.other = guest;
      setTimeout(() => {
        if (!listener) return guest.emit('error', 'unreachable');
        listener.onConnection(host);
        guest.emit('open');
      });
      return guest;
    },
  };
}

const until = async (cond, ms = 1000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('délai dépassé');
    await new Promise((r) => setTimeout(r, 5));
  }
};

function host(net, places = [1], tokens = {}) {
  const log = { status: [], joins: [], moves: [], presence: [] };
  const session = hostSession({
    listen: net.listen,
    places: () => places,
    tokens,
    onStatus: (s) => log.status.push(s),
    onJoin: (seat, name, fresh) => log.joins.push([seat, name, fresh]),
    onMove: (seat, m) => log.moves.push([seat, m]),
    onPresence: () => log.presence.push(places.filter((p) => session.present(p))),
  });
  return { session, log, tokens };
}

function guest(net, name, token) {
  const log = { status: [], messages: [] };
  let conn = null;
  const session = guestSession({
    connect: () => (conn = net.connect()),
    hello: () => ({ name, token }),
    onStatus: (s) => log.status.push(s),
    onMessage: (m) => log.messages.push(m),
    retry: 10,
  });
  return { session, log, conn: () => conn };
}

const connected = (g) => g.log.status.at(-1) === 'connected';

test('en ligne : l\'invité rejoint, reçoit sa place et envoie ses coups', async () => {
  const net = network();
  const h = host(net);
  await until(() => h.log.status.includes('ready'));
  const g = guest(net, 'Camille');
  await until(() => connected(g));
  assert.deepEqual(h.log.joins, [[1, 'Camille', true]]);
  assert.deepEqual(h.log.presence.at(-1), [1]);
  assert.deepEqual(g.log.messages[0], { type: 'welcome', seat: 1, token: h.tokens[1] });
  g.session.send({ type: 'move', act: 'choose', i: 2 });
  g.session.send({ type: 'move', act: 'tricher' }); // ignoré
  g.session.send({ type: 'move', act: 'rematch' }); // la revanche revient à l'hôte
  await until(() => h.log.moves.length === 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(h.log.moves, [[1, { type: 'move', act: 'choose', i: 2 }]]);
  h.session.send({ type: 'state', game: { phase: 'roll' }, ui: { aiPick: 'x', away: [2, 9] } });
  await until(() => g.log.messages.length === 2);
  assert.deepEqual(g.log.messages[1], { type: 'state', game: { phase: 'roll' }, ui: { aiPick: null, aiDecision: null, away: [2] } });
  g.session.close();
  h.session.close();
});

test('en ligne : trois invités, chacun sa place ; un de plus trouve la partie complète', async () => {
  const net = network();
  const h = host(net, [1, 2, 3]);
  const guests = ['Camille', 'Dominique', 'Eden'].map((n) => guest(net, n));
  await until(() => guests.every(connected));
  const seats = guests.map((g) => g.log.messages[0].seat).sort();
  assert.deepEqual(seats, [1, 2, 3]);
  // chaque coup arrive avec la place de qui l'envoie
  guests[0].session.send({ type: 'move', act: 'roll' });
  await until(() => h.log.moves.length === 1);
  assert.equal(h.log.moves[0][0], guests[0].log.messages[0].seat);
  // l'état part à tous
  h.session.send({ type: 'rolling' });
  await until(() => guests.every((g) => g.log.messages.some((m) => m.type === 'rolling')));
  const intruder = guest(net, 'Fred', 'mauvais');
  await until(() => intruder.log.status.at(-1) === 'full');
  // un invité peut remplacer sa propre connexion avec son jeton
  const { seat, token } = guests[1].log.messages[0];
  const again = guest(net, 'Dominique', token);
  await until(() => connected(again));
  assert.equal(again.log.messages[0].seat, seat);
  assert.equal(h.session.count, 3);
  for (const g of [...guests, intruder, again]) g.session.close();
  h.session.close();
});

test('en ligne : après une coupure, l\'invité se reconnecte seul, à sa place', async () => {
  const net = network();
  const h = host(net, [1, 2]);
  const first = guest(net, 'Camille');
  await until(() => connected(first));
  const g = guest(net, 'Dominique');
  await until(() => connected(g));
  const seat = g.log.messages[0].seat;
  // l'invité garde son jeton entre deux tentatives, comme le jeu le fait dans le stockage du navigateur
  const token = g.log.messages[0].token;
  g.session.close();
  const back = guest(net, 'Dominique', token);
  await until(() => connected(back));
  assert.equal(back.log.messages[0].seat, seat);
  back.conn().close(); // panne
  await until(() => back.log.status.includes('lost'));
  await until(() => connected(back) && h.session.present(seat));
  for (const s of [first, back]) s.session.close();
  h.session.close();
});

test('en ligne : une place rendue à l\'ordinateur ne ramène plus son invité', async () => {
  const net = network();
  const places = [1, 2];
  const h = host(net, places);
  const g = guest(net, 'Camille');
  await until(() => connected(g));
  const { seat, token } = g.log.messages[0];
  places.splice(places.indexOf(seat), 1);
  h.session.release(seat);
  await until(() => g.log.status.at(-1) === 'replaced');
  assert.equal(h.tokens[seat], undefined);
  const back = guest(net, 'Camille', token);
  await until(() => connected(back)); // la place restante, toute neuve
  assert.notEqual(back.log.messages[0].seat, seat);
  const late = guest(net, 'Camille', token);
  await until(() => late.log.status.at(-1) === 'full');
  for (const s of [g, back, late]) s.session.close();
  h.session.close();
});

test('en ligne : sans hôte, l\'invité réessaie ; fin de partie annoncée', async () => {
  const net = network();
  const g = guest(net, 'Camille');
  await until(() => g.log.status.filter((s) => s === 'unreachable').length >= 2);
  const h = host(net);
  await until(() => connected(g));
  h.session.close();
  await until(() => g.log.status.at(-1) === 'closed');
  g.session.close();
});

test('en ligne : version différente refusée', async () => {
  const net = network();
  const h = host(net);
  const conn = net.connect();
  const got = [];
  conn.on('open', () => conn.send({ type: 'hello', v: PROTOCOL + 1, name: 'X' }));
  conn.on('data', (m) => got.push(m));
  await until(() => got.length === 1);
  assert.deepEqual(got, [{ type: 'version' }]);
  assert.deepEqual(h.log.joins, []);
  h.session.close();
});

test('en ligne : messages vérifiés, codes de partie', () => {
  assert.equal(readGuest(null), null);
  assert.equal(readGuest({ type: 'move', act: 'roll', i: 9 }), null);
  assert.equal(readGuest({ type: 'hello', v: 1 }), null);
  assert.deepEqual(readGuest({ type: 'hello', v: 1, name: '  Un nom beaucoup trop long pour la case  ' }).name, 'Un nom beaucoup tr');
  assert.equal(readHost({ type: 'welcome', seat: 7, token: 'x' }), null);
  assert.equal(readHost({ type: 'state', game: [] }), null);
  assert.match(newCode(), /^[a-z2-9]{6}$/);
  assert.equal(codeFromHash('#rejoindre=k7m2qx'), 'k7m2qx');
  assert.equal(codeFromHash('#rejoindre=k7m2qx<script>'), null);
});
