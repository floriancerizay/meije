import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, optionsFor, choose, stop, canStop, roll, endBust, hasWon, goalOf, winningColumns, piecesLeft, COLUMNS } from '../src/game.js';
import { chooseOption, shouldStop } from '../src/ai.js';

const game = (options) => newGame([{ name: 'A', seat: 0, kind: 'human' }, { name: 'B', seat: 1, kind: 'human' }], options);
const sums = (s, dice) => optionsFor(s, dice).map((o) => o.sums.join('+')).sort();
const at = (s, phase, extra = {}) => Object.assign(structuredClone(s), { phase }, extra);
const seq = (...values) => { let i = 0; return () => values[i++ % values.length]; };

test('trois appariements, doublons fusionnés', () => {
  assert.deepEqual(sums(game(), [1, 1, 1, 1]), ['2+2']);
  assert.deepEqual(sums(game(), [1, 2, 3, 4]), ['3+7', '4+6', '5+5']);
});

test('dernier grimpeur : deux sommes neuves deviennent deux choix séparés', () => {
  const s = at(game(), 'choose', { climbers: { 2: 1, 3: 1 } });
  assert.deepEqual(sums(s, [2, 2, 3, 3]), ['4', '5+5', '6']);
  assert.equal(optionsFor(s, [2, 2, 3, 3]).find((o) => o.sums[0] === 4).blocked, 6);
});

test('voie conquise fermée pour tous', () => {
  const s = game();
  s.claimed[7] = 1;
  assert.deepEqual(sums(s, [3, 4, 3, 4]), ['6+8']);
});

test('double à une case du sommet : un seul pas', () => {
  const s = game();
  s.players[0].progress[2] = 2;
  const options = optionsFor(s, [1, 1, 1, 1]);
  assert.deepEqual(options.map((o) => o.sums), [[2]]);
  assert.equal(choose(at(s, 'choose', { options }), 0).climbers[2], 3);
});

test('arrêt : consolide, conquiert et retire les pions adverses', () => {
  let s = game();
  s.players[0].progress[12] = 2;
  s.players[1].progress[12] = 1;
  s = at(s, 'choose', { options: optionsFor(s, [6, 6, 1, 1]) });
  s = stop(choose(s, s.options.findIndex((o) => o.sums.includes(12))));
  assert.equal(s.claimed[12], 0);
  assert.equal(s.players[1].progress[12], 0);
  assert.equal(s.current, 1);
  assert.equal(piecesLeft(s, 0), 7); // pions posés sur le 2 et au sommet du 12
  assert.equal(piecesLeft(s, 1), 9); // le pion retiré revient en réserve
});

test('neuf pions : sans pion en réserve, pas de voie neuve', () => {
  let s = game();
  for (const c of [2, 3, 4, 5, 6, 8, 9, 10]) s.players[0].progress[c] = 1;
  assert.equal(piecesLeft(s, 0), 1);
  // 7 et 11 seraient deux voies neuves : chacune peut s'ouvrir, pas les deux ensemble
  assert.deepEqual(sums(s, [3, 4, 5, 6]), ['11', '7', '8+10', '9+9']);
  // le dernier pion est promis au grimpeur du 12 : le 7 reste fermé, les voies tenues avancent
  s = at(s, 'decide', { climbers: { 12: 1 } });
  assert.deepEqual(sums(s, [1, 1, 3, 4]), ['2', '4+5']);
});

test('chute : la progression du tour est perdue', () => {
  let s = at(game(), 'decide', { climbers: { 2: 1, 3: 1, 12: 1 } });
  s = roll(s, seq(0.5)); // 4, 4, 4, 4 : seulement la voie 8
  assert.equal(s.phase, 'bust');
  s = endBust(s);
  assert.deepEqual(s.climbers, {});
  assert.equal(s.players[0].progress[2], 0);
});

test('victoire : trois sommets, ou selon le nombre de joueurs en variante', () => {
  const claimed = (cols) => Object.fromEntries(COLUMNS.map((c) => [c, cols.includes(c) ? 0 : null]));
  const won = (cols, n, scaledGoal) => hasWon(claimed(cols), 0, goalOf({ players: Array(n), scaledGoal }));
  assert.equal(won([2, 4], 2, false), false);
  assert.equal(won([2, 4, 6], 2, false), true);
  // à deux : cinq sommets, ou trois voisins
  assert.equal(won([2, 4, 6], 2, true), false);
  assert.equal(won([6, 7, 8], 2, true), true);
  assert.equal(won([10, 11, 12], 2, true), true);
  assert.equal(won([2, 4, 6, 8], 2, true), false);
  assert.equal(won([2, 4, 6, 8, 10], 2, true), true);
  // à trois : quatre sommets, voisins ou non ; à quatre : trois
  assert.equal(won([6, 7, 8], 3, true), false);
  assert.equal(won([2, 4, 6, 8], 3, true), true);
  assert.equal(won([2, 4, 6], 4, true), true);
});

test('coup hors phase : l\'état revient inchangé', () => {
  const s = game();
  assert.equal(choose(s, 0), s); // pas de paire à choisir avant le lancer
  assert.equal(stop(s), s);
  assert.equal(endBust(s), s);
  const choosing = roll(s, seq(0.5));
  assert.equal(choose(choosing, 9), choosing); // paire inexistante
  assert.equal(roll(choosing), choosing); // il faut d'abord choisir
  const over = at(s, 'over', { winner: 0 });
  assert.equal(roll(over), over);
});

test('variante saute-mouton : le grimpeur enjambe les pions adverses', () => {
  for (const [leapfrog, expected] of [[false, 2], [true, 4]]) {
    const s = newGame(['A', 'B', 'C'].map((name, seat) => ({ name, seat, kind: 'human' })), { leapfrog });
    s.players.forEach((p, i) => (p.progress[7] = i + 1)); // A en 1, B en 2, C en 3
    const options = optionsFor(s, [3, 4, 1, 1]);
    assert.equal(choose(at(s, 'choose', { options }), options.findIndex((o) => o.sums.includes(7))).climbers[7], expected);
  }
});

test('variante pas de halte partagée : arrêt interdit sur la case d\'un adversaire', () => {
  for (const [noSharedStop, allowed] of [[false, true], [true, false]]) {
    const s = at(newGame(['A', 'B'].map((name, seat) => ({ name, seat, kind: 'human' })), { noSharedStop }), 'decide', { climbers: { 7: 3, 8: 1 } });
    s.players[1].progress[7] = 3;
    assert.equal(canStop(s), allowed);
    assert.equal(stop(s) === s, !allowed); // refusé : l'état ne change pas
    if (!allowed) assert.equal(shouldStop(s, 'prudent'), false); // l'ordinateur relance
    s.players[1].progress[7] = 4;
    assert.equal(canStop(s), true);
  }
});

test('parties entre ordinateurs : toujours terminées', () => {
  let seed = 7;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const wins = [0, 0, 0];
  for (let n = 0; n < 60; n++) {
    let s = newGame(['prudent', 'equilibre', 'intrepide'].map((level, i) => ({ name: level, seat: i, kind: 'ai', level })), { leapfrog: n % 3 === 1, noSharedStop: n % 3 === 2 });
    for (let guard = 0; s.phase !== 'over' && guard < 50000; guard++) {
      if (s.phase === 'roll') s = roll(s, rng);
      else if (s.phase === 'choose') s = choose(s, chooseOption(s, s.players[s.current].level));
      else if (s.phase === 'decide') s = shouldStop(s, s.players[s.current].level) ? stop(s) : roll(s, rng);
      else s = endBust(s);
    }
    assert.equal(s.phase, 'over');
    wins[s.winner]++;
  }
  console.log('victoires prudent / équilibré / intrépide :', wins.join(' / '));
});

test('ordinateur intrépide : ne s\'arrête qu\'avec un sommet', () => {
  const s = at(game(), 'decide', { climbers: { 6: 10, 7: 12, 8: 10 } });
  assert.equal(shouldStop(s, 'intrepide'), false); // trois grimpeurs à un pas du sommet : il relance
  assert.equal(shouldStop(at(s, 'decide', { climbers: { 2: 3 } }), 'intrepide'), true);
});

const duel = (options) => newGame([{ name: 'A', seat: 0, kind: 'ai', level: 'perspicace' }, { name: 'B', seat: 1, kind: 'ai', level: 'equilibre' }], options);

test('ordinateur perspicace : à choisir entre deux voies engagées, il prend la plus rare', () => {
  // 1+5 et 2+2 : la voie 6 ou, par l'autre appariement, la voie 7 ; les voies 3 et 4 n'ont pas de grimpeur
  const s = at(duel(), 'choose', { climbers: { 6: 2, 7: 2, 12: 1 }, dice: [1, 5, 2, 2] });
  s.options = optionsFor(s, s.dice);
  assert.deepEqual(s.options.map((o) => o.sums), [[6], [7]]);
  assert.equal(chooseOption(s, 'perspicace'), 0);
});

test('ordinateur perspicace : relance sans risque, s\'arrête quand tout est à perdre', () => {
  assert.equal(shouldStop(at(duel(), 'decide', { climbers: { 7: 1 } }), 'perspicace'), false); // aucune chute possible
  const s = at(duel(), 'decide', { climbers: { 2: 2, 3: 4, 12: 2 } }); // trois voies rares presque gravies
  assert.equal(shouldStop(s, 'perspicace'), true);
  Object.assign(s.claimed, { 4: 0, 10: 0 });
  assert.equal(shouldStop(at(s, 'decide', { climbers: { 2: 3 } }), 'perspicace'), true); // le sommet 2 fait gagner
});

test('ordinateur perspicace : ses coups sont permis dans toutes les variantes', () => {
  let seed = 11;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const variants = [{}, { leapfrog: true }, { noSharedStop: true }, { scaledGoal: true }, { leapfrog: true, noSharedStop: true, scaledGoal: true }];
  for (const options of variants) {
    let s = duel(options);
    for (let guard = 0; s.phase !== 'over' && guard < 50000; guard++) {
      const { level } = s.players[s.current];
      if (s.phase === 'roll') s = roll(s, rng);
      else if (s.phase === 'choose') {
        const index = chooseOption(s, level);
        assert.ok(s.options[index]);
        s = choose(s, index);
      } else if (s.phase === 'decide') {
        const halt = shouldStop(s, level);
        assert.ok(!halt || canStop(s));
        s = halt ? stop(s) : roll(s, rng);
      } else s = endBust(s);
    }
    assert.equal(s.phase, 'over');
  }
});

test('voies de la victoire : les voisines, sinon tous les sommets', () => {
  const s = Object.assign(game({ scaledGoal: true }), { phase: 'over', winner: 0 });
  Object.assign(s.claimed, { 2: 0, 6: 0, 7: 0, 8: 0, 12: 1 });
  assert.deepEqual(winningColumns(s), [6, 7, 8]);
  Object.assign(s.claimed, { 7: 1, 4: 0, 10: 0 });
  assert.deepEqual(winningColumns(s), [2, 4, 6, 8, 10]);
  // sans la variante, les voisines ne comptent pas : tous les sommets du vainqueur
  assert.deepEqual(winningColumns({ ...s, scaledGoal: false }), [2, 4, 6, 8, 10]);
  Object.assign(s.claimed, { 7: 0, 4: null, 10: null });
  assert.deepEqual(winningColumns({ ...s, scaledGoal: false }), [2, 6, 7, 8]);
});

test('pas montés et pas perdus en chute', () => {
  let s = game({ leapfrog: true });
  s.players[1].progress[6] = 1;
  s = choose(roll(s, seq(0, 0.99, 0.6, 0.6)), 0); // 1 6 4 4 : 7 et 8
  s = choose(roll(s, seq(0.2, 0.6, 0.2, 0.6)), 0); // 2 4 2 4 : 6 et 6, la case 1 enjambée
  assert.deepEqual(s.climbers, { 6: 3, 7: 1, 8: 1 });
  assert.equal(s.players[0].steps, 5);
  s = roll(s, seq(0)); // 1 1 1 1 : chute
  assert.equal(s.phase, 'bust');
  assert.deepEqual([s.players[0].steps, s.players[0].lost], [5, 5]);
});
