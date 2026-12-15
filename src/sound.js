// Sons et vibrations : tout est synthétisé (Web Audio), aucun fichier à charger. Un seul réglage coupe les deux.

const KEY = 'meije:son';
const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const VOLUME = 0.5;

let ctx = null;
let out = null;
let on = true;
try {
  on = localStorage.getItem(KEY) !== 'non';
} catch {
  // stockage indisponible : le son reste actif
}

export const soundOn = () => on;

export function setSound(value) {
  on = value;
  try {
    localStorage.setItem(KEY, on ? 'oui' : 'non');
  } catch {
    // le réglage ne vaudra que pour cette visite
  }
  if (on) wake();
  else ctx?.suspend().catch(() => {});
}

/** Les navigateurs n'ouvrent le son qu'après un geste : chaque geste le réveille au besoin. */
function wake() {
  if (!on || !Context) return;
  if (!ctx) {
    ctx = new Context();
    out = ctx.createGain();
    out.gain.value = VOLUME;
    out.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
if (globalThis.document) for (const type of ['click', 'keydown']) addEventListener(type, wake, true);

/** Enveloppe d'une note frappée : attaque nette, puis extinction. */
function envelope(c, to, at, length, level) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(level, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  g.connect(to);
  return g;
}

function note(c, to, at, freq, length, level, end = freq) {
  const o = c.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(end, at + length);
  o.connect(envelope(c, to, at, length, level));
  o.start(at);
  o.stop(at + length);
}

/** Choc de bois : une note très brève, qui tombe un peu. */
const knock = (c, to, at, freq, level) => note(c, to, at, freq, 0.05, level, freq * 0.6);

const SOUNDS = {
  // les dés s'entrechoquent le temps de rouler, puis se posent
  roll(c, to, t) {
    for (let i = 0; i < 8; i++) knock(c, to, t + i * 0.05 + Math.random() * 0.025, 700 + Math.random() * 700, 0.1 + Math.random() * 0.12);
    knock(c, to, t + 0.44, 420, 0.3);
    knock(c, to, t + 0.49, 340, 0.22);
  },
  // trois marches dégringolées
  bust(c, to, t) {
    [330, 262, 196].forEach((f, i) => note(c, to, t + i * 0.11, f, 0.2, 0.28, f * 0.8));
    note(c, to, t + 0.34, 110, 0.35, 0.45, 70);
  },
  summit(c, to, t) {
    [523, 659, 784].forEach((f, i) => note(c, to, t + i * 0.09, f, 0.4, 0.22));
  },
  win(c, to, t) {
    [523, 659, 784, 1047].forEach((f, i) => note(c, to, t + i * 0.12, f, 0.45, 0.22));
    [523, 659, 784].forEach((f) => note(c, to, t + 0.5, f, 1.1, 0.14));
  },
};

const BUZZ = { roll: 15, bust: [40, 50, 80], summit: [20, 40, 40], win: [30, 50, 30, 50, 120] };

export const strike = (name, c, to, t) => SOUNDS[name](c, to, t);

/** Joue un son ; l'appareil ne vibre que pour les coups de celui qui le tient. */
export function cue(name, own) {
  if (!on || document.hidden) return;
  if (ctx) strike(name, ctx, out, ctx.currentTime + 0.01);
  if (own && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(BUZZ[name]);
}
