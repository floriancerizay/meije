import './style.css';

import {
  newGame, roll, choose, stop, endBust, canStop, current, sharedCells, stepsAtRisk, pendingSummits, stopWins,
  summitsOf, piecesLeft, winningColumns, diceSums, goalOf,
  HEIGHTS, MAX_CLIMBERS,
} from './game.js';
import { chooseOption, shouldStop, LEVELS } from './ai.js';
import { buildBoard, renderPieces, markColumns, discIcon, SEATS } from './board.js';
import { hostSession, guestSession, peerListen, peerJoin, newCode, codeFromHash, linkFor } from './online.js';
import { cue, soundOn, setSound } from './sound.js';

const STORAGE = 'meije:v4';
const ONLINE = 'meije:en-ligne'; // partie en ligne de l'hôte : { code, tokens, game }, à part de la partie sur cet écran
const GUEST = 'meije:invite'; // invité : { code, token, name }, pour revenir dans la partie après un rechargement
const PREFS = { leapfrog: false, noSharedStop: false, scaledGoal: false };
const HOLD = 'meije:apercu'; // l'aperçu au doigt a déjà servi : plus besoin de l'expliquer
const GUEST_NAME = 'Invité'; // nom d'une place en ligne tant que personne ne l'a prise
const PHASES = ['roll', 'choose', 'decide', 'bust', 'over'];
const NUMBERS = { 3: 'Trois', 4: 'Quatre', 5: 'Cinq' };
const goalText = ({ summits, adjacent }) => `${NUMBERS[summits]} sommets${adjacent ? ', ou trois voisins,' : ''} pour gagner.`;
const $ = (sel) => document.querySelector(sel);
const board = $('#board');
const panel = $('#panel');
const pieces = buildBoard(board);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// écran étroit, tablette debout ou téléphone couché : la mise en page compacte de style.css
const narrow = matchMedia('(max-width: 820px), (orientation: portrait) and (max-width: 1100px), (orientation: landscape) and (max-height: 500px)');

let aiTimer;
let aiStep = null; // prochain geste de l'ordinateur, qu'un toucher sur le jeu peut avancer
let aiPick = null; // paire choisie par l'ordinateur, montrée avant d'être jouée
let aiDecision = null; // 'roll' ou 'stop', montré avant d'être joué
let confirming = false; // abandon de la partie demandé
let busy = false; // dés en train de rouler
let held = null; // paire sous le doigt, montrée sur le plateau et jouée au relâchement
let deaf = 0; // jusqu'à cet instant, les boutons ignorent un second appui
/**
 * Partie en ligne, ou null : { role: 'host' | 'guest', code, status, session, ... }. L'hôte ajoute tokens
 * (place → jeton de l'invité) ; l'invité, seat (la couleur de son pion), name, away (les invités absents)
 * et link (la connexion PeerJS).
 */
let net = null;

/* ---------- sauvegarde ----------
   Ce qui revient du navigateur n'est jamais cru sur parole : une sauvegarde abîmée ou d'une autre
   version est écartée, en gardant les réglages s'ils sont sains. */

const validPlayers = (players) => Array.isArray(players) && players.length >= 2 && players.length <= SEATS.length
  && new Set(players.map((p) => p?.seat)).size === players.length
  && players.every((p) => SEATS[p.seat] && typeof p.name === 'string' && (p.kind === 'human' || p.kind === 'remote' || (p.kind === 'ai' && LEVELS[p.level])));

const validGame = (g) => validPlayers(g?.players) && PHASES.includes(g.phase) && g.players[g.current]
  && g.players.every((p) => p.progress) && g.claimed && g.climbers && Array.isArray(g.options) && Array.isArray(g.log)
  && (g.phase !== 'over' || g.players[g.winner]);

function stored(key = STORAGE) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? {};
  } catch {
    return {}; // stockage indisponible ou texte illisible
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // stockage indisponible : la partie continue sans sauvegarde
  }
}

// variantes qui s'excluent : au saute-mouton, un grimpeur n'est jamais sur la case d'un adversaire
const EXCLUSIVE = { leapfrog: 'noSharedStop', noSharedStop: 'leapfrog' };

function load() {
  const { config, game } = stored();
  if (validPlayers(config?.players)) {
    const merged = { ...PREFS, ...config };
    if (merged.leapfrog) merged.noSharedStop = false; // une ancienne sauvegarde pouvait cocher les deux
    delete merged.roped; // les cordées étaient une option, elles sont toujours là
    delete merged.online; // une version d'essai réglait le jeu en ligne pour toute la partie
    if (validGame(game)) delete game.history; // historique laissé par une version précédente
    const local = validGame(game) && game.players.every((p) => p.kind !== 'remote') ? game : null;
    return { config: merged, game: local };
  }
  const players = [
    { name: 'Joueur 1', seat: 0, kind: 'human' },
    { name: 'Ordinateur', seat: 1, kind: 'ai', level: 'equilibre' },
  ];
  return { config: { ...PREFS, players }, game: null };
}

const app = load();

/** La partie sur cet écran et les réglages ; en ligne, l'hôte garde sa partie à part, l'invité ne garde rien. */
function save() {
  if (net?.role === 'guest') return;
  write(STORAGE, { config: app.config, game: net ? null : app.game });
  if (net) write(ONLINE, { code: net.code, tokens: net.tokens, game: app.game });
}

/* ---------- gabarits ---------- */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} et ${a.at(-1)}` : `${a[0]}`);
const de = (name) => (/^[aeiouyhàâéèêîïôû]/i.test(name.trim()) ? `d'${name}` : `de ${name}`);
const isAI = (g) => current(g).kind === 'ai';
const humans = (g) => g.players.filter((p) => p.kind === 'human').length;
/** Place de l'invité dans la partie, retrouvée par la couleur de son pion (la revanche change l'ordre). */
const mine = (g) => g.players.findIndex((p) => p.seat === net?.seat);
/** C'est à quelqu'un devant cet écran de jouer. */
const myTurn = (g) => (net?.role === 'guest' ? g.current === mine(g) : current(g).kind === 'human');
function kindLabel(p, i, g) {
  // « Ordinateur 2 » dit déjà qui joue ; sous un autre nom, on le précise
  if (p.kind === 'ai') return `${/^ordinateur\b/i.test(p.name) ? '' : 'ordinateur '}${LEVELS[p.level].label}`;
  if (!net) return 'humain';
  return (net.role === 'guest' ? i === mine(g) : p.kind === 'human') ? 'sur cet appareil' : 'à distance';
}

const icon = (seat, size = '') => `<span class="token ${size}" data-icon="${seat}"></span>`;
const ICON_SIZE = { small: 18, large: 52 };

const die = (v, cls = '') => `<span class="die ${cls}" data-v="${v}" role="img" aria-label="dé ${v}"></span>`;

const button = (act, label, cls, off, chosen) =>
  `<button type="button" class="action ${cls}${chosen ? ' picked' : ''}" data-act="${act}"${off ? ' disabled' : ''}>${label}</button>`;
const actions = (...buttons) => `<div class="actions${buttons.length > 1 ? ' two' : ''}">${buttons.join('')}</div>`;
/** Consigne et actions du tour ; sur mobile, ce bloc forme la barre fixe du bas. */
const decision = (...parts) => `<div class="decision">${parts.join('')}</div>`;
/** Texte au-dessus des actions ; sans texte, le bloc disparaît. */
const consigne = (html) => `<div class="prompt">${html}</div>`;
const summits = (won, cls = '', key = []) => `<span class="summits ${cls}" aria-label="${plural(won.length, 'sommet')}">${won.map((c) => `<b${key.includes(c) ? ' class="key"' : ''}>${c}</b>`).join('')}</span>`;

/** Réserve de pions d'un joueur, en petits disques de sa couleur. */
function reserve(g, i) {
  const n = piecesLeft(g, i);
  return `<span class="reserve" data-seat="${g.players[i].seat}" title="${plural(n, 'pion')} en réserve">${'<i></i>'.repeat(Math.max(0, n))}</span>`;
}

const playersView = (g) => `<ol class="players">${g.players.map((p, i) => {
  const won = summitsOf(g, i);
  const active = g.phase === 'over' ? g.winner === i : g.current === i;
  return `<li class="player${active ? ' active' : ''}">${icon(p.seat)}
    <span class="name"><span class="name-text" title="${esc(p.name)}">${esc(p.name)}</span><small>${kindLabel(p, i, g)}</small>${reserve(g, i)}</span>
    ${summits(won)}
    <small class="count">${won.length}/${goalOf(g).summits}</small>
  </li>`;
}).join('')}</ol>`;

/** Pourquoi l'autre somme de la paire ne passe pas. */
function blockedReason(g, { sums: [col], blocked }, i) {
  if (blocked === col) return 'un seul pas, sommet atteint';
  if (g.claimed[blocked] !== null) return `voie ${blocked} conquise`;
  if ((g.climbers[blocked] ?? current(g).progress[blocked]) >= HEIGHTS[blocked]) return `voie ${blocked} déjà au sommet`;
  const full = Object.keys(choose(g, i).climbers).length >= MAX_CLIMBERS;
  return `plus de ${full ? 'grimpeur' : 'pion'} pour le ${blocked}`;
}

function optionView(g, opt, i) {
  const [a, b] = opt.sums;
  const title = b === undefined ? `${a} <em>seulement</em>` : a === b ? `${a} <em>deux fois</em>` : `${a} <em>et</em> ${b}`;
  const pairs = opt.pairing.map((pair) => `<span class="pair">${pair.map((d) => die(g.dice[d], 'mini')).join('')}</span>`).join('');
  return `<li><button type="button" class="option${aiPick === i ? ' picked' : ''}${held === i ? ' held' : ''}" data-i="${i}"${myTurn(g) ? '' : ' disabled'}>
    <span class="shortcut" aria-hidden="true">${i + 1}</span><span class="sums">${title}</span><span class="pairs" aria-hidden="true">${pairs}</span>
    ${opt.blocked !== null ? `<span class="reason why">${blockedReason(g, opt, i)}</span>` : ''}</button></li>`;
}

/** Sommets conquis au tour précédent, rappelés au début du tour suivant. */
function conquestView(g) {
  if (g.rolls) return '';
  const done = [];
  for (let k = g.log.length - 1; k >= 0 && g.log[k].kind === 'summit'; k--) done.unshift(g.log[k]);
  if (!done.length) return '';
  const cols = done.map((e) => e.col);
  return `<p class="seal">${icon(g.players[done[0].player].seat, 'small')}Sommet${cols.length > 1 ? 's' : ''} ${list(cols)} conquis</p>`;
}

/** La chute, imprimée comme un tampon : ce que les dés ont donné et ce qui est perdu. */
function bustView(g) {
  const cols = Object.keys(g.climbers).map(Number);
  const lost = stepsAtRisk(g);
  return `<section class="stamp bust"><h2>Chute</h2>
    <p>Les dés donnent ${list(diceSums(g.dice))} : aucune voie ne s'ouvre${cols.length >= MAX_CLIMBERS ? ` aux grimpeurs posés sur ${list(cols)}` : ''}.</p>
    <p class="loss">${lost ? `${lost} pas perdu${lost > 1 ? 's' : ''}` : 'Aucun pas perdu'}</p></section>`;
}

/** Ce que le joueur peut faire à chaque phase : les dés, les choix, et seulement les indications utiles. */
const phaseViews = {
  roll(g, p, waiting) {
    // sur écran compact, le journal est hors champ : le dernier événement est rappelé ici
    const last = g.log.at(-1);
    const recap = last && last.kind !== 'summit' ? `<p class="recap">${icon(g.players[last.player].seat, 'small')}${esc(last.text)}</p>` : '';
    // l'ordinateur joue sous les yeux de tous ; un joueur à distance, on l'attend
    const away = waiting && p.kind !== 'ai' ? `<p class="handover">À <strong>${esc(p.name)}</strong> de jouer.</p>` : '';
    if (waiting) return [consigne(conquestView(g) + recap + away)];
    const call = net?.role !== 'guest' && humans(g) > 1 ? `<p class="handover">Passez l'appareil à <strong>${esc(p.name)}</strong>.</p>` : '';
    const goal = g.turn === 1 ? `<p><small>${goalText(goalOf(g))}</small></p>` : '';
    return [consigne(conquestView(g) + recap + call + goal), actions(button('roll', 'Lancer les dés', 'primary', busy))];
  },
  choose(g) {
    return [`<ol class="options">${g.options.map((o, i) => optionView(g, o, i)).join('')}</ol>`,
      myTurn(g) && stored(HOLD) !== true ? '<p class="hint"><small>Restez appuyé pour voir, relâchez pour jouer</small></p>' : ''];
  },
  decide(g, _, ai) {
    const pending = pendingSummits(g);
    // quand s'arrêter fait gagner ou conquiert un sommet, c'est l'arrêt qui prend l'encre
    const tempt = canStop(g) && (stopWins(g) || pending.length > 0);
    const stopLabel = sharedCells(g).length ? 'Halte interdite' : !tempt ? "S'arrêter" : stopWins(g) ? 'Gagner la partie' : `Conquérir le ${pending.join(' et le ')}`;
    return [
      actions(
        button('roll', 'Relancer', tempt ? 'secondary' : 'primary', ai || busy, aiDecision === 'roll'),
        button('stop', stopLabel, tempt ? 'primary' : 'secondary', ai || busy || !canStop(g), aiDecision === 'stop'),
      ),
    ];
  },
  bust(g, _, ai) {
    const next = g.players[(g.current + 1) % g.players.length];
    return [bustView(g), ai ? '' : actions(button('next', `Au tour ${esc(de(next.name))}`, 'secondary'))];
  },
};

/** Le joueur en cours se lit sur sa carte : le tour commence directement par les dés. */
function turnView(g) {
  const dice = `<div class="dice${g.dice ? '' : ' idle'}">${(g.dice ?? g.lastDice ?? [5, 3, 6, 2]).map((v) => die(v)).join('')}</div>`;
  const p = current(g);
  // sur écran compact, à trois ou quatre, les cartes n'ont plus de nom : on dit ici qui joue, quand ce n'est personne
  // devant l'écran (avant le lancer d'un joueur à distance, la consigne le dit déjà)
  const who = !myTurn(g) && (p.kind === 'ai' || g.phase !== 'roll') ? `<p class="who">${icon(p.seat, 'small')}Au tour ${esc(de(p.name))}</p>` : '';
  return decision(who, dice, ...phaseViews[g.phase](g, p, !myTurn(g)));
}

function overView(g) {
  const p = g.players[g.winner];
  const won = summitsOf(g, g.winner);
  const cols = winningColumns(g);
  const { adjacent } = goalOf(g);
  const run = adjacent > 0 && cols.length === adjacent && cols.every((c, i) => !i || c === cols[i - 1] + 1);
  const how = run ? 'Trois voies voisines' : `${won.length} sommets conquis`;
  return decision(`<section class="stamp win">
      <h2>Victoire</h2>
      <p class="winner">${icon(p.seat, 'large')}<span>${esc(p.name)}</span></p>
      <p class="how">${how}</p>
      ${summits(won, 'large', cols)}
      <p class="meta">En ${plural(g.turn, 'manche')}.<button type="button" class="link" data-act="stats">Stats</button></p>
    </section>`,
    net?.role === 'guest'
      ? `<p class="meta">L'hôte peut lancer une revanche.</p>${actions(button('setup', 'Quitter la partie', 'secondary'))}`
      : actions(button('rematch', 'Revanche', 'primary'), button('setup', 'Nouvelle partie', 'secondary')));
}

// colonnes du bilan : intitulé, valeur du joueur i, et ce qui est le mieux (le plus grand nombre, sauf mention contraire)
const STATS = [
  ['Sommets', (g, i) => summitsOf(g, i).length],
  ['Pas', (g, i) => g.players[i].steps ?? 0],
  ['Pas assurés', (g, i) => (g.players[i].steps ?? 0) - (g.players[i].lost ?? 0)],
  ['Pas perdus', (g, i) => g.players[i].lost ?? 0, Math.min],
  ['Chutes', (g, i) => g.players[i].busts ?? 0, Math.min],
  ['Meilleure série', (g, i) => g.players[i].longest ?? 0],
];

/**
 * Bilan de la partie, dans sa fenêtre : un tableau des chiffres de chacun. Chaque tour finit par un arrêt
 * ou une chute : les pas montés sont soit assurés en s'arrêtant, soit perdus en chutant.
 */
function statsView(g) {
  // la meilleure valeur de chaque colonne est entourée, ex æquo compris ; si tous sont à égalité, aucune ne l'est
  const columns = STATS.map(([, value, best = Math.max]) => {
    const values = g.players.map((_, i) => value(g, i));
    const top = new Set(values).size > 1 ? best(...values) : null;
    return values.map((n) => (n === top ? `<td><span class="best">${n}<span class="sr"> (meilleur)</span></span></td>` : `<td>${n}</td>`));
  });
  return `<h2 id="stats-title" tabindex="-1" autofocus>Stats</h2>
    <table class="stats-table">
      <thead><tr><th scope="col"><span class="sr">Joueur</span></th>${STATS.map(([h]) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
      <tbody>${g.players.map((q, i) => `<tr${i === g.winner ? ' class="won"' : ''}>
        <th scope="row">${icon(q.seat, 'small')}<span class="who">${esc(q.name)}</span></th>
        ${columns.map((c) => c[i]).join('')}</tr>`).join('')}</tbody>
    </table>
    <button class="action secondary">Fermer</button>`;
}

function openStats() {
  const form = $('#stats form');
  form.innerHTML = statsView(app.game);
  for (const n of form.querySelectorAll('[data-icon]')) n.append(discIcon(Number(n.dataset.icon), ICON_SIZE[n.classList[1]] ?? 30));
  $('#stats').showModal();
}

const confirmView = () => `<div class="turn"><h2>${net ? 'Quitter la partie en ligne ?' : 'Abandonner la partie ?'}</h2>
    <p class="meta">${net ? "La partie s'arrête aussi pour l'autre joueur." : 'Les pions posés et les sommets conquis seront perdus.'}</p></div>
  ${decision(actions(button('resume', 'Continuer', 'primary'), button('abandon', net ? 'Quitter' : 'Abandonner', 'secondary')))}`;

// chaque variante a son renvoi vers la règle, collé au texte ; un bouton dans l'étiquette ne coche pas la case
const check = (field, label) => `<label class="checkbox"><input type="checkbox" data-field="${field}"${app.config[field] ? ' checked' : ''} />
    <span>${label}<button type="button" class="rule-link" data-act="rule" data-rule="${field}" aria-label="Règle de la variante" title="Voir la règle"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2"/><circle class="dot" cx="10" cy="6.1" r="1.25"/><path d="M10 9.2v5.4"/></svg></button></span>
  </label>`;

const journalView = (g) => `<ol class="log">${g.log.slice(-4).reverse()
  .map((e) => `<li class="${e.kind}">${icon(g.players[e.player].seat, 'small')}${esc(e.text)}</li>`).join('')}</ol>`;

// à quatre joueurs, l'objectif de la variante est celui de base : la case disparaît
// partie longue, à deux ou trois joueurs seulement ; l'objectif qu'elle fixe s'affiche en tête de l'écran
const LONG_GAME = new Set([2, 3]);

/** Première couleur que personne n'a prise. */
const freeSeat = (players) => SEATS.findIndex((_, s) => !players.some((p) => p.seat === s));

function setupView() {
  const c = app.config;
  const levels = Object.entries(LEVELS).map(([k, l]) => [`ai:${k}`, l.label[0].toUpperCase() + l.label.slice(1)]);
  const kindOf = (p) => (p.kind === 'ai' ? `ai:${p.level}` : p.kind);
  const choices = (p, kinds) => kinds.map(([v, l]) => `<option value="${v}"${v === kindOf(p) ? ' selected' : ''}>${l}</option>`).join('');
  const online = c.players.some((p) => p.kind === 'remote');
  const remove = (p) => `<button type="button" class="remove" data-act="remove" aria-label="Retirer ${esc(p.name)}"><svg viewBox="0 0 16 16"><path d="M3 3 13 13M13 3 3 13"/></svg></button>`;
  const seat = (p, i) => `<li class="seat" data-i="${i}">${icon(p.seat)}
    ${p.kind === 'remote'
      // une place en ligne : l'invité choisira son nom en ouvrant le lien
      ? `<span class="field static">${GUEST_NAME}</span>`
      : `<input class="field" data-field="name" value="${esc(p.name)}" maxlength="18" autocomplete="off" aria-label="Nom du joueur ${SEATS[p.seat].label}" />`}
    <select class="field" data-field="kind" aria-label="Qui joue le pion ${SEATS[p.seat].label}">${choices(p, [['human', 'Humain'], ['remote', 'En ligne']])}
      <optgroup label="Ordinateur">${choices(p, levels)}</optgroup></select>
    ${c.players.length > 2 ? remove(p) : ''}
  </li>`;
  // une place vide, à la couleur du prochain pion
  const add = `<button type="button" class="add" data-act="add" data-seat="${freeSeat(c.players)}">
    <svg viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="12.5"/><path d="M15 9.5v11M9.5 15h11"/></svg><span>Ajouter un joueur</span></button>`;
  return `<div class="turn"><h2>Nouvelle partie</h2>
      <p class="meta">${online ? 'Les places en ligne se rejoignent par un lien, que vous enverrez.' : 'Deux à quatre joueurs, sur cet écran ou en ligne.'} ${goalText(goalOf(c))}</p></div>
    <div class="seating">
      <ol class="seats">${c.players.map(seat).join('')}</ol>
      ${c.players.length < SEATS.length ? add : ''}
    </div>
    <fieldset class="variants"><legend>Variantes</legend>
      ${check('leapfrog', 'Saute-mouton')}
      ${check('noSharedStop', "Pas de halte partagée")}
      ${LONG_GAME.has(c.players.length) ? check('scaledGoal', 'Partie longue') : ''}
    </fieldset>
    ${actions(online ? button('host', 'Créer la partie', 'primary') : button('start', 'Commencer', 'primary'))}`;
}

/* ---------- en ligne : écrans d'attente ---------- */

const NET_TEXT = {
  starting: 'Préparation du lien…',
  connecting: 'Connexion à la partie…',
  unreachable: "Partie introuvable pour l'instant : l'hôte a peut-être fermé la page. Nouvel essai en cours…",
  offline: 'Service de connexion injoignable. Nouvel essai en cours…',
  unsupported: 'Ce navigateur ne permet pas le jeu en ligne.',
  lost: 'Connexion perdue. Reconnexion…',
  full: 'Cette partie est complète.',
  version: "Les appareils n'ont pas la même version du jeu : rechargez la page de chacun.",
  replaced: "L'hôte a confié votre place à l'ordinateur.",
  closed: "L'hôte a mis fin à la partie.",
};

/** L'invité ne sera plus jamais relié à cette partie : refusé, remplacé, ou l'hôte l'a close. */
const ended = () => net?.role === 'guest' && ['closed', 'full', 'version', 'replaced'].includes(net.status);

/** Places des invités : celles de la partie, ou en attente de la partie, celles des réglages. */
const remotes = () => (app.game?.players ?? app.config.players).filter((p) => p.kind === 'remote');
/** Invités déconnectés, vus de l'hôte (il le sait) ou d'un invité (l'hôte le lui dit). */
const away = () => (net?.role === 'host' ? remotes().filter((p) => !net.session.present(p.seat)).map((p) => p.seat) : net?.away ?? []);
const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} et ${list.at(-1)}` : list[0]);

/** Bandeau d'état de la connexion ; rien quand tout va bien. */
function netStatus(g) {
  if (!net) return '';
  const text = (t, extra = '') => `<div class="net-status" role="status"><p>${t}</p>${extra}</div>`;
  if (net.role === 'host' ? !net.session.count && NET_TEXT[net.status] : net.status !== 'connected') return NET_TEXT[net.status] ? text(NET_TEXT[net.status]) : ''; // rien à dire avant que l'invité rejoigne
  if (!g) return '';
  const missing = g.players.filter((p) => away().includes(p.seat) && p.seat !== net.seat);
  if (!missing.length) return '';
  const p = current(g);
  // l'absent bloque la partie quand vient son tour : l'hôte peut le confier à l'ordinateur
  const replace = net.role === 'host' && g.phase !== 'over' && missing.includes(p)
    ? `<button type="button" class="link" data-act="replace">Confier sa place à l'ordinateur</button>` : '';
  const who = names(missing.map((q) => `<strong>${esc(q.name)}</strong>`));
  return text(`Connexion perdue avec ${who}. La partie reprendra à ${missing.length > 1 ? 'leur' : 'son'} retour.`, replace);
}

/** L'hôte attend ses invités : le lien à envoyer, qui est arrivé, et le départ quand il veut. */
function lobbyView() {
  const link = linkFor(net.code);
  const seats = remotes();
  const here = seats.filter((p) => net.session.present(p.seat));
  const free = seats.filter((p) => !net.tokens[p.seat]);
  const arrival = (p) => `<li>${icon(p.seat)}${net.tokens[p.seat]
    ? `<span>${esc(p.name)}${net.session.present(p.seat) ? '' : ' <small>déconnecté</small>'}</span>`
    : '<span class="waiting">En attente…</span>'}</li>`;
  return `<div class="turn"><h2>Partie en ligne</h2><p class="meta">Envoyez ce lien ${seats.length > 1 ? 'aux autres joueurs' : "à l'autre joueur"}, puis lancez la partie.</p></div>
    <div class="share"><input class="field" value="${esc(link)}" readonly aria-label="Lien de la partie" />
      <button type="button" class="action secondary" data-act="copy">Copier</button></div>
    ${navigator.share ? '<button type="button" class="link" data-act="share">Partager le lien</button>' : ''}
    <ol class="arrivals">${seats.map(arrival).join('')}</ol>
    ${netStatus(null)}
    ${here.length && free.length ? `<p class="meta">${free.length > 1 ? 'Les places encore libres seront jouées' : 'La place encore libre sera jouée'} par l'ordinateur.</p>` : ''}
    ${actions(button('start', 'Commencer', 'primary', !here.length), button('leave', 'Annuler', 'secondary'))}`;
}

/** L'invité a ouvert un lien : il choisit son nom, puis attend que l'hôte lance la partie. */
function joinView() {
  const joining = net.status !== 'idle';
  const meta = !joining ? 'Choisissez votre nom.' : net.status === 'connected' ? "Vous êtes dans la partie. Elle commencera quand l'hôte la lancera." : '';
  return `<div class="turn"><h2>Rejoindre la partie</h2>${meta ? `<p class="meta">${meta}</p>` : ''}</div>
    ${joining ? '' : `<input class="field" data-field="guest-name" value="${esc(net.name)}" placeholder="Votre nom" maxlength="18" autocomplete="off" aria-label="Votre nom" />`}
    ${netStatus(null)}
    ${actions(joining ? button('leave', 'Annuler', 'secondary') : button('join', 'Rejoindre', 'primary'))}
    ${joining ? '' : '<button type="button" class="link" data-act="leave">Jouer sur cet écran plutôt</button>'}`;
}

/* ---------- rendu ---------- */

function showBoard(g, shown) {
  const ghost = g?.phase === 'choose' && shown !== null ? choose(g, shown).climbers : undefined;
  renderPieces(pieces, g, ghost);
  markColumns(board, g, ghost ? g.options[shown].sums : []);
}

function render() {
  const g = app.game;
  document.body.dataset.phase = g?.phase ?? 'setup';
  $('#btn-new-game').hidden = !g;
  panel.innerHTML = !g ? (net?.role === 'host' ? lobbyView() : net?.role === 'guest' ? joinView() : setupView())
    : confirming ? playersView(g) + confirmView()
      : playersView(g) + netStatus(g) + (ended() ? actions(button('leave', 'Nouvelle partie', 'primary'))
        : g.phase === 'over' ? overView(g) : turnView(g)) + (g.log.length ? journalView(g) : '');
  for (const n of panel.querySelectorAll('[data-icon]')) n.append(discIcon(Number(n.dataset.icon), ICON_SIZE[n.classList[1]] ?? 30));
  showBoard(g, held ?? aiPick);
  scheduleAI();
  broadcast();
  keepAwake();
}

/* ---------- veille ----------
   L'écran reste allumé pendant la partie, et en attendant des joueurs en ligne : un téléphone en veille coupe la
   connexion. Si plus rien ne bouge pendant dix minutes, le téléphone oublié sur la table peut s'éteindre. */

const IDLE = 10 * 60 * 1000;
let awake = null; // promesse du verrou de veille, ou null
let idleTimer;

function letSleep() {
  clearTimeout(idleTimer);
  awake?.then((lock) => lock?.release());
  awake = null;
}

/** Appelé à chaque rendu : un verrou refusé (batterie faible) ou perdu est redemandé au suivant. */
function keepAwake() {
  const waiting = net && !ended();
  if (document.hidden || app.game?.phase === 'over' || !(app.game || waiting)) return letSleep();
  clearTimeout(idleTimer);
  idleTimer = setTimeout(letSleep, IDLE);
  if (awake || !navigator.wakeLock) return;
  const asked = navigator.wakeLock.request('screen').catch(() => null);
  const lost = () => { if (awake === asked) awake = null; };
  awake = asked;
  asked.then((lock) => (lock ? lock.addEventListener('release', lost) : lost()));
}
document.addEventListener('visibilitychange', keepAwake); // le navigateur rend le verrou quand la page est cachée

/* ---------- actions ---------- */

/** Le son de ce qui vient d'arriver, en comparant la partie avant et après. */
function announce(prev, next) {
  if (!prev || !next || prev.phase === 'over') return;
  const claimed = (g) => Object.values(g.claimed).filter((p) => p !== null).length;
  const name = next.phase === 'over' ? 'win'
    : next.phase === 'bust' && prev.phase !== 'bust' ? 'bust'
      : claimed(next) > claimed(prev) ? 'summit' : null;
  if (name) cue(name, myTurn(prev));
}

function commit(state) {
  announce(app.game, state);
  app.game = state;
  aiPick = aiDecision = held = null;
  save();
  render();
}

function editConfig(change) {
  change(app.config);
  save();
  render();
}

/** Joue un coup. Le moteur renvoie l'état inchangé quand le coup n'est pas permis : rien ne se passe alors. */
function play(move, ...args) {
  if (busy || confirming || !app.game) return;
  const next = move(app.game, ...args);
  if (next !== app.game) commit(next);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Les dés sautent et changent de face tant que keep() le demande ; le mouvement lui-même est en CSS. */
async function shakeDice(keep) {
  const box = panel.querySelector('.dice');
  if (!box || reducedMotion.matches) return;
  box.classList.remove('idle');
  box.classList.add('rolling');
  while (keep()) {
    for (const d of box.children) d.dataset.v = 1 + Math.floor(Math.random() * 6);
    await wait(120);
  }
}

async function doRoll() {
  if (busy || confirming || !app.game) return;
  const next = roll(app.game);
  if (next === app.game) return;
  busy = true;
  render(); // boutons désactivés pendant que les dés roulent
  cue('roll', myTurn(app.game));
  if (net?.role === 'host') net.session.send({ type: 'rolling' }); // les dés roulent aussi chez l'invité
  let frames = 3; // un saut complet (tumble, style.css)
  await shakeDice(() => frames-- > 0);
  busy = false;
  commit(next);
}

/** Chez l'invité, un coup part chez l'hôte, qui le joue et renvoie l'état ; ailleurs, il est joué ici. */
const local = (act, run) => (i) => {
  if (net?.role !== 'guest') return run(i);
  const g = app.game;
  if (!g || busy || confirming || !myTurn(g)) return;
  net.session.send({ type: 'move', act, ...(Number.isInteger(i) && { i }) });
};

/** Premier nom libre pour un ordinateur : « Ordinateur », puis « Ordinateur 2 », « Ordinateur 3 »… */
function aiName(others) {
  const taken = new Set(others.map((p) => p.name.trim()));
  let name = 'Ordinateur';
  for (let n = 2; taken.has(name); n++) name = `Ordinateur ${n}`;
  return name;
}

/**
 * Joueurs tels qu'ils entrent en partie. En ligne, une place que personne n'a prise (ou que l'hôte a confiée à
 * l'ordinateur) est jouée par l'ordinateur.
 */
function seated(players) {
  const out = players.map((p) => ({ ...p, name: p.name.trim() || `Joueur ${SEATS[p.seat].label}` }));
  // dans l'ordre des couleurs : la revanche, qui inverse l'ordre de jeu, garde les mêmes noms
  for (const p of [...out].sort((a, b) => a.seat - b.seat)) {
    if (p.kind !== 'remote' || (net?.role === 'host' && net.tokens[p.seat])) continue;
    if (p.name === GUEST_NAME) p.name = aiName(out);
    Object.assign(p, { kind: 'ai', level: 'equilibre' });
  }
  return out;
}

const ACTIONS = {
  roll: local('roll', doRoll),
  stop: local('stop', () => play(stop)),
  next: local('next', () => play(endBust)),
  choose: local('choose', (i) => play(choose, i)),
  start: () => {
    if (net?.role === 'guest' || (net?.role === 'host' && !net.session.count)) return;
    commit(newGame(seated(app.config.players), app.config));
  },
  // la revanche inverse l'ordre de jeu ; en ligne, c'est l'hôte qui la lance
  rematch: () => {
    if (net?.role === 'guest') return;
    app.config.players.reverse();
    ACTIONS.start();
  },
  setup: () => (net ? leaveOnline() : commit(null)),
  stats: () => app.game?.phase === 'over' && openStats(),
  ask: () => {
    if (!app.game || app.game.phase === 'over' || ended()) return ACTIONS.setup();
    confirming = true;
    render();
  },
  resume: () => {
    confirming = false;
    render();
  },
  abandon: () => {
    confirming = false;
    ACTIONS.setup();
  },
  add: () => editConfig((c) => {
    c.players.push({ name: aiName(c.players), seat: freeSeat(c.players), kind: 'ai', level: 'equilibre' });
  }),
  remove: (i) => editConfig((c) => c.players.splice(i, 1)),
  host: () => startHosting({ code: newCode(), tokens: {}, game: null }),
  join: () => joinGame(net.code, panel.querySelector('[data-field="guest-name"]')?.value.trim() ?? ''),
  leave: () => leaveOnline(),
  // l'invité dont c'est le tour ne revient pas : l'ordinateur prend sa place, sous son nom
  replace: () => {
    const g = app.game;
    if (net?.role !== 'host' || !g || g.phase === 'over' || current(g).kind !== 'remote' || net.session.present(current(g).seat)) return;
    net.session.release(current(g).seat);
    const next = structuredClone(g);
    Object.assign(current(next), { kind: 'ai', level: 'equilibre' });
    commit(next);
  },
  copy: async (_, btn) => {
    try {
      await navigator.clipboard.writeText(linkFor(net.code));
      btn.textContent = 'Copié';
    } catch {
      panel.querySelector('.share input')?.select(); // copie refusée : le lien est sélectionné, prêt à copier à la main
    }
  },
  rule: (_, btn) => openRules(btn.dataset.rule),
  share: () => navigator.share?.({ title: 'Meije', text: 'Une partie de Meije ?', url: linkFor(net.code) }).catch(() => { }),
};

/* ---------- en ligne ----------
   L'hôte fait foi : il joue tous les coups, les siens, ceux des invités et ceux des ordinateurs, et envoie l'état
   après chaque changement. Un invité ne fait qu'afficher cet état et envoyer ses intentions. */

let sent = '';

/** Envoie l'état aux invités s'il a changé (ou toujours, quand l'un d'eux arrive). */
function broadcast(always = false) {
  if (net?.role !== 'host' || !net.session?.count || !app.game) return;
  const msg = { type: 'state', game: app.game, ui: { aiPick, aiDecision, away: away() } };
  const text = JSON.stringify(msg);
  if (!always && text === sent) return;
  sent = text;
  net.session.send(msg);
}

function startHosting({ code, tokens, game }) {
  net = { role: 'host', code, tokens, status: 'starting' };
  app.game = game;
  net.session = hostSession({
    listen: peerListen(code),
    places: () => remotes().map((p) => p.seat),
    tokens,
    onStatus: (status) => {
      net.status = status;
      if (net.session) render(); // le premier statut arrive avant que la session soit là
    },
    onPresence: () => render(),
    onJoin: (seat, name) => {
      // avant le départ, l'invité donne son nom à sa place ; ensuite, il retrouve la partie où elle en est
      if (!app.game) app.config.players.find((p) => p.seat === seat).name = name || `Joueur ${seat + 1}`;
      save();
      render();
      broadcast(true);
    },
    onMove: (seat, { act, i }) => {
      const g = app.game;
      if (g && g.phase !== 'over' && current(g).kind === 'remote' && current(g).seat === seat) ACTIONS[act](i);
    },
  });
  save();
  render();
}

function joinGame(code, name) {
  net = { role: 'guest', code, name, seat: null, away: [], status: 'connecting', link: peerJoin(code) };
  const saved = stored(GUEST);
  net.session = guestSession({
    connect: net.link.connect,
    hello: () => ({ name: net.name, token: saved.code === code ? saved.token : undefined }),
    onStatus: (status) => {
      net.status = status;
      if (status === 'closed' || status === 'replaced') write(GUEST, null); // le lien ne mène plus nulle part
      render();
    },
    onMessage: (msg) => {
      if (msg.type === 'welcome') {
        net.seat = msg.seat;
        write(GUEST, { code, token: msg.token, name: net.name });
      } else if (msg.type === 'rolling') remoteRoll();
      else if (msg.type === 'state' && validGame(msg.game) && mine(msg.game) >= 0) {
        busy = false;
        announce(app.game, msg.game);
        app.game = msg.game;
        aiPick = msg.ui.aiPick !== null && msg.game.options[msg.ui.aiPick] ? msg.ui.aiPick : null;
        aiDecision = msg.ui.aiDecision;
        net.away = msg.ui.away;
        if (msg.game.phase !== 'choose') held = null;
        render();
      }
    },
  });
  render();
}

/** Chez l'invité, les dés roulent jusqu'à l'arrivée du résultat. */
async function remoteRoll() {
  if (busy) return;
  busy = true;
  render();
  if (app.game) cue('roll', myTurn(app.game));
  const until = Date.now() + 3000; // sans nouvelles de l'hôte, les dés s'arrêtent quand même
  await shakeDice(() => busy && Date.now() < until);
  if (busy) {
    busy = false;
    render();
  }
}

/** Les places en ligne des réglages attendent de nouveaux invités. */
function clearGuests() {
  for (const p of app.config.players) if (p.kind === 'remote') p.name = GUEST_NAME;
}

function leaveOnline() {
  if (!net) return;
  net.session?.close();
  net.link?.destroy();
  write(net.role === 'host' ? ONLINE : GUEST, null);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  net = null;
  confirming = busy = false;
  aiPick = aiDecision = held = null;
  app.game = null;
  clearGuests();
  save();
  render();
}

/* ---------- ordinateur ---------- */

const AI_WAIT = { roll: 360, choose: 400, decide: 320, bust: 760 };

/** Chaque geste de l'ordinateur est d'abord montré, puis joué au passage suivant. */
function scheduleAI() {
  clearTimeout(aiTimer);
  aiStep = null;
  const g = app.game;
  if (!g || busy || confirming || net?.role === 'guest' || $('#rules').open || g.phase === 'over' || !isAI(g)) return;
  const shown = (g.phase === 'choose' && aiPick !== null) || (g.phase === 'decide' && aiDecision !== null);
  aiStep = () => {
    aiStep = null;
    if (g.phase === 'choose' && aiPick === null) {
      aiPick = chooseOption(g, current(g).level);
      render();
    } else if (g.phase === 'decide' && aiDecision === null) {
      aiDecision = shouldStop(g, current(g).level) ? 'stop' : 'roll';
      render();
    } else if (g.phase === 'choose') ACTIONS.choose(aiPick);
    else ACTIONS[{ decide: aiDecision, bust: 'next', roll: 'roll' }[g.phase]]();
  };
  aiTimer = setTimeout(aiStep, shown ? 260 : AI_WAIT[g.phase]);
}

/** Un toucher sur le jeu joue tout de suite le geste en attente de l'ordinateur. */
function hurryAI() {
  if (!aiStep || busy) return;
  clearTimeout(aiTimer);
  aiStep();
}

/* ---------- événements ---------- */

const choiceOf = (e) => e.target.closest?.('.option:enabled');
const index = (node) => Number(node.closest('[data-i]')?.dataset.i);

board.addEventListener('click', hurryAI);
// à la souris, le survol d'une paire montre où iraient les grimpeurs, le clic la joue
const hovered = (e) => e.pointerType !== 'touch' && choiceOf(e);
panel.addEventListener('pointerover', (e) => hovered(e) && showBoard(app.game, index(choiceOf(e))));
panel.addEventListener('pointerout', (e) => hovered(e) && !choiceOf(e).contains(e.relatedTarget) && showBoard(app.game, null));

/* Au doigt, un seul geste : poser montre, glisser compare, relâcher joue ; relâcher hors des paires annule.
   Un toucher bref joue sans passer par l'aperçu. */
let finger = null; // { id, timer, shown } du doigt posé sur les paires

/** Retient la paire sous le doigt, ou aucune ; le plateau la montre si le doigt s'attarde. */
function hold(i) {
  held = i;
  for (const o of panel.querySelectorAll('.option')) o.classList.toggle('held', index(o) === i);
  if (finger?.shown) showBoard(app.game, i);
}

function letGo() {
  clearTimeout(finger?.timer);
  finger = null;
}

panel.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || finger || !choiceOf(e) || e.timeStamp < deaf) return;
  finger = { id: e.pointerId, shown: false };
  finger.timer = setTimeout(() => {
    finger.shown = true;
    write(HOLD, true);
    if (held !== null) showBoard(app.game, held);
  }, 120);
  hold(index(choiceOf(e)));
});
// sur le document : un rendu venu d'ailleurs (partie en ligne) peut remplacer le bouton sous le doigt
document.addEventListener('pointermove', (e) => {
  if (e.pointerId !== finger?.id) return;
  const option = document.elementFromPoint(e.clientX, e.clientY)?.closest('.option:enabled');
  const i = option ? index(option) : null;
  if (i !== held) hold(i);
});
document.addEventListener('pointerup', (e) => {
  if (e.pointerId !== finger?.id) return;
  const i = held;
  letGo();
  deaf = e.timeStamp + 300; // le clic qui suit, ou un double appui, ne joue pas un second coup
  if (i !== null) ACTIONS.choose(i);
});
document.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== finger?.id) return;
  hold(null);
  letGo();
});
// l'appui long n'ouvre pas le menu du navigateur
panel.addEventListener('contextmenu', (e) => finger && e.preventDefault());

panel.addEventListener('click', (e) => {
  const choix = choiceOf(e);
  const btn = choix ?? e.target.closest('[data-act]:enabled');
  if (!btn) return hurryAI();
  // en partie, un bouton en remplace un autre sous le doigt : un double appui ne doit pas jouer deux coups
  if (app.game) {
    if (e.timeStamp < deaf) return;
    deaf = e.timeStamp + 300;
  }
  if (choix) ACTIONS.choose(index(choix));
  else ACTIONS[btn.dataset.act]?.(index(btn), btn);
});

panel.addEventListener('input', (e) => {
  const { field } = e.target.dataset;
  if (field === 'guest-name') return; // lu en rejoignant
  const player = app.config.players[index(e.target)];
  if (field === 'name') player.name = e.target.value;
  else if (field === 'kind') {
    const [kind, level] = e.target.value.split(':');
    // un nom laissé par défaut suit le type de joueur
    const wasRemote = player.kind === 'remote';
    if (kind === 'remote') player.name = GUEST_NAME;
    else if (kind !== player.kind && (wasRemote || /^(Joueur|Ordinateur)( \d+)?$/.test(player.name.trim()))) {
      player.name = kind === 'human' ? `Joueur ${player.seat + 1}` : aiName(app.config.players.filter((q) => q !== player));
      const name = e.target.closest('.seat').querySelector('[data-field="name"]');
      if (name) name.value = player.name;
    }
    Object.assign(player, { kind }, level && { level });
    if (kind !== 'ai') delete player.level;
    // une place en ligne n'a pas de nom à saisir, et la partie se crée autrement
    if (wasRemote || kind === 'remote') {
      save();
      return render();
    }
  } else {
    app.config[field] = e.target.checked;
    const other = EXCLUSIVE[field];
    if (other && e.target.checked) {
      app.config[other] = false;
      panel.querySelector(`[data-field="${other}"]`).checked = false;
    }
  }
  save();
  if (field === 'scaledGoal') render(); // l'objectif affiché change
});

// raccourcis : 1 à 6 pour une paire, Entrée pour lancer, S pour s'arrêter
document.addEventListener('keydown', (e) => {
  const g = app.game;
  if (!g || confirming || g.phase === 'over' || !myTurn(g) || e.target.closest('input, select, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  const act = g.phase === 'choose' && g.options[key - 1] ? () => ACTIONS.choose(key - 1)
    : key === 's' && g.phase === 'decide' ? ACTIONS.stop
      : key === 'enter' && !e.target.closest('button') ? ACTIONS.roll : null;
  if (act) {
    e.preventDefault();
    act();
  }
});

// sur mobile, l'en-tête tient dans un menu, refermé dès qu'on y choisit quelque chose ou qu'on touche ailleurs
const header = $('.header');
const menu = $('#btn-menu');
const openMenu = (open) => {
  header.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', open);
};
menu.addEventListener('click', () => openMenu(!header.classList.contains('open')));
document.addEventListener('click', (e) => {
  if (e.target.closest('nav button') || !header.contains(e.target)) openMenu(false);
});

/** Ouvre les règles ; depuis une variante, sur sa règle, mise en évidence. L'ordinateur attend que l'on ait fini. */
function openRules(variant) {
  clearTimeout(aiTimer);
  const dialog = $('#rules');
  for (const li of dialog.querySelectorAll('.focus')) li.classList.remove('focus');
  dialog.showModal();
  const target = variant && dialog.querySelector(`#rule-${variant}`);
  if (target) {
    target.classList.add('focus');
    target.scrollIntoView({ block: 'center' });
  } else dialog.scrollTop = 0;
}
$('#btn-rules').addEventListener('click', () => openRules());
$('#rules').addEventListener('close', scheduleAI);
// toucher à côté d'une fenêtre la ferme
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (e) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)) dialog.close();
  });
}
$('#btn-new-game').addEventListener('click', ACTIONS.ask);

const sound = $('#btn-sound');
function showSound() {
  const label = soundOn() ? 'Couper le son' : 'Activer le son';
  sound.title = label;
  sound.setAttribute('aria-label', label);
  sound.querySelector('span').textContent = label;
  sound.classList.toggle('muted', !soundOn());
}
sound.addEventListener('click', () => {
  setSound(!soundOn());
  showSound();
});
showSound();

// plein écran là où le navigateur le permet ; sur iPhone, passer par « Sur l'écran d'accueil »
const fullscreen = $('#btn-fullscreen');
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', () =>
  (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { })); // refus du navigateur : on reste comme on est
document.addEventListener('fullscreenchange', () => {
  const label = document.fullscreenElement ? 'Quitter le plein écran' : 'Plein écran';
  fullscreen.title = label;
  fullscreen.setAttribute('aria-label', label);
  fullscreen.querySelector('span').textContent = label;
  fullscreen.setAttribute('aria-pressed', !!document.fullscreenElement);
});

// sur écran étroit, le plateau est cadré au plus près des voies, drapeaux de la 2, de la 7 et de la 12 compris
const frame = () => {
  for (const layer of board.children) layer.setAttribute('viewBox', narrow.matches ? '176 62 648 794' : '6 70 988 910');
};
narrow.addEventListener('change', frame);
frame();
/** Un lien de partie ouvre l'écran pour rejoindre ; l'invité qui revient après un rechargement est reconnecté. */
function openLink(code) {
  if (net) return;
  const saved = stored(GUEST);
  if (saved.code === code && typeof saved.name === 'string') return joinGame(code, saved.name);
  net = { role: 'guest', code, name: typeof saved.name === 'string' ? saved.name : '', status: 'idle' };
  render();
}

// en quittant ou en rechargeant la page, l'autre côté est prévenu tout de suite, sans attendre le silence
addEventListener('pagehide', () => {
  net?.session?.hangUp();
  net?.link?.destroy();
});

addEventListener('hashchange', () => {
  const code = codeFromHash(location.hash);
  if (code && !net) openLink(code);
});

try {
  const code = codeFromHash(location.hash);
  const online = stored(ONLINE);
  if (code) openLink(code);
  // l'hôte qui recharge la page reprend sa partie en ligne, là où elle en était
  else if (app.config.players.some((p) => p.kind === 'remote') && typeof online.code === 'string' && online.tokens && typeof online.tokens === 'object') {
    const tokens = Object.fromEntries(Object.entries(online.tokens).filter(([seat, t]) => SEATS[seat] && typeof t === 'string'));
    startHosting({ code: online.code, tokens, game: validGame(online.game) ? online.game : null });
  } else {
    clearGuests();
    render();
  }
} catch {
  // dernier filet : une partie sauvegardée que cette version ne sait plus afficher est abandonnée
  app.game = null;
  render();
}

// cache hors ligne (public/sw.js), en production seulement ; une fois la page chargée, on lui dit quels fichiers garder
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => { }); // sans cache, le jeu marche quand même
  addEventListener('load', () => setTimeout(async () => {
    const sw = await navigator.serviceWorker.ready;
    sw.active?.postMessage(performance.getEntriesByType('resource').map((r) => r.name));
  }, 3000));
}
