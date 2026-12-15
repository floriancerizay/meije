// Adversaires de l'ordinateur. Choix des paires : progression pondérée ; arrêt : « règle des 28 »
// de Michael Keller, sans ses corrections de parité. Le niveau perspicace, en fin de fichier,
// résout chaque tour par le calcul.

import { COLUMNS, HEIGHTS, MAX_CLIMBERS, PIECES, canStop, choose, current, goalOf, hasWon, pendingSummits, piecesLeft, stopWins } from './game.js';

export const LEVELS = {
  prudent: { label: 'prudent', threshold: 20 },
  equilibre: { label: 'équilibré', threshold: 28 },
  intrepide: { label: 'intrépide', summitsOnly: true }, // relance jusqu'à tenir un sommet
  perspicace: { label: 'perspicace', expert: { scale: 1.5, spread: 0.62, tempo: 4.5 } }, // résout le tour entier
};

// Valeur d'un pas : les voies courtes, plus rares, valent davantage.
const WEIGHT = { 2: 6, 3: 5, 4: 4, 5: 3, 6: 2, 7: 1, 8: 2, 9: 3, 10: 4, 11: 5, 12: 6 };

function optionValue(s, index) {
  const after = choose(s, index).climbers;
  const others = s.players.filter((_, i) => i !== s.current);
  let value = 0;
  for (const [key, pos] of Object.entries(after)) {
    const col = Number(key);
    const before = s.climbers[col] ?? current(s).progress[col];
    if (pos === before) continue;
    const h = HEIGHTS[col];
    const rival = Math.max(0, ...others.map((p) => p.progress[col] / h));
    value += (pos - before) / h + 0.35 * (pos / h) + (pos >= h ? 0.6 : 0) - 0.25 * rival;
  }
  const used = Object.keys(after).length;
  return value - (used - Object.keys(s.climbers).length) * (used === MAX_CLIMBERS ? 0.22 : 0.08);
}

export function chooseOption(s, level) {
  const { expert } = LEVELS[level];
  if (expert) return expertOption(s, expert);
  const values = s.options.map((_, i) => optionValue(s, i));
  return values.indexOf(Math.max(...values));
}

/** Score du tour : chaque pas vaut le poids de sa voie, poser un grimpeur compte double. */
function turnScore(s) {
  const steps = Object.keys(s.climbers).reduce((n, c) => n + WEIGHT[c] * (s.climbers[c] - current(s).progress[c] + 1), 0);
  return steps + pendingSummits(s).length * 12;
}

export function shouldStop(s, level) {
  const { threshold, summitsOnly, expert } = LEVELS[level];
  if (!canStop(s)) return false;
  if (stopWins(s)) return true;
  if (expert) return expertStop(s, expert);
  if (summitsOnly) return pendingSummits(s).length > 0;
  // tant qu'un grimpeur reste à poser, la chute est peu probable : il en demande davantage
  return turnScore(s) >= (Object.keys(s.climbers).length < MAX_CLIMBERS ? threshold * 1.3 : threshold);
}

/* ---------- niveau perspicace ----------
   Le tour est résolu exactement : la valeur d'une situation est le mieux entre s'arrêter et relancer,
   la relance étant la moyenne, sur tous les lancers, du meilleur choix de paire. Seule la valeur d'une
   position en fin de tour est estimée : c'est la chance de gagner, tirée de la distance de chacun à l'objectif.
   Les réglages de cette estimation (scale, spread, tempo) sont calés sur des parties jouées entre deux copies
   du niveau, pour que la chance estimée colle à la fréquence réelle de victoire : trop tranchée, elle le fait
   paniquer et tout risquer dès qu'il est mené.

   Une situation du tour tient dans un nombre : un quartet par voie (case du grimpeur, 0 s'il n'y en a pas),
   puis le nombre de grimpeurs et le nombre de ceux posés sur une voie neuve. */

const UNIT = Object.fromEntries(COLUMNS.map((c, i) => [c, 16 ** i]));
const COUNT = 16 ** 11;
const FRESH = 16 ** 12;

/** Les lancers distincts : poids sur 1296 et sommes des trois appariements. */
const ROLLS = (() => {
  const found = new Map();
  for (let n = 0; n < 1296; n++) {
    const d = [n % 6, (n / 6) % 6, (n / 36) % 6, n / 216].map((x) => 1 + Math.floor(x)).sort();
    const key = d.join('');
    if (!found.has(key)) found.set(key, { weight: 0, pairs: [d[0] + d[1], d[2] + d[3], d[0] + d[2], d[1] + d[3], d[0] + d[3], d[1] + d[2]] });
    found.get(key).weight += 1 / 1296;
  }
  return [...found.values()];
})();

/** Chance qu'un lancer offre la somme : un pas vaut d'autant plus que sa voie sort rarement. */
const REACH = Object.fromEntries(COLUMNS.map((c) => [c, ROLLS.reduce((n, r) => n + (r.pairs.includes(c) ? r.weight : 0), 0)]));

/**
 * Coût d'une voie pour un joueur, en lancers, connaissant la case de chacun sur cette voie : chaque case
 * restante coûte d'autant plus que la somme sort rarement. Une voie conquise par un autre est perdue, une voie
 * neuve aussi quand il ne reste plus de pion à y poser.
 */
function routeCost(t, col, cells, owner, player, spare) {
  if (owner === player) return 0;
  const own = cells[player];
  if (owner !== null || (!own && spare <= 0)) return Infinity;
  let steps = HEIGHTS[col] - own;
  // saute-mouton : chaque case tenue plus haut par des adversaires sera enjambée
  for (let j = 0; t.leapfrog && j < cells.length; j++) {
    const pos = cells[j];
    if (j === player || pos <= own) continue;
    let counted = false;
    for (let k = 0; k < j; k++) if (k !== player && cells[k] === pos) counted = true;
    if (!counted) steps--;
  }
  return steps / REACH[col];
}

const few = new Float64Array(5);

/** Somme des coûts les plus faibles d'une tranche de voies. */
function cheapest(costs, from, to, n) {
  few.fill(Infinity, 0, n);
  for (let i = from; i < to; i++) {
    const x = costs[i];
    if (x >= few[n - 1]) continue;
    let k = n - 1;
    for (; k > 0 && few[k - 1] > x; k--) few[k] = few[k - 1];
    few[k] = x;
  }
  let sum = 0;
  for (let k = 0; k < n; k++) sum += few[k];
  return sum;
}

/** Distance à l'objectif, en lancers : les sommets qui manquent, par les voies les moins coûteuses. */
function distance(t, costs) {
  const { summits, adjacent } = t.goal;
  let best = cheapest(costs, 0, costs.length, summits);
  for (let i = 0; adjacent && i + adjacent <= costs.length; i++) best = Math.min(best, cheapest(costs, i, i + adjacent, adjacent));
  return best;
}

/** Coûts de toutes les voies pour un joueur. */
function costsOf(t, progress, claimed, player) {
  let spare = PIECES;
  for (const c of COLUMNS) if (progress[player][c]) spare--;
  return Float64Array.from(COLUMNS, (c) => routeCost(t, c, progress.map((p) => p[c]), claimed[c], player, spare));
}

/**
 * Chance de gagner du joueur qui vient de jouer, d'après les distances rangées dans l'ordre du tour, la sienne
 * en tête : plus un joueur est près du but par rapport aux autres, plus il pèse, et ceux qui jouent bientôt
 * ont un peu d'avance.
 */
function winChance(t, ds) {
  const { tune } = t;
  const n = ds.length;
  let low = Infinity;
  let sum = 0;
  let racing = 0;
  for (let k = 0; k < n; k++) {
    if (ds[k] < Infinity) {
      sum += ds[k];
      racing++;
    }
    if (k) ds[k] -= tune.tempo * (n - k);
    if (ds[k] < low) low = ds[k];
  }
  // un même retard pèse peu quand tout reste à faire, beaucoup près du but : l'écart se juge au chemin restant
  const scale = tune.scale + (tune.spread * sum) / (racing || 1);
  let total = 0;
  for (let k = 0; k < n; k++) total += Math.exp(-(ds[k] - low) / scale);
  return Math.exp(-(ds[0] - low) / scale) / total;
}

/** La même chance, calculée de zéro pour une position quelconque. */
function positionChance(t, progress, claimed) {
  const n = progress.length;
  return winChance(t, Array.from({ length: n }, (_, k) => distance(t, costsOf(t, progress, claimed, (t.me + k) % n))));
}

let solved = { key: null };

/** Tout ce qui ne change pas pendant le tour, avec la mémoire des situations déjà évaluées. */
function turnOf(s, tune) {
  const key = JSON.stringify([s.players.map((p) => p.progress), s.claimed, s.current, s.leapfrog, s.noSharedStop, s.scaledGoal, tune]);
  if (solved.key !== key) {
    const me = s.current;
    const progress = s.players.map((p) => p.progress);
    solved = {
      key, me, progress, tune,
      goal: goalOf(s),
      base: progress[me],
      claimed: s.claimed,
      spare: piecesLeft(s, me),
      rivals: Object.fromEntries(COLUMNS.map((c) => [c, new Set(progress.filter((_, i) => i !== me).map((p) => p[c]))])),
      leapfrog: s.leapfrog,
      noSharedStop: s.noSharedStop,
      values: new Map(),
      trios: new Map(),
    };
    // coûts de départ de chacun : un arrêt ne change que les voies des grimpeurs
    solved.costs = progress.map((_, i) => costsOf(solved, progress, s.claimed, i));
    solved.spares = s.players.map((_, i) => piecesLeft(s, i));
    solved.short = solved.spares.some((n, i) => i !== me && n <= 0);
    solved.bust = positionChance(solved, progress, s.claimed);
  }
  return solved;
}

const at = (key, col) => Math.floor(key / UNIT[col]) % 16;

function encode(t, climbers) {
  let key = 0;
  for (const [c, pos] of Object.entries(climbers)) key += pos * UNIT[c] + COUNT + (t.base[c] ? 0 : FRESH);
  return key;
}

/** Case où arrive un grimpeur qui monte d'un pas : au saute-mouton, il enjambe les pions adverses. */
function landing(t, col, pos) {
  let to = pos + 1;
  if (t.leapfrog) while (to < HEIGHTS[col] && t.rivals[col].has(to)) to++;
  return to;
}

/** La situation après un pas sur la voie, ou -1 s'il est impossible. */
function step(t, key, col) {
  if (t.claimed[col] !== null) return -1;
  const on = at(key, col);
  const pos = on || t.base[col];
  if (pos >= HEIGHTS[col]) return -1;
  let next = key;
  if (!on) {
    if (Math.floor(key / COUNT) % 16 >= MAX_CLIMBERS) return -1;
    if (!pos) {
      if (t.spare - Math.floor(key / FRESH) <= 0) return -1;
      next += FRESH;
    }
    next += COUNT;
  }
  return next + (landing(t, col, pos) - on) * UNIT[col];
}

const scratch = new Float64Array(COLUMNS.length);
const reached = [];
const cells = [];
const dists = [];

/** Valeur de l'arrêt : chance de gagner une fois les grimpeurs posés, ou -1 si l'arrêt est interdit. */
function stopValue(t, key) {
  let summit = false;
  let fresh = 0;
  reached.length = 0;
  for (const c of COLUMNS) {
    const on = at(key, c);
    if (!on) continue;
    if (t.noSharedStop && t.rivals[c].has(on)) return -1;
    if (on >= HEIGHTS[c]) summit = true;
    if (!t.base[c]) fresh++;
    reached.push(c, on);
  }
  // un pion repris à un adversaire qui n'en avait plus, ou notre dernier pion posé : tout est à recalculer
  if (t.spare <= fresh || (summit && t.short)) return wholeValue(t);
  if (summit) {
    const claimed = { ...t.claimed };
    for (let r = 0; r < reached.length; r += 2) if (reached[r + 1] >= HEIGHTS[reached[r]]) claimed[reached[r]] = t.me;
    if (hasWon(claimed, t.me, t.goal)) return 1;
  }
  const n = t.progress.length;
  cells.length = dists.length = n;
  for (let k = 0; k < n; k++) {
    const player = (t.me + k) % n;
    scratch.set(t.costs[player]);
    for (let r = 0; r < reached.length; r += 2) {
      const c = reached[r];
      // un sommet atteint est conquis : la voie est acquise pour nous, perdue pour les autres
      const owner = reached[r + 1] >= HEIGHTS[c] ? t.me : null;
      for (let j = 0; j < n; j++) cells[j] = j === t.me ? reached[r + 1] : t.progress[j][c];
      scratch[c - 2] = routeCost(t, c, cells, owner, player, k ? t.spares[player] : t.spare - fresh);
    }
    dists[k] = distance(t, scratch);
  }
  return winChance(t, dists);
}

/** La même valeur, la position étant recalculée en entier. */
function wholeValue(t) {
  const claimed = { ...t.claimed };
  const progress = t.progress.map((p) => ({ ...p }));
  for (let r = 0; r < reached.length; r += 2) {
    const c = reached[r];
    progress[t.me][c] = reached[r + 1];
    if (reached[r + 1] < HEIGHTS[c]) continue;
    claimed[c] = t.me;
    progress.forEach((p, i) => i !== t.me && (p[c] = 0)); // les pions adverses quittent la voie conquise
  }
  return hasWon(claimed, t.me, t.goal) ? 1 : positionChance(t, progress, claimed);
}

function rollValue(t, key) {
  let total = 0;
  for (const { weight, pairs } of ROLLS) {
    let best = -1;
    for (let i = 0; i < 6 && best < 1; i += 2) {
      // même règle que optionsFor : les deux sommes ensemble, sinon chacune seule
      const a = step(t, key, pairs[i]);
      const both = a < 0 ? -1 : step(t, a, pairs[i + 1]);
      if (both >= 0) best = Math.max(best, valueOf(t, both));
      else {
        if (a >= 0) best = Math.max(best, valueOf(t, a));
        const b = pairs[i + 1] === pairs[i] ? -1 : step(t, key, pairs[i + 1]);
        if (b >= 0) best = Math.max(best, valueOf(t, b));
      }
    }
    total += weight * (best < 0 ? t.bust : best);
  }
  return total;
}

function valueOf(t, key) {
  let value = t.values.get(key);
  if (value === undefined) {
    if (Math.floor(key / COUNT) % 16 === MAX_CLIMBERS) {
      const trio = trioOf(t, key);
      value = trioValue(t, trio, at(key, trio.cols[0]), at(key, trio.cols[1]), at(key, trio.cols[2]));
    } else {
      value = stopValue(t, key);
      if (value < 1) value = Math.max(value, rollValue(t, key));
    }
    t.values.set(key, value);
  }
  return value;
}

/* Avec trois grimpeurs, de loin le cas le plus fréquent, seules leurs trois voies comptent encore :
   les lancers qui s'y jouent de la même façon sont regroupés, et les valeurs tiennent dans un tableau. */

const SIDE = 14; // cases 0 à 13
const groups = new Map();

/** Lancers regroupés pour trois voies : chaque appariement désigne ses voies par leur rang, 3 pour une somme injouable. */
function groupsFor(cols) {
  const id = cols.join();
  if (!groups.has(id)) {
    const found = new Map();
    for (const { weight, pairs } of ROLLS) {
      const rank = pairs.map((c) => (cols.includes(c) ? cols.indexOf(c) : 3));
      const pairings = [...new Set([0, 2, 4].map((i) => Math.min(rank[i], rank[i + 1]) * 4 + Math.max(rank[i], rank[i + 1])))].filter((x) => x < 15).sort((x, y) => x - y);
      const sig = pairings.join();
      if (!found.has(sig)) found.set(sig, { weight: 0, pairs: pairings.flatMap((x) => [x >> 2, x & 3]) });
      found.get(sig).weight += weight;
    }
    groups.set(id, [...found.values()]);
  }
  return groups.get(id);
}

function trioOf(t, key) {
  const cols = COLUMNS.filter((c) => at(key, c));
  const id = cols.join();
  if (!t.trios.has(id)) {
    t.trios.set(id, {
      cols,
      tops: cols.map((c) => HEIGHTS[c]),
      units: cols.map((c) => UNIT[c]),
      next: cols.map((c) => Array.from({ length: HEIGHTS[c] }, (_, pos) => landing(t, c, pos))),
      rolls: groupsFor(cols),
      values: new Float64Array(SIDE ** 3).fill(-2), // -2 : pas encore évaluée
    });
  }
  return t.trios.get(id);
}

function trioRoll(t, trio, p0, p1, p2) {
  const { tops, next, rolls } = trio;
  const pos = [p0, p1, p2];
  let total = 0;
  for (let r = 0; r < rolls.length; r++) {
    const { weight, pairs } = rolls[r];
    let best = -1;
    for (let k = 0; k < pairs.length && best < 1; k += 2) {
      const i = pairs[k];
      const j = pairs[k + 1];
      const first = pos[i];
      if (first < tops[i]) {
        pos[i] = next[i][first];
        const second = j < 3 ? pos[j] : SIDE;
        if (second < tops[j]) {
          pos[j] = next[j][second];
          best = Math.max(best, trioValue(t, trio, pos[0], pos[1], pos[2]));
          pos[j] = second;
        } else best = Math.max(best, trioValue(t, trio, pos[0], pos[1], pos[2]));
        pos[i] = first;
      } else if (j < 3 && j !== i && pos[j] < tops[j]) {
        const second = pos[j];
        pos[j] = next[j][second];
        best = Math.max(best, trioValue(t, trio, pos[0], pos[1], pos[2]));
        pos[j] = second;
      }
    }
    total += weight * (best < 0 ? t.bust : best);
  }
  return total;
}

function trioValue(t, trio, p0, p1, p2) {
  const index = (p0 * SIDE + p1) * SIDE + p2;
  let value = trio.values[index];
  if (value === -2) {
    value = stopValue(t, p0 * trio.units[0] + p1 * trio.units[1] + p2 * trio.units[2]);
    if (value < 1) value = Math.max(value, trioRoll(t, trio, p0, p1, p2));
    trio.values[index] = value;
  }
  return value;
}

function expertOption(s, tune) {
  const t = turnOf(s, tune);
  const values = s.options.map((_, i) => valueOf(t, encode(t, choose(s, i).climbers)));
  return values.indexOf(Math.max(...values));
}

function expertStop(s, tune) {
  const t = turnOf(s, tune);
  const key = encode(t, s.climbers);
  return stopValue(t, key) >= valueOf(t, key); // la situation vaut le mieux des deux : il s'arrête si relancer n'apporte rien
}
