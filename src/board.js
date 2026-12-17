// Plateau : la toile sérigraphiée (fixe) et les pions en bois (animés).

import { COLUMNS, HEIGHTS, winningColumns } from './game.js';
import toile from './toile.webp'; // imprimée d'avance par scripts/toile.mjs, d'après toile.svg

const NS = 'http://www.w3.org/2000/svg';
const CELL_R = 17;

// Hauteur du sommet et du pied des voies selon leur écart à la voie 7.
const TOP = [127, 158, 202, 271, 317, 379];
const FOOT = [832, 812, 761, 707, 638, 607];

// Sièges : nom de la couleur et motif gravé sur le pion. Les couleurs elles-mêmes sont dans style.css ([data-seat]).
export const SEATS = [
  { label: 'rouge', mark: 'M0 -7 L6.3 4.3 L-6.3 4.3 Z' },
  { label: 'vert', mark: 'M-5 -5 H5 V5 H-5 Z' },
  { label: 'violet', mark: 'M-5.5 0 A5.5 5.5 0 1 0 5.5 0 A5.5 5.5 0 1 0 -5.5 0' },
  { label: 'orange', mark: 'M0 -7 L7 0 L0 7 L-7 0 Z' },
];
const CLIMBER_MARK = 'M-5.6 3.2 L0 -3.8 L5.6 3.2';

const el = (name, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

/** Centre de la case `step` (1 = pied, HEIGHTS[col] = sommet). */
function cellXY(col, step) {
  const d = Math.abs(col - 7);
  return [500 + (col - 7) * 57, FOOT[d] - ((step - 1) * (FOOT[d] - TOP[d])) / (HEIGHTS[col] - 1)];
}

const defs = () =>
  el('defs', {},
    // encre d'impression : trait à peine irrégulier, légers manques sur le grain de la toile ; sur ordinateur
    // seulement (--print, style.css), un téléphone peine à recalculer ce bruit
    el('filter', { id: 'screenprint' },
      el('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.8, numOctaves: 2, seed: 3, result: 'grain' }),
      el('feDisplacementMap', { in: 'SourceGraphic', in2: 'grain', scale: 1.3, xChannelSelector: 'R', yChannelSelector: 'G', result: 'trait' }),
      el('feTurbulence', { type: 'fractalNoise', baseFrequency: 1.6, seed: 9, result: 'fibres' }),
      el('feColorMatrix', { in: 'fibres', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 1.75', result: 'couverture' }),
      el('feComposite', { in: 'trait', in2: 'couverture', operator: 'in' })),
    // ombre portée : un dégradé, bien plus léger qu'un flou
    el('radialGradient', { id: 'soft-shadow' },
      el('stop', { offset: 0.62, 'stop-color': '#3b2a12', 'stop-opacity': 0.3 }), el('stop', { offset: 1, 'stop-color': '#3b2a12', 'stop-opacity': 0 })),
    el('radialGradient', { id: 'wood-edge', r: '62%' },
      el('stop', { offset: 0.6, 'stop-opacity': 0 }), el('stop', { offset: 1, 'stop-opacity': 0.16 })),
    el('pattern', { id: 'wood-grain', width: 40, height: 40, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-28)' },
      el('path', { d: 'M0 6Q10 4 20 7T40 6M0 17Q12 15 22 18T40 16M0 29Q9 27 20 30T40 28', class: 'grain' }),
      el('path', { d: 'M0 11Q14 9 24 12T40 11M0 23Q10 21 20 24T40 22M0 35Q12 33 24 36T40 34', class: 'grain light' })));

/**
 * Dessine la toile imprimée et renvoie la couche des pions. Deux SVG superposés : ce qui bouge ne fait
 * pas redessiner ce qui est imprimé.
 */
export function buildBoard(board) {
  const print = el('svg', { 'aria-hidden': 'true' },
    defs(),
    el('image', { href: toile, width: 1000, height: 1000 }),
    // Lettrage de la toile, à sa place et à sa taille : petit mot dessus, gros mot dessous, « ! » détaché.
    el('text', { class: 'lettering' },
      el('tspan', { x: 80, y: 466, class: 'minor' }, 'Can\'t'),
      el('tspan', { x: 68, y: 500, class: 'major' }, 'stop'),
      el('tspan', { dx: 8, class: 'major' }, '!')));

  for (const col of COLUMNS) {
    const h = HEIGHTS[col];
    const [x, foot] = cellXY(col, 1);
    const voie = el('g', { class: 'route', 'data-col': col }, el('line', { x1: x, y1: foot, x2: x, y2: cellXY(col, h)[1] }));
    for (let step = 1; step <= h; step++) {
      const [cx, cy] = cellXY(col, step);
      const summit = step === h;
      voie.append(el('circle', { cx, cy, r: summit ? CELL_R + 4 : CELL_R, class: summit ? 'summit-cell' : 'cell' }),
        el('text', { x: cx, y: cy + (summit ? 7 : 5.5), class: summit ? 'summit-num' : 'num' }, col));
    }
    print.append(voie);
  }
  const pieces = el('svg', { class: 'pieces', 'aria-hidden': 'true' }, el('g'), el('g')); // pions, puis grimpeurs par-dessus
  board.append(print, pieces);
  return pieces;
}

/** Un pion en bois centré sur l'origine : celui d'un siège, ou sans siège le bois clair d'un grimpeur. */
function disc(seat, r = CELL_R + 2) {
  return el('g', seat === undefined ? { class: 'disc' } : { class: 'disc', 'data-seat': seat },
    el('ellipse', { cx: 1.5, cy: r * 0.38, rx: r + 4, ry: r * 0.92 + 4, fill: 'url(#soft-shadow)' }),
    el('circle', { cy: r * 0.24, r, class: 'side' }),
    el('circle', { r, class: 'face' }),
    el('circle', { r, fill: 'url(#wood-grain)' }),
    el('circle', { r, fill: 'url(#wood-edge)' }),
    el('path', { d: SEATS[seat]?.mark ?? CLIMBER_MARK, class: 'engraving', transform: `scale(${r / 19})` }));
}

/**
 * Drapeau imprimé à l'encre, planté derrière le centre du pion d'un sommet conquis, avec en réserve le signe gravé
 * sur le pion : le signe dit à qui est le sommet sans compter sur la seule couleur. Il flotte vers l'extérieur de la montagne,
 * où le sommet voisin est plus bas, et reste sous le bord du plateau au sommet du 7.
 */
const flag = (seat, col) => el('g', { class: 'flag', 'data-seat': seat },
  el('g', { transform: `scale(${col < 7 ? -1 : 1} 1)` },
    el('line', { x1: 0, y1: -2, x2: 0, y2: -52 }),
    el('circle', { cy: -53, r: 2.2, class: 'knob' }),
    el('path', { d: 'M1 -51 C10 -54 21 -48 34 -51 L34 -30 C21 -27 10 -33 1 -30 Z', class: 'cloth' }),
    el('path', { d: SEATS[seat].mark, class: 'mark', transform: 'translate(17.5 -40.5) scale(0.82)' })));

/** Pion seul, pour le panneau. */
export const discIcon = (seat, size) =>
  el('svg', { viewBox: '-16 -16 32 34', width: size, height: size, 'aria-hidden': 'true', class: 'disc-icon' }, disc(seat, 13));

// Décalages des pions qui partagent une case : [dx, dy, échelle].
const SPREAD = [[[0, 0, 1]], [[-9, 0, 0.78], [9, 0, 0.78]], [[-9, 5, 0.7], [9, 5, 0.7], [0, -8, 0.7]],
  [[-9, -7, 0.64], [9, -7, 0.64], [-9, 8, 0.64], [9, 8, 0.64]]];
const ON_TOP = [0, -3, 1.08];
const PERCHED = [0, -12, 0.94]; // grimpeur sur une case occupée : le pion dessous reste visible

/** Pièces à afficher : pions posés, sommets conquis, grimpeurs et grimpeurs fantômes de l'aperçu. */
function piecesOf(s, ghost = {}) {
  const out = new Map();
  for (const col of s ? COLUMNS : []) {
    const owner = s.claimed[col];
    if (owner !== null) {
      out.set(`sommet-${col}`, { seat: s.players[owner].seat, owner, col, step: HEIGHTS[col], slot: [0, 0, 1.15] });
      continue;
    }
    const byStep = {};
    s.players.forEach((p, i) => p.progress[col] && (byStep[p.progress[col]] ??= []).push(i));
    for (const [step, group] of Object.entries(byStep))
      group.forEach((i, k) => out.set(`p${i}-${col}`, { seat: s.players[i].seat, owner: i, col, step: +step, slot: SPREAD[group.length - 1][k] }));
  }
  const slot = (col, step) => (s.players.some((p) => p.progress[col] === step) ? PERCHED : ON_TOP);
  for (const [col, step] of Object.entries(s?.climbers ?? {}))
    out.set(`g-${col}`, { col, step, slot: slot(col, step), kind: 'climber', falling: s.phase === 'bust', back: s.players[s.current].progress[col] });
  for (const [col, step] of Object.entries(ghost))
    if (s.climbers[col] !== step) out.set(`f-${col}`, { col, step, slot: slot(col, step), kind: 'ghost' });
  // chute : la place des grimpeurs perdus reste marquée en tirets jusqu'au tour suivant
  if (s?.phase === 'bust') for (const [col, step] of Object.entries(s.climbers)) out.set(`t-${col}`, { col, step, slot: [0, 0, 1], kind: 'trace' });
  return out;
}

/** Met la couche des pions à jour en gardant les nœuds existants, pour que les déplacements s'animent. */
export function renderPieces(layer, s, ghost) {
  const wanted = piecesOf(s, ghost);
  const winning = s?.phase === 'over' ? winningColumns(s) : [];
  for (const node of layer.querySelectorAll('.piece'))
    if (!wanted.has(node.dataset.key) && !node.classList.contains('leaving')) {
      node.classList.add('leaving');
      setTimeout(() => node.remove(), 420);
    }
  for (const [key, p] of wanted) {
    const summit = key.startsWith('sommet-');
    let node = layer.querySelector(`[data-key="${key}"]:not(.leaving)`);
    if (!node) {
      node = el('g', { class: `piece placed ${p.kind ?? ''}${summit ? ' claimed' : ''}`, 'data-key': key });
      if (p.kind === 'ghost') node.append(el('circle', { r: CELL_R + 7, class: 'halo' }));
      node.append(p.kind === 'trace' ? el('circle', { r: CELL_R + 6, class: 'trace' }) : disc(p.seat));
      if (summit) node.prepend(flag(p.seat, Number(p.col)));
      layer.children[p.kind ? 1 : 0].append(node);
    }
    // chute : le grimpeur culbute jusqu'au pion d'où il était parti, ou jusqu'au pied de la voie
    const [x, y] = cellXY(Number(p.col), p.falling ? p.back || 1 : p.step);
    const [dx, dy, scale] = p.falling ? [0, p.back ? -9 : 34, 0.85] : p.slot;
    const turn = p.falling ? (p.col % 2 ? -200 : 160) : 0;
    // --piece grossit les pions sur petit écran (style.css)
    const zoomed = (n) => `calc(${n} * var(--piece, 1))`;
    node.style.transform = `translate(${x}px, ${y}px) translate(${zoomed(`${dx}px`)}, ${zoomed(`${dy}px`)}) rotate(${turn}deg) scale(${zoomed(scale)})`;
    node.classList.toggle('falling', !!p.falling);
    // fin de partie : les sommets gagnants se posent l'un après l'autre, les autres pions s'effacent
    const rank = summit ? winning.indexOf(Number(p.col)) : -1;
    node.classList.toggle('faded', winning.length > 0 && rank < 0 && p.owner !== s.winner);
    node.classList.toggle('winning', rank >= 0);
    node.style.setProperty('--rank', Math.max(rank, 0));
    // la couronne entoure le pion tel qu'on le voit, tranche et ombre comprises, un peu sous son centre
    if (rank >= 0 && !node.querySelector('.crown')) node.prepend(el('circle', { cx: 0.75, cy: 2.5, r: CELL_R + 9, class: 'crown' }));
  }
}

/**
 * Cordées : sous chaque pion arrêté, la voie prend la couleur du joueur, du pied jusqu'au pion ;
 * l'avancée du tour en cours est en pointillés. Plusieurs cordes se rangent côte à côte ; à deux,
 * l'une longe la ligne de la voie à gauche, l'autre à droite, la ligne restant visible entre elles.
 */
function ropes(s, col) {
  const out = [];
  const duo = s.players.length === 2;
  const rope = (player, from, to, cls) => {
    const { seat } = s.players[player];
    const x = cellXY(col, 1)[0] + (duo ? (player ? 3 : -3) : (seat - 1.5) * 3.4);
    out.push({ x1: x, x2: x, y1: cellXY(col, from)[1], y2: cellXY(col, to)[1], class: cls, 'data-seat': seat });
  };
  s.players.forEach((p, i) => p.progress[col] > 1 && rope(i, 1, p.progress[col], 'rope'));
  const climb = s.climbers[col];
  if (climb && s.phase !== 'bust') rope(s.current, Math.max(1, s.players[s.current].progress[col]), climb, 'rope pending');
  return out;
}

const drawn = new WeakMap(); // voie → cordes déjà tracées : seules les voies qui changent sont redessinées

/** Met en évidence des voies (aperçu d'un choix, victoire), marque les voies conquises et trace les cordées. */
export function markColumns(board, s, highlighted = []) {
  const winning = s?.phase === 'over' ? winningColumns(s) : [];
  board.classList.toggle('ended', winning.length > 0);
  for (const v of board.querySelectorAll('.route')) {
    const col = Number(v.dataset.col);
    const owner = s?.claimed[col] ?? null;
    v.classList.toggle('winning', winning.includes(col));
    v.classList.toggle('targeted', highlighted.includes(col));
    v.classList.toggle('taken', owner !== null);
    if (owner === null) delete v.dataset.seat;
    else v.dataset.seat = s.players[owner].seat;
    const lines = s && owner === null ? ropes(s, col) : [];
    const key = JSON.stringify(lines);
    if (key === (drawn.get(v) ?? '[]')) continue;
    drawn.set(v, key);
    v.querySelector('.ropes')?.remove();
    v.querySelector('line').after(el('g', { class: 'ropes' }, ...lines.map((attrs) => el('line', attrs))));
  }
}
