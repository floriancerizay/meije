// Imprime la toile une fois pour toutes : src/toile.webp (la montagne tramée) et src/tissu.webp (le grain de la toile).
// Ces textures viennent de filtres SVG de bruit, bien trop lourds pour être recalculés par un téléphone à chaque coup.
// À relancer après une retouche de src/toile.svg :  npm run toile  (CHROME=/chemin/vers/chrome si besoin)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? 'google-chrome';
const INK = '#2459b3'; // --ink de style.css
const src = (name) => new URL(`../src/${name}`, import.meta.url);

// seuls les tracés des calques de toile.svg servent, leur style est celui du jeu
const toile = readFileSync(src('toile.svg'), 'utf8');
const paths = (layer, attrs) => {
  const group = toile.slice(toile.indexOf(`<g id="${layer}"`)).split('</g>')[0];
  return [...group.matchAll(/<path[^>]*?\sd="([^"]+)"/g)].map(([, d]) => `<path d="${d}" ${attrs}/>`).join('');
};

const stroke = (width) => `fill="none" stroke="${INK}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"`;

// Demi-teinte : un écran de points (rouge, plus vif au centre de chaque point) et un ton (vert,
// adouci sur les bords des zones) auquel s'ajoute un bruit large, pour que l'encrage varie d'un
// endroit à l'autre. Un point s'encre là où écran + ton dépassent le seuil : il grossit avec le
// ton, et la somme plafonnée à 1 l'empêche de toucher ses voisins.
const mountain = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1000 1000">
  <defs>
    <radialGradient id="dot"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#000"/></radialGradient>
    <pattern id="screen" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">
      <rect width="8" height="8"/><circle cx="2" cy="2" r="3.4" fill="url(#dot)"/><circle cx="6" cy="6" r="3.4" fill="url(#dot)"/>
    </pattern>
    <filter id="blur"><feGaussianBlur stdDeviation="4.5"/></filter>
    <filter id="halftone" x="0" y="0" width="1000" height="1000" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.011" numOctaves="2" seed="11"/>
      <feColorMatrix values="0 0 0 0 0  0.8 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="nuances"/>
      <feComposite in="SourceGraphic" in2="nuances" operator="arithmetic" k2="1" k3="1"/>
      <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  9 9 0 0 -12.6" result="points"/>
      <feFlood flood-color="${INK}"/>
      <feComposite in2="points" operator="in"/>
    </filter>
    <filter id="screenprint">
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="3" result="grain"/>
      <feDisplacementMap in="SourceGraphic" in2="grain" scale="1.3" xChannelSelector="R" yChannelSelector="G" result="trait"/>
      <feTurbulence type="fractalNoise" baseFrequency="1.6" seed="9" result="fibres"/>
      <feColorMatrix in="fibres" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 1.75" result="couverture"/>
      <feComposite in="trait" in2="couverture" operator="in"/>
    </filter>
    <clipPath id="cloth">${paths('contour', '')}</clipPath>
  </defs>
  <g filter="url(#screenprint)">
    <g clip-path="url(#cloth)">
      <g filter="url(#halftone)">
        <rect width="1000" height="1000" fill="url(#screen)"/>
        <g style="mix-blend-mode:lighten" filter="url(#blur)">${paths('trame-claire', 'fill="rgb(0 90 0)"')}${paths('trame-dense', 'fill="rgb(0 140 0)"')}</g>
      </g>
      ${paths('traits', stroke(2.1))}
    </g>
    ${paths('contour', stroke(3))}
  </g>
</svg>`;

// carreau de 240 px, opaque : le fil de la toile tous les 3 px, et par-dessus le grain
const cloth = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 240 240">
  <defs>
    <pattern id="weft" width="240" height="3" patternUnits="userSpaceOnUse"><rect y="2" width="240" height="1" fill="rgb(120 104 72)" fill-opacity="0.04"/></pattern>
    <pattern id="warp" width="3" height="240" patternUnits="userSpaceOnUse"><rect width="1" height="240" fill="#fff" fill-opacity="0.16"/></pattern>
    <filter id="f" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".9 .55" numOctaves="3" seed="5" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .4 0 0 0 0 .34 0 0 0 0 .24 0 0 0 .32 -.12"/></filter>
  </defs>
  <rect width="240" height="240" fill="#ebe3d1"/><rect width="240" height="240" fill="url(#warp)"/><rect width="240" height="240" fill="url(#weft)"/>
  <rect width="240" height="240" filter="url(#f)"/>
</svg>`;

/** Dessine un SVG dans Chrome et enregistre l'image : --dump-dom rend le canevas en texte, sans dépendance. */
function print(svg, size, quality, file) {
  const dir = mkdtempSync(join(tmpdir(), 'toile-'));
  try {
    const page = join(dir, 'page.html');
    writeFileSync(page, `<!doctype html><body><script>
      const img = new Image();
      img.onload = () => {
        const c = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
        c.getContext('2d').drawImage(img, 0, 0);
        document.body.textContent = c.toDataURL('image/webp', ${quality});
      };
      img.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg).replaceAll('<', '\\u003c')});
    </script></body>`);
    const dom = execFileSync(CHROME, ['--headless', '--disable-gpu', `--user-data-dir=${join(dir, 'profil')}`, '--virtual-time-budget=20000', '--dump-dom', `file://${page}`],
      { encoding: 'utf8', maxBuffer: 2 ** 26, stdio: ['ignore', 'pipe', 'ignore'] });
    const data = /data:image\/webp;base64,([A-Za-z0-9+/=]+)/.exec(dom)?.[1];
    if (!data) throw new Error(`${file} : Chrome n'a pas rendu d'image`);
    const bytes = Buffer.from(data, 'base64');
    writeFileSync(src(file), bytes);
    console.log(`src/${file} : ${size} × ${size}, ${Math.round(bytes.length / 1024)} Ko`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

print(mountain(1600), 1600, 0.2, 'toile.webp');
print(cloth(480), 480, 0.85, 'tissu.webp');
