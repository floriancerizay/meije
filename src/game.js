// Règles de Meije. Fonctions pures : chaque action renvoie un nouvel état.

export const COLUMNS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
export const HEIGHTS = { 2: 3, 3: 5, 4: 7, 5: 9, 6: 11, 7: 13, 8: 11, 9: 9, 10: 7, 11: 5, 12: 3 };
export const MAX_CLIMBERS = 3;
export const PIECES = 9;

const PAIRINGS = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
const byColumn = (value) => Object.fromEntries(COLUMNS.map((c) => [c, value]));
const climbing = (s) => Object.keys(s.climbers).map(Number);
export const current = (s) => s.players[s.current];

/** Conjugue à la deuxième personne quand un joueur s'appelle « Vous ». */
const says = (name, il, vous) => (name.trim().toLowerCase() === 'vous' ? `Vous ${vous}` : `${name} ${il}`);

/**
 * Variantes : leapfrog, un grimpeur enjambe les pions adverses ;
 * noSharedStop, on ne peut pas s'arrêter tant qu'un grimpeur partage la case d'un pion adverse ;
 * scaledGoal, l'objectif dépend du nombre de joueurs (voir goalOf).
 */
export function newGame(players, { leapfrog = false, noSharedStop = false, scaledGoal = false } = {}) {
  return {
    players: players.map((p) => ({ ...p, progress: byColumn(0), busts: 0, longest: 0, steps: 0, lost: 0 })), // chutes, plus longue série de lancers, pas montés et pas perdus en chute
    claimed: byColumn(null),
    leapfrog,
    noSharedStop,
    scaledGoal,
    current: 0,
    turn: 1,
    rolls: 0,
    phase: 'roll', // roll | choose | decide | bust | over
    climbers: {},
    dice: null,
    options: [],
    winner: null,
    log: [],
  };
}

/* ---------- déplacements ---------- */

const occupied = (s, col, step) => s.players.some((p, i) => i !== s.current && p.progress[col] === step);

function nextStep(s, col, pos) {
  let step = pos + 1;
  if (s.leapfrog) while (step < HEIGHTS[col] && occupied(s, col, step)) step++;
  return step;
}

/** Grimpeurs après avoir joué les sommes dans l'ordre, ou null si c'est impossible. */
function advance(s, sums) {
  const climbers = { ...s.climbers };
  const { progress } = current(s);
  // une voie neuve demande un pion en réserve, pour l'y poser à l'arrêt
  const spare = () => piecesLeft(s, s.current) - Object.keys(climbers).filter((c) => !progress[c]).length;
  for (const col of sums) {
    const pos = climbers[col] ?? progress[col];
    const fresh = !(col in climbers);
    const full = fresh && (Object.keys(climbers).length >= MAX_CLIMBERS || (!pos && spare() <= 0));
    if (s.claimed[col] !== null || pos >= HEIGHTS[col] || full) return null;
    climbers[col] = nextStep(s, col, pos);
  }
  return climbers;
}

/**
 * Choix offerts par quatre dés : { sums, pairing, blocked }. Chaque appariement donne ses deux sommes ;
 * si elles ne passent pas ensemble, chaque somme jouable devient un choix seul et l'autre est « blocked ».
 */
export function optionsFor(s, dice) {
  const found = new Map();
  for (const pairing of PAIRINGS) {
    const sums = pairing.map(([a, b]) => dice[a] + dice[b]);
    const choices = advance(s, sums) ? [sums] : [...new Set(sums)].filter((c) => advance(s, [c])).map((c) => [c]);
    for (const c of choices) {
      const key = [...c].sort((a, b) => a - b).join('+');
      const blocked = c.length === 2 ? null : sums[0] === c[0] ? sums[1] : sums[0];
      if (!found.has(key)) found.set(key, { sums: c, pairing, blocked });
    }
  }
  return [...found.values()];
}

/* ---------- actions ----------
   Un coup qui n'est pas permis à cette phase renvoie l'état reçu, inchangé. */

function log(s, text, kind, col) {
  s.log = [...s.log.slice(-29), { text, kind, player: s.current, col }];
}

function nextPlayer(s) {
  s.current = (s.current + 1) % s.players.length;
  if (s.current === 0) s.turn++;
  return Object.assign(s, { phase: 'roll', climbers: {}, lastDice: s.dice, dice: null, options: [], rolls: 0 });
}

export function roll(prev, rng = Math.random) {
  if (prev.phase !== 'roll' && prev.phase !== 'decide') return prev;
  const s = structuredClone(prev);
  s.dice = Array.from({ length: 4 }, () => 1 + Math.floor(rng() * 6));
  s.rolls++;
  s.options = optionsFor(s, s.dice);
  s.phase = s.options.length ? 'choose' : 'bust';
  const me = current(s);
  me.longest = Math.max(me.longest ?? 0, s.rolls);
  if (s.phase === 'bust') me.busts = (me.busts ?? 0) + 1;
  if (s.phase === 'bust') me.lost = (me.lost ?? 0) + stepsAtRisk(s);
  if (s.phase === 'bust') log(s, `${says(current(s).name, 'chute', 'chutez')} : les grimpeurs redescendent.`, 'bust');
  return s;
}

export function choose(prev, index) {
  if (prev.phase !== 'choose' || !prev.options[index]) return prev;
  const s = structuredClone(prev);
  Object.assign(s, { climbers: advance(s, s.options[index].sums), options: [], phase: 'decide' });
  // pas comptés en cases : au saute-mouton, une case enjambée compte comme un pas
  current(s).steps = (current(s).steps ?? 0) + stepsAtRisk(s) - stepsAtRisk(prev);
  return s;
}

export const endBust = (prev) => (prev.phase === 'bust' ? nextPlayer(structuredClone(prev)) : prev);

/** Le joueur s'arrête : ses grimpeurs deviennent des pions, les sommets atteints sont conquis. */
export function stop(prev) {
  if (!canStop(prev)) return prev;
  const s = structuredClone(prev);
  const { name, progress } = current(s);
  const cols = climbing(s);
  const voies = `${cols.length > 1 ? 'les voies' : 'la voie'} ${cols.join(', ')}`;
  log(s, `${says(name, `s'arrête et consolide ${voies}`, `vous arrêtez et consolidez ${voies}`)}.`, 'stop');
  for (const col of cols) {
    progress[col] = s.climbers[col];
    if (progress[col] < HEIGHTS[col]) continue;
    s.claimed[col] = s.current;
    s.players.forEach((p, i) => i !== s.current && (p.progress[col] = 0));
    log(s, `${says(name, 'conquiert', 'conquérez')} le sommet ${col}.`, 'summit', col);
  }
  // onze sommets pour au plus quatre joueurs : l'objectif est toujours atteint avant que toutes les voies soient prises
  if (!hasWon(s.claimed, s.current, goalOf(s))) return nextPlayer(s);
  log(s, `${says(name, 'gagne', 'gagnez')} la partie.`, 'win');
  return Object.assign(s, { phase: 'over', winner: s.current, climbers: {}, dice: null });
}

/* ---------- victoire ---------- */

export const summitsOf = (s, player) => COLUMNS.filter((c) => s.claimed[c] === player);

/** Pions encore en réserve : neuf par joueur, moins ceux posés sur le plateau, sommets compris. */
export const piecesLeft = (s, player) => PIECES - COLUMNS.filter((c) => s.players[player].progress[c]).length;

/**
 * Objectif d'une partie (ou des réglages qui la créeront) : trois sommets.
 * Variante scaledGoal : à deux, cinq sommets ou trois voisins ; à trois, quatre sommets ; à quatre, trois.
 */
export function goalOf({ players, scaledGoal }) {
  const n = players.length;
  return scaledGoal ? { summits: { 2: 5, 3: 4 }[n] ?? 3, adjacent: n === 2 ? 3 : 0 } : { summits: 3, adjacent: 0 };
}

export function hasWon(claimed, player, { summits, adjacent }) {
  const mine = COLUMNS.map((c) => claimed[c] === player);
  const run = adjacent > 0 && mine.some((_, i) => mine.slice(i, i + adjacent).filter(Boolean).length === adjacent);
  return run || mine.filter(Boolean).length >= summits;
}

/** Voies qui font la victoire : les voisines s'il y en a, sinon tous les sommets du vainqueur. */
export function winningColumns(s) {
  const won = summitsOf(s, s.winner);
  const { adjacent } = goalOf(s);
  const run = (c) => Array.from({ length: adjacent }, (_, k) => c + k);
  const start = adjacent ? won.find((c) => run(c).every((d) => won.includes(d))) : undefined;
  return start ? run(start) : won;
}

/** Un sommet de plus suffirait à ce joueur pour gagner. */
export function oneAway(s, player) {
  const goal = goalOf(s);
  return !hasWon(s.claimed, player, goal) && COLUMNS.some((c) => s.claimed[c] === null && hasWon({ ...s.claimed, [c]: player }, player, goal));
}

/* ---------- état du tour ---------- */

/** Voies où un grimpeur partage la case d'un pion adverse, quand la variante interdit d'y faire halte. */
export const sharedCells = (s) => (s.noSharedStop ? climbing(s).filter((c) => occupied(s, c, s.climbers[c])) : []);
export const canStop = (s) => s.phase === 'decide' && !sharedCells(s).length;

export const pendingSummits = (s) => climbing(s).filter((c) => s.climbers[c] >= HEIGHTS[c]);
export const stepsAtRisk = (s) => climbing(s).reduce((n, c) => n + s.climbers[c] - current(s).progress[c], 0);

/** S'arrêter maintenant, quand c'est permis, fait gagner la partie. */
export function stopWins(s) {
  if (!canStop(s)) return false;
  const claimed = { ...s.claimed };
  for (const c of pendingSummits(s)) claimed[c] = s.current;
  return hasWon(claimed, s.current, goalOf(s));
}

/** Sommes que donnent les dés, toutes paires confondues. */
export const diceSums = (dice) => [...new Set(PAIRINGS.flat().map(([a, b]) => dice[a] + dice[b]))].sort((a, b) => a - b);
