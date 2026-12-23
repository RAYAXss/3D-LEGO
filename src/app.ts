import '@fontsource-variable/rethink-sans';
import './style.css';
import { zip, strToU8, type AsyncZippable } from 'fflate';
import { importModel, loadColors, loadModels, loadPack, loadPartGeom, loadParts, thumbUrl, type ModelInfo, type PartRow } from './data.ts';
import { brickSpec, makeBrick } from './core/brick.ts';
import { BEDS, usable, LDU, SETTINGS, filamentMeters, packPlates, plaFit, preparePart, slicerPreset, volume, PLA_DENSITY, type Bed, type Plate, type PlateItem, type PrintPart } from './core/print.ts';
import { to3MF, toOBJ, type PlacedMesh } from './core/export.ts';
import { ioToLdraw } from './core/io.ts';
import { initUnion } from './core/union.ts';
import manifoldWasm from 'manifold-3d/manifold.wasm?url';
/** Union des coques (Manifold) : à attendre avant toute préparation de pièce. */
const printReady = () => initUnion(manifoldWasm).catch(() => toast('Le module de fusion des volumes n’a pas pu se charger : les pièces restent en plusieurs coques.'));
import type { PackModel } from './core/pack.ts';
import { Stage, colorOf, partThumb, singlePart, type Colors } from './viewer.ts';

const app = document.getElementById('app')!;
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const nf = new Intl.NumberFormat('fr-FR');
const mm = (ldu: number) => (ldu * LDU).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
const dims = (s: ArrayLike<number>) => `${mm(s[0])} × ${mm(s[2])} × ${mm(s[1])} mm`;
const plural = (n: number, w: string) => `${nf.format(n)} ${w}${n > 1 ? 's' : ''}`;
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const slug = (s: string) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pause = () => new Promise((r) => setTimeout(r));

// ------------------------------------------------ réglages mémorisés
const prefs = { bed: 'x1c', fit: 0.1, mode: 'mono' as 'mono' | 'color', mono: '#a0a5a9', format: '3mf', gap: 3 };
try {
  const { byColor, ...kept } = JSON.parse(localStorage.getItem('brickforge') ?? '{}');
  Object.assign(prefs, kept);
  // Anciennes valeurs : un plateau de 256 mm pour plusieurs imprimantes, et « une couleur par planche » coché d'office.
  if (byColor !== undefined) prefs.bed = ({ a1mini: 'a1m', h2d: 'h2d' } as Record<string, string>)[prefs.bed] ?? 'x1c';
} catch { /* stockage indisponible */ }
const savePrefs = () => { try { localStorage.setItem('brickforge', JSON.stringify(prefs)); } catch { /* idem */ } };

function toast(msg: string) {
  document.querySelector('.toast')?.remove();
  const d = document.createElement('div');
  d.className = 'toast';
  d.role = 'status';
  d.textContent = msg;
  document.body.append(d);
  setTimeout(() => d.remove(), 6000);
}
async function save(filename: string, data: Uint8Array | string) {
  const blob = new Blob([data as BlobPart], { type: filename.endsWith('.3mf') ? 'model/3mf' : filename.endsWith('.zip') ? 'application/zip' : 'text/plain' });
  const host = (window as any).claude;
  if (host?.use) {
    const d = await host.use('downloads');
    if (!d) return toast('Le téléchargement n’est pas disponible dans cet aperçu.');
    try { await d.save({ filename, data: blob }); } catch (e) { toast(`Fichier non enregistré : ${(e as Error).message ?? 'refusé'}`); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

let stage: Stage | null = null;
let cleanup: (() => void)[] = [];
function reset() {
  stage?.dispose();
  stage = null;
  cleanup.forEach((f) => f());
  cleanup = [];
  window.scrollTo(0, 0);
}
function makeStage(el: HTMLElement): Stage | null {
  try {
    return (stage = new Stage(el));
  } catch {
    el.insertAdjacentHTML('beforeend', '<p class="wait">La 3D (WebGL) est désactivée sur cet appareil. La liste des pièces et l’export restent utilisables.</p>');
    return null;
  }
}

// ================================================================ PLANS

/** Un plan « complet » : plusieurs étapes, toutes ses pièces, un vrai modèle 3D. */
const complete = (m: ModelInfo) => !m.kit && m.steps > 1 && !m.missing;
/** Modèles pour tout-petits (Fabuland, premiers âges) et thèmes Elves et Friends : retirés du catalogue. */
const forToddlers = (m: ModelInfo) => m.theme === 'Fabuland' || m.theme === 'Elves' || m.theme === 'Friends' || /^My First/i.test(m.title);
/** Monstres, animaux, robots et personnages : les modèles les plus « créatures » du catalogue. */
const creature = (m: ModelInfo) => (m.theme === 'Mixels' || m.theme === 'Brickheadz'
  || /dragon|dino(?!.*explorer)|monster(?!.*crush)|creature|beast|robot(?!.*(command|revenge))|mech|crocodile|parrot|pelican|panda|bat|owl|wolf|lion|tiger|bear|eagle|spider|scorpion|serpent|alien|ghost|pumpkin|giraffe|elephant|unicorn|fish|butterfly|apatosaurus|raptor|turkey|bunny|penguin|frog|droid/i.test(m.title) && !/house|shop|cafe|hospital|salon|camper/i.test(m.title));
/** Thèmes regroupés et nommés comme dans le catalogue LEGO actuel : Town et Legoland vont dans City, etc. */
const THEME_NAMES: Record<string, string> = {
  Town: 'City', Legoland: 'City', Space: 'Espace', Train: 'Trains', Boat: 'Bateaux', Seasonal: 'Saisons et fêtes', Western: 'Far West',
  Promotional: 'Éditions promotionnelles', 'Super Heroes DC': 'DC', 'The Hobbit and Lord of the Rings': 'Le Seigneur des Anneaux',
  System: 'Classic', 'Universal Building Set': 'Classic', 'Brickheadz': 'BrickHeadz', "Pharaoh's Quest": 'Pharaoh’s Quest',
};
const themeOf = (m: ModelInfo) => THEME_NAMES[m.theme] ?? m.theme;
/** Univers transverses, comme les « intérêts » du site LEGO : un plan peut appartenir à plusieurs. */
const LICENSED = /simpsons|big bang|central perk|wall.e|voltron|shield|bond|emmet|benny|sweet mayhem|ninjago|lloyd|master wu|batman|spider|iron man|hulk|ghostbusters|jurassic|minecraft|steve & creeper|mickey|minnie|donald|goofy|elsa|anna & olaf|belle|incredible|jack skellington|marty mcfly|jack sparrow|salazar/i;
const PLAIN_HEADZ = /sheep|cat|puppy|shepherd|bear|bunny|chick|bee$|turkey|panda|witch|ghost|scarecrow|clown|nutcracker|claus|reindeer|dragon dance|lady liberty/i;
const UNIVERSES: { id: string; name: string; test: (m: ModelInfo, hay: string) => boolean }[] = [
  { id: 'u-creatures', name: 'Créatures et personnages', test: (m) => creature(m) },
  { id: 'u-films', name: 'Films, séries et jeux vidéo', test: (m) => ['Star Wars', 'Harry Potter', 'The Hobbit and Lord of the Rings', 'Super Heroes DC', 'Speed Racer'].includes(m.theme) || (m.theme === 'Brickheadz' && !PLAIN_HEADZ.test(m.title)) || LICENSED.test(m.title) },
  { id: 'u-vehicules', name: 'Véhicules', test: (m, h) => ['Racers', 'Speed Champions', 'Speed Racer', 'Model Team', 'Hobby Sets'].includes(m.theme) || /\b(voiture|camion|avion|helicoptere|bateau|moto)\b/.test(h) },
  { id: 'u-trains', name: 'Trains', test: (m, h) => m.theme === 'Train' || /\btrain\b/.test(h) },
  { id: 'u-espace', name: 'Espace', test: (m, h) => m.theme === 'Space' || (m.theme !== 'Star Wars' && /\bespace\b/.test(h)) },
  { id: 'u-fantastique', name: 'Châteaux et fantastique', test: (m, h) => ['Château', 'The Hobbit and Lord of the Rings', 'Harry Potter'].includes(m.theme) || /\b(chateau|dragon)/.test(h) },
  { id: 'u-aventure', name: 'Pirates et aventure', test: (m) => ['Pirates', 'Aventuriers', "Pharaoh's Quest", 'Western'].includes(m.theme) || /pirate|treasure|jungle/i.test(m.title) },
  { id: 'u-maisons', name: 'Maisons et monuments', test: (m, h) => m.theme === 'Architecture' || /\bmaison\b/.test(h) },
  { id: 'u-secours', name: 'Pompiers, police et chantier', test: (_, h) => /\b(pompier|police|chantier)\b/.test(h) },
  { id: 'u-fetes', name: 'Saisons et fêtes', test: (m, h) => m.theme === 'Seasonal' || /\b(noel|halloween)\b/.test(h) },
];
const universe = (id: string) => UNIVERSES.find((u) => u.id === id);
/** Le plan appartient-il au thème ou à l'univers choisi ? */
const inTheme = (m: ModelInfo, t: string) => {
  if (!t) return true;
  const u = universe(t);
  return u ? u.test(m, hayOf(m)) : themeOf(m) === t;
};
const catName = (t: string) => universe(t)?.name ?? t;
/** Part des pièces qui s'impriment sans souci en PLA. */
const plaPct = (m: ModelInfo) => (m.pieces ? Math.floor((100 * (m.pieces - (m.hard ?? 0) - (m.soft ?? 0))) / m.pieces) : 0);
const plaNote = (m: ModelInfo) => {
  const pc = (n = 0) => `${Math.round((100 * n) / m.pieces)} %`;
  return `${plaPct(m)} % des pièces s’impriment sans souci en PLA.`
    + (m.soft ? ` ${pc(m.soft)} délicates (coupoles, cônes, roues, pièces fines ou articulées : défauts possibles).` : '')
    + (m.hard ? ` ${pc(m.hard)} impossibles proprement (pneus, souples, électriques : rigides en PLA, prévoir TPU ou l’original).` : '');
};
const plaChip = (m: ModelInfo) => {
  const v = plaPct(m);
  return `<span class="pla ${v === 100 ? 'full' : v >= 90 ? 'good' : 'low'}" title="${esc(plaNote(m))}">PLA ${v} %</span>`;
};
const weightOf = (g = 0) => (g >= 1000 ? `${(g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kg` : `${nf.format(Math.max(1, Math.round(g)))} g`);
/** Petit, varié, monté en plusieurs étapes, sans pièce souple ni électrique : idéal pour un premier essai. */
const starter = (m: ModelInfo) => complete(m) && m.pieces >= 20 && m.pieces <= 90 && m.steps >= 5 && !m.hard;
const SIZES = [
  { id: '', name: 'Toutes', test: () => true },
  { id: 's', name: 'Petits', hint: 'jusqu’à 100 pièces', test: (m: ModelInfo) => m.pieces <= 100 },
  { id: 'm', name: 'Moyens', hint: '101 à 500', test: (m: ModelInfo) => m.pieces > 100 && m.pieces <= 500 },
  { id: 'l', name: 'Grands', hint: 'plus de 500', test: (m: ModelInfo) => m.pieces > 500 },
];
const SORTS: Record<string, [string, (a: ModelInfo, b: ModelInfo) => number]> = {
  name: ['Nom, de A à Z', (a, b) => a.title.localeCompare(b.title, 'fr')],
  small: ['Moins de pièces', (a, b) => a.pieces - b.pieces],
  pieces: ['Plus de pièces', (a, b) => b.pieces - a.pieces],
  new: ['Plus récents', (a, b) => b.year - a.year || a.title.localeCompare(b.title, 'fr')],
};
let filter = { q: '', theme: '', size: '', sort: 'name', all: false, pla: 0 };
let imported: PackModel | null = null;

/** Mots-clés français et anglais déduits du titre : on cherche « voiture » ou « monstre » sur des titres anglais. */
const KEYWORDS: [RegExp, string][] = [
  [/\b(car|racer|roadster|coupe|porsche|ferrari|lamborghini|mustang|dodge|audi|bmw|mini cooper|kart|buggy|rally|speed)\b/i, 'voiture voitures auto course'],
  [/\b(truck|lorry|tow|tipper|dumper|tanker|wrecker|hauler|pickup)\b/i, 'camion camions vehicule'],
  [/\b(plane|airplane|aeroplane|jet|biplane|aircraft|glider|flyer|airport)\b/i, 'avion avions aviation'],
  [/\b(helicopter|copter|chopper)\b/i, 'helicoptere helico'],
  [/\b(boat|ship|sail|yacht|ferry|submarine|cruiser|tug|barge)\b/i, 'bateau bateaux navire'],
  [/\b(train|locomotive|wagon|railway|rail|steam|tram)\b/i, 'train trains locomotive ferroviaire'],
  [/\b(castle|knight|king|tower|fortress|dragon)\b/i, 'chateau chevalier medieval'],
  [/\b(house|home|cottage|cabin|villa|apartment|shop|store|cafe|bakery|bank|hotel)\b/i, 'maison batiment boutique'],
  [/\b(fire|firefighter|fireman)\b/i, 'pompier pompiers'],
  [/\b(police|cop|patrol|jail)\b/i, 'police gendarme'],
  [/\b(space|rocket|shuttle|moon|lunar|planet|galaxy|starship|explorer|satellite)\b/i, 'espace spatial fusee'],
  [/\b(starfighter|fighter|x-wing|tie|interceptor|destroyer|falcon|wing)\b/i, 'vaisseau vaisseaux chasseur'],
  [/\b(motorcycle|motorbike|bike|chopper|scooter)\b/i, 'moto motos'],
  [/\b(pirate|pirates|treasure|island)\b/i, 'pirate pirates tresor'],
  [/\b(dino|dinosaur|rex|raptor|apatosaurus|triceratops)\b/i, 'dinosaure dinosaures dino'],
  [/\b(robot|mech|droid|android|cyborg)\b/i, 'robot robots'],
  [/\b(excavator|digger|bulldozer|crane|loader|backhoe|construction)\b/i, 'chantier pelleteuse grue engin'],
  [/\b(tractor|farm|harvester)\b/i, 'ferme tracteur'],
  [/\b(christmas|santa|reindeer|snowman|winter)\b/i, 'noel hiver'],
  [/\b(halloween|ghost|pumpkin|bat|witch|skeleton)\b/i, 'halloween fantome monstre monstres'],
];
const hays = new Map<string, string>();
/** Tout le texte sur lequel porte la recherche d'un plan. */
const hayOf = (m: ModelInfo) => {
  let h = hays.get(m.slug);
  if (h === undefined) {
    const extra = KEYWORDS.filter(([r]) => r.test(m.title)).map(([, w]) => w);
    if (creature(m)) extra.push('creature creatures personnage personnages monstre monstres monster monsters bete');
    hays.set(m.slug, (h = norm(`${m.num} ${m.title} ${m.theme} ${themeOf(m)} ${ALIASES[m.num] ?? ''} ${extra.join(' ')}`)));
  }
  return h;
};

/** Le mot commence un mot du texte : « hunter » ne trouve pas « Manhunter ». */
const has = (hay: string, w: string) => hay.startsWith(w) || hay.includes(' ' + w) || hay.includes('-' + w) || hay.includes('(' + w);

/** Pertinence d'un plan pour une recherche : plus petit = mieux, Infinity = ne correspond pas. */
function score(m: ModelInfo, words: string[], q: string) {
  if (!words.length) return 0;
  if (m.num === q) return 0;
  const title = norm(m.title), hay = hayOf(m);
  if (!words.every((w) => has(hay, w))) return Infinity;
  if (m.num.startsWith(q)) return 1;
  if (title.startsWith(q)) return 2;
  return words.every((w) => has(title, w)) ? 3 : 4;
}

const nb = (s: string) => s.replace(/ (?=\S+$)/, ' ');
const meta = (m: ModelInfo) => `${nb(plural(m.pieces, 'pièce'))} · ${m.kit ? 'kit, sans montage' : nb(plural(m.steps, 'étape'))}<span>Nº ${esc(m.num)}${m.grams ? ` · ${nb(weightOf(m.grams))} de PLA` : ''}</span>`;
function card(m: ModelInfo, eager = false) {
  const a = document.createElement('a');
  a.className = 'card';
  a.href = `#plan-${m.slug}`;
  a.dataset.slug = m.slug;
  a.innerHTML = `<div class="plate">${m.kit || m.grams === undefined ? '' : plaChip(m)}<img src="${thumbUrl(m.slug)}" alt="" width="560" height="420" decoding="async" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'}></div><h3>${esc(m.title)}</h3><p class="meta">${meta(m)}</p>${complete(m) ? '' : `<p class="flag">${m.kit ? 'Inventaire seul' : m.missing ? 'Pièces manquantes' : 'Une seule étape'}</p>`}`;
  const img = a.querySelector('img')!;
  const ready = () => a.classList.add('loaded');
  if (img.complete && img.naturalWidth) ready();
  else {
    img.addEventListener('load', ready, { once: true });
    img.addEventListener('error', () => a.classList.add('loaded', 'noimg'), { once: true });
  }
  return a;
}

/** Au survol, le modèle tourne sur sa vignette. Une seule scène 3D, déplacée de carte en carte. */
function turntable(root: HTMLElement) {
  if (!matchMedia('(hover:hover) and (pointer:fine)').matches || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const box = Object.assign(document.createElement('div'), { className: 'spin' });
  let st: Stage | null | undefined, timer = 0, current = '';
  const stop = () => {
    clearTimeout(timer);
    current = '';
    box.classList.remove('on');
    if (st) st.spin = 0;
  };
  const start = async (a: HTMLElement) => {
    const slug = a.dataset.slug!;
    const info = (await loadModels()).find((m) => m.slug === slug);
    if (!info || info.kit || info.bytes > 900_000 || current !== slug) return;
    try {
      const [pack, colors] = await Promise.all([loadPack(slug), loadColors()]);
      if (current !== slug) return;
      if (st === undefined) {
        try { st = new Stage(box); st.controls.enabled = false; } catch { st = null; }
        if (st) cleanup.push(() => st?.dispose());
      }
      if (!st) return;
      a.querySelector('.plate')!.append(box);
      st.show(pack, colors);
      st.frameOrbit(0.7);
      st.spin = 0.9;
      st.render();
      requestAnimationFrame(() => current === slug && box.classList.add('on'));
    } catch { /* la vignette fixe reste affichée */ }
  };
  root.addEventListener('pointerover', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('a.card');
    if (!a || a.dataset.slug === current) return;
    stop();
    current = a.dataset.slug!;
    timer = window.setTimeout(() => start(a), 180);
  });
  root.addEventListener('pointerout', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('a.card');
    if (a && !a.contains(e.relatedTarget as Node)) stop();
  });
  // Les géométries communes à beaucoup de plans : chargées pendant que la page est calme.
  const idle = (window as any).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500));
  idle(() => loadPack(SAMPLE).catch(() => {}));
}
const SAMPLE = '30277-first-order-star-destroyer';

/** Couleur de brique de chaque univers sur l'accueil (teintes LDraw des briques LEGO) et encre lisible dessus. */
const BRICKS: Record<string, [string, string]> = {
  'u-creatures': ['#237841', '#fff'], 'u-films': ['#1b2a34', '#fff'], 'u-vehicules': ['#c91a09', '#fff'], 'u-trains': ['#0055bf', '#fff'], 'u-espace': ['#0a3463', '#fff'],
  'u-fantastique': ['#720e0f', '#fff'], 'u-aventure': ['#e4cd9e', '#15181b'], 'u-maisons': ['#f2cd37', '#15181b'], 'u-secours': ['#fe8a18', '#15181b'], 'u-fetes': ['#36aebf', '#15181b'],
};

/** `mode` : l'accueil (« plans »), tout le catalogue, ou un thème ou un univers ouvert depuis l'accueil. */
async function viewPlans(mode: 'home' | 'all' | string = 'home') {
  const home = mode === 'home';
  Object.assign(filter, { q: '', theme: home || mode === 'all' ? '' : mode }, home ? { size: '', pla: 0 } : {});
  const models = (await loadModels()).filter((m) => !forToddlers(m));
  const good = models.filter(complete);
  const themes = [...good.reduce((c, m) => c.set(themeOf(m), (c.get(themeOf(m)) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const unis = UNIVERSES.map((u) => [u.id, good.filter((m) => inTheme(m, u.id)).length] as [string, number]);
  /** La vignette d'un thème : son plan complet le plus détaillé, sous 1 500 pièces. */
  const cover = (t: string) => good.filter((m) => inTheme(m, t) && m.pieces <= 1500).sort((a, b) => b.steps - a.steps)[0];
  const to = (t: string) => `#theme/${encodeURIComponent(t)}`;
  const tile = (t: string, n: number) => {
    const c = cover(t);
    return `<li><a class="tile" href="${to(t)}"><span class="plate">${c ? `<img src="${thumbUrl(c.slug)}" alt="" width="560" height="420" loading="lazy" decoding="async">` : ''}</span><b>${esc(catName(t))}</b><small>${plural(n, 'plan')}</small></a></li>`;
  };
  /** Un univers : une brique de couleur, tenons compris, avec son modèle phare. */
  const used = new Set<string>();
  const brick = ([t, n]: [string, number]) => {
    // Chaque brique montre un modèle différent.
    const c = good.filter((m) => inTheme(m, t) && m.pieces <= 900 && !used.has(m.slug)).sort((a, b) => b.steps - a.steps)[0];
    if (c) used.add(c.slug);
    const [bg, ink] = BRICKS[t] ?? ['#c91a09', '#fff'];
    return `<li><a class="brick" href="${to(t)}" style="--c:${bg};--i:${ink}"><span class="txt"><b>${esc(catName(t))}</b><small>${plural(n, 'plan')}</small></span>${c ? `<img src="${thumbUrl(c.slug)}" alt="" width="560" height="420" loading="lazy" decoding="async">` : ''}</a></li>`;
  };
  const choice = (t: string, n: number, name = catName(t)) => `<li><button type="button" data-t="${esc(t)}" aria-pressed="${filter.theme === t}">${esc(name)} <span>${nf.format(n)}</span></button></li>`;
  const starters = good.filter(starter).sort((a, b) => plaPct(b) - plaPct(a) || b.steps / b.pieces - a.steps / a.pieces).slice(0, 8);
  app.innerHTML = `
  <section class="find">
    <div class="wrap">
      <h1>Trouve un modèle par son nom</h1>
      <p>${nf.format(good.length)} plans complets, montés étape par étape en 3D, avec leurs pièces et des plateaux prêts à imprimer.</p>
      <div class="combo">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
        <input id="q" type="search" role="combobox" aria-expanded="false" aria-controls="suggest" aria-autocomplete="list" autocomplete="off" spellcheck="false"
          placeholder="Faucon Millenium, tour Eiffel, 10030…" aria-label="Chercher un modèle par nom ou numéro" value="${esc(filter.q)}">
        <ul id="suggest" role="listbox" aria-label="Suggestions" hidden></ul>
      </div>
    </div>
  </section>
  <section class="starters wrap" id="blocks">
    <div class="head"><h2>Choisis un univers</h2><p>Chaque brique ouvre une sélection de plans. Un modèle peut appartenir à plusieurs univers.</p>
      <a class="link" href="#catalogue">Parcourir les ${nf.format(good.length)} plans</a></div>
    <ul class="bricks">${unis.map(brick).join('')}</ul>
  </section>
  <section class="starters wrap" id="starters">
    <div class="head"><h2>Pour commencer : de petits modèles</h2><p>Moins de 90 pièces, plusieurs étapes, rien de souple ni d’électrique.</p>
      <button class="link" id="allsmall">Voir tous les petits modèles</button></div>
    <div class="row" id="srow"></div>
  </section>
  <section class="starters wrap" id="bytheme">
    <div class="head"><h2>Explorer par thème</h2><p>Les thèmes LEGO, de City à Star Wars. Chaque vignette montre le plan le plus détaillé du thème.</p></div>
    <ul class="tiles" id="tiles">${themes.filter(([, n]) => n >= 4).map(([t, n]) => tile(t, n)).join('')}</ul>
  </section>
  <div class="catalog wrap" id="catalog">
    <aside class="rail" aria-label="Filtres">
      <details open><summary>Filtres</summary>
      <fieldset><legend>Taille</legend><div class="seg" id="size">${SIZES.map((s) => `<button type="button" data-v="${s.id}" aria-pressed="${filter.size === s.id}"${s.hint ? ` title="${s.hint}"` : ''}>${s.name}</button>`).join('')}</div></fieldset>
      <fieldset><legend>Imprimable en PLA</legend><div class="seg" id="pla">${[[0, 'Tous'], [90, '90 % et +'], [100, '100 %']].map(([v, n]) => `<button type="button" data-v="${v}" aria-pressed="${filter.pla === v}">${n}</button>`).join('')}</div></fieldset>
      <label class="field">Trier par<select id="sort">${Object.entries(SORTS).map(([k, [n]]) => `<option value="${k}"${k === filter.sort ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <div id="themes"><fieldset><legend>Univers</legend><ul class="themes">${choice('', good.length, 'Tous les plans')}${unis.map(([t, n]) => choice(t, n)).join('')}</ul></fieldset>
      <fieldset><legend>Thème</legend><ul class="themes">${themes.map(([t, n]) => choice(t, n)).join('')}</ul></fieldset></div>
      <label class="check"><input type="checkbox" id="all"${filter.all ? ' checked' : ''}>Montrer aussi les ${nf.format(models.length - good.length)} plans incomplets</label>
      <p class="hint">Masqués par défaut : une seule étape, inventaire sans modèle 3D, ou pièces absentes de la bibliothèque.</p>
      <label class="btn ghost import">Importer un fichier .io, .mpd ou .ldr<input id="import" type="file" accept=".io,.mpd,.ldr" hidden></label>
      </details>
    </aside>
    <section class="results" aria-labelledby="found">
      <h2 class="cathead" id="cathead"></h2>
      <p class="count" id="found" aria-live="polite"></p>
      <div class="grid" id="grid"></div>
      <button class="btn ghost" id="more" hidden>Afficher la suite</button>
    </section>
  </div>
  <p class="credit wrap">Modèles et pièces : auteurs LDraw.org, licence CC BY. Inventaires : Rebrickable. LEGO est une marque du groupe LEGO, qui ne parraine ni n’approuve ce site.</p>`;
  const $ = <T extends HTMLElement>(s: string) => app.querySelector<T>(s)!;
  const grid = $('#grid'), more = $<HTMLButtonElement>('#more'), found = $('#found'), q = $<HTMLInputElement>('#q'), suggest = $('#suggest');
  if (matchMedia('(max-width:900px)').matches) $('.rail details').removeAttribute('open');
  $('#srow').append(...starters.map((m) => card(m, true)));
  const cards = new Map<string, HTMLElement>();
  const node = (m: ModelInfo) => cards.get(m.slug) ?? (cards.set(m.slug, card(m)), cards.get(m.slug)!);
  const PAGE = 48;
  let limit = PAGE;
  const sizeOf = () => SIZES.find((s) => s.id === filter.size)!;
  const keep = (m: ModelInfo) => inTheme(m, filter.theme) && sizeOf().test(m) && (!filter.pla || plaPct(m) >= filter.pla);
  const search = () => {
    const raw = norm(filter.q).trim(), words = raw.split(/\s+/).filter((w) => w.length > 1 || /\d/.test(w));
    let scored = models.map((m) => ({ m, s: score(m, words, raw) })).filter((x) => x.s < Infinity && keep(x.m));
    // Aucun plan n'a tous les mots (« monster hunter ») : ceux qui en ont le plus, d'abord.
    let loose = false;
    if (!scored.some((x) => filter.all || complete(x.m)) && words.length > 1) {
      loose = true;
      scored = models.map((m) => ({ m, s: 10 + words.filter((w) => !has(hayOf(m), w)).length - (words.some((w) => has(norm(m.title), w)) ? 0.5 : 0) })).filter((x) => x.s < 10 + words.length - 0.5 + 1e-9 && keep(x.m));
    }
    const by = SORTS[filter.sort][1];
    scored.sort((a, b) => a.s - b.s || by(a.m, b.m));
    const shown = scored.filter((x) => filter.all || complete(x.m)).map((x) => x.m);
    return { shown, hidden: scored.length - shown.length, loose, words };
  };
  /** Catégories dont le nom, ou un synonyme, correspond à ce qui est tapé. */
  const CAT_WORDS: Record<string, string> = {
    'u-creatures': 'creatures personnages monstres monster monsters animaux animals robots dragons', 'u-films': 'films cinema series tele jeux video games licences super heros',
    'u-vehicules': 'vehicules voitures camions avions bateaux motos', 'u-espace': 'space spatial fusees', 'u-fantastique': 'castle chateaux chevaliers medieval magie fantasy',
    'u-aventure': 'pirates aventuriers adventurers western', 'u-maisons': 'batiments architecture monuments villes', 'u-secours': 'pompiers police chantier secours',
    'u-fetes': 'noel halloween saisons fetes', City: 'ville town city legoland', Classic: 'classique system', Espace: 'space spatial', Trains: 'train ferroviaire', Bateaux: 'boat bateau',
    Racers: 'courses voitures', 'Far West': 'western cowboys', DC: 'super heroes batman', 'Le Seigneur des Anneaux': 'hobbit lord of the rings', 'Éditions promotionnelles': 'promotional promo',
  };
  const cats = () => {
    const raw = norm(filter.q).trim();
    if (raw.length < 2) return [];
    return [...UNIVERSES.map((u) => u.id), ...themes.map(([t]) => t)].filter((t) => {
      const h = norm(`${catName(t)} ${CAT_WORDS[t] ?? ''}`);
      return h.split(/[\s,]+/).some((w) => w.startsWith(raw)) || h.includes(raw);
    }).slice(0, 3);
  };
  const countOf = (t: string) => (unis.find((x) => x[0] === t) ?? themes.find((x) => x[0] === t))?.[1] ?? 0;
  const pickCat = (t: string, jump = true) => {
    filter.theme = t;
    if (jump) filter.q = q.value = '';
    press('#themes button', 't', t);
    redraw();
    close();
    if (jump) $('.catalog').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  };
  const draw = () => {
    const { shown, hidden, loose, words } = search();
    // L'accueil laisse place aux résultats dès qu'on cherche ou filtre.
    const idle = home && !filter.q && !filter.theme && !filter.size && !filter.pla;
    $('#starters').hidden = $('#blocks').hidden = $('#bytheme').hidden = !idle;
    $('#catalog').hidden = idle;
    $('#cathead').textContent = filter.q ? `Résultats pour « ${filter.q} »` : filter.theme ? catName(filter.theme) : 'Tous les plans';
    found.innerHTML = (loose && shown.length
      ? `<span class="loose">Aucun modèle ne contient tous les mots « ${esc(filter.q)} »${/hunter/.test(norm(filter.q)) && /monst/.test(norm(filter.q)) ? ' : LEGO n’a jamais sorti de set Monster Hunter' : ''}. Voici les <b>${plural(shown.length, 'plan')}</b> qui en contiennent au moins un (${words.map(esc).join(', ')}). Pour une création de fan, télécharge son fichier .io (BrickLink Studio), .ldr ou .mpd et utilise « Importer ».</span>`
      : shown.length ? `<b>${plural(shown.length, 'plan')}</b>` : `Aucun plan complet ne correspond${filter.q ? ` à « ${esc(filter.q)} »` : ''}. Essaie un mot plus court, en français ou en anglais, ou une catégorie.`)
      + (hidden && !filter.all ? ` <span>${hidden > 1 ? `${nf.format(hidden)} plans incomplets masqués` : 'Un plan incomplet masqué'} · <button class="link" id="showall">Afficher</button></span>` : '');
    grid.replaceChildren(...shown.slice(0, limit).map(node));
    more.hidden = shown.length <= limit;
  };
  const redraw = () => { limit = PAGE; draw(); };
  draw();
  turntable(app);

  // ---- suggestions sous le champ de recherche
  let active = -1, hits: ({ cat: string } | ModelInfo)[] = [];
  const close = () => { suggest.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); active = -1; };
  const fill = () => {
    const c = cats();
    hits = filter.q.trim() ? [...c.map((cat) => ({ cat })), ...search().shown.slice(0, 7 - Math.min(c.length, 2))] : [];
    if (!hits.length) return close();
    suggest.innerHTML = hits.map((h, i) => 'cat' in h
      ? `<li role="option" id="sg${i}" aria-selected="false" data-cat="${esc(h.cat)}" class="cat"><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v5H4zM13 14h7v5h-7z"/></svg></i><span><b>Catégorie : ${esc(catName(h.cat))}</b><small>${plural(countOf(h.cat), 'plan')} · voir toute la catégorie</small></span></li>`
      : `<li role="option" id="sg${i}" aria-selected="false" data-slug="${h.slug}"><img src="${thumbUrl(h.slug)}" alt="" width="64" height="48" decoding="async"><span><b>${esc(h.title)}</b><small>${esc(h.num)} · ${plural(h.pieces, 'pièce')} · ${esc(themeOf(h))}</small></span></li>`).join('');
    suggest.hidden = false;
    q.setAttribute('aria-expanded', 'true');
  };
  const mark = (i: number) => {
    active = i;
    suggest.querySelectorAll('li').forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    if (i >= 0) q.setAttribute('aria-activedescendant', `sg${i}`);
  };
  q.addEventListener('input', () => { filter.q = q.value; redraw(); fill(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && hits.length) { e.preventDefault(); if (suggest.hidden) fill(); mark((active + 1) % hits.length); }
    else if (e.key === 'ArrowUp' && hits.length) { e.preventDefault(); mark((active - 1 + hits.length) % hits.length); }
    else if (e.key === 'Enter' && hits.length) {
      e.preventDefault();
      const h = hits[Math.max(0, active)];
      if ('cat' in h) pickCat(h.cat);
      else location.hash = `plan-${h.slug}`;
    }
    else if (e.key === 'Escape') close();
  });
  q.addEventListener('focus', fill);
  q.addEventListener('blur', () => setTimeout(close, 120));
  suggest.addEventListener('pointerdown', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('li');
    if (!li) return;
    e.preventDefault();
    if (li.dataset.cat) pickCat(li.dataset.cat);
    else location.hash = `plan-${li.dataset.slug}`;
  });

  // ---- filtres
  const press = (sel: string, attr: string, v: string) => app.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === v)));
  $('#size').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    filter.size = b.dataset.v!;
    press('#size button', 'v', filter.size);
    redraw();
  });
  $('#themes').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (b) pickCat(b.dataset.t!, false);
  });
  $('#pla').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    filter.pla = +b.dataset.v!;
    press('#pla button', 'v', b.dataset.v!);
    redraw();
  });
  $<HTMLSelectElement>('#sort').addEventListener('change', (e) => { filter.sort = (e.target as HTMLSelectElement).value; redraw(); });
  const all = $<HTMLInputElement>('#all');
  all.addEventListener('change', () => { filter.all = all.checked; redraw(); });
  found.addEventListener('click', (e) => { if ((e.target as HTMLElement).id === 'showall') { all.checked = filter.all = true; redraw(); } });
  $('#allsmall').addEventListener('click', () => {
    filter.size = 's';
    filter.sort = 'small';
    $<HTMLSelectElement>('#sort').value = 'small';
    press('#size button', 'v', 's');
    redraw();
    $('.catalog').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  });
  more.addEventListener('click', () => { limit += PAGE * 2; draw(); });

  const input = $<HTMLInputElement>('#import');
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    const label = input.parentElement!.firstChild!;
    const before = label.textContent;
    try {
      imported = await importModel(f.name, /\.io$/i.test(f.name) ? ioToLdraw(new Uint8Array(await f.arrayBuffer())) : await f.text(), (n) => (label.textContent = `Lecture des pièces… ${n} fichiers`));
      location.hash = 'plan-importe';
    } catch (e) {
      label.textContent = before;
      input.value = '';
      toast(e instanceof TypeError ? 'La bibliothèque de pièces en ligne est inaccessible. Vérifie la connexion, puis réessaie.' : (e as Error).message);
    }
  });
}
// Recherche en français sur des titres anglais.
const ALIASES: Record<string, string> = {
  '10030': 'destroyer stellaire', '6211': 'destroyer stellaire', '75055': 'destroyer stellaire', '75252': 'destroyer stellaire', '75394': 'destroyer stellaire', '75190': 'destroyer stellaire',
  '8099': 'destroyer stellaire', '30056': 'destroyer stellaire', '30277': 'destroyer stellaire', '75033': 'destroyer stellaire', '4492': 'destroyer stellaire', '10221': 'executeur super destroyer stellaire',
  '30053': 'venator croiseur republique', '8039': 'croiseur republique', '75367': 'croiseur republique', '75441': 'croiseur republique',
  '10179': 'faucon millenium', '75192': 'faucon millenium', '4488': 'faucon millenium', '10143': 'etoile de la mort noire', '10212': 'navette imperiale', '10019': 'corvette corellienne tantive',
  '7181': 'chasseur tie', '7150': 'chasseur tie', '21019': 'tour eiffel', '10283': 'navette spatiale', '10214': 'pont de londres', '6080': 'chateau', '21318': 'cabane arbre', '31203': 'carte du monde', '21323': 'piano',
};

// ================================================================ UN PLAN

const tagOf = (name: string, flex?: boolean) => {
  const f = flex ? 'non' : plaFit(name);
  return f === 'ok' ? '' : f === 'non' ? '<em class="tag non">Pas en PLA</em>' : '<em class="tag delicate">Délicate en PLA</em>';
};

interface Line { part: number; color: number; qty: number }
const linesOf = (pack: PackModel, from = 0, to = Infinity): Line[] => {
  const m = new Map<string, Line>();
  for (let i = 0; i < pack.items.length; i += 3) {
    if (pack.items[i + 2] < from || pack.items[i + 2] >= to) continue;
    const k = `${pack.items[i]}|${pack.items[i + 1]}`;
    const l = m.get(k);
    if (l) l.qty++;
    else m.set(k, { part: pack.items[i], color: pack.items[i + 1], qty: 1 });
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty);
};
/** Suites d'étapes appartenant au même sous-ensemble. */
const sections = (pack: PackModel) => {
  const out: { name: string; from: number; to: number }[] = [];
  pack.steps.forEach((s, i) => {
    const l = out.at(-1);
    if (l?.name === s) l.to = i + 1;
    else out.push({ name: s, from: i, to: i + 1 });
  });
  return out;
};
const pretty = (s: string) => s.replace(/^.*?\d{3,6}(-\d+)?\s*-\s*/, '').replace(/^sub-?model[-_ ]?/i, 'Sous-ensemble ').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

async function viewPlan(id: string) {
  const colors = await loadColors();
  const info = (await loadModels()).find((m) => m.slug === id);
  if (id === 'importe' ? !imported : !info) {
    app.innerHTML = '<p class="wait">Ce plan n’est pas disponible. <a href="#plans">Voir tous les plans</a></p>';
    return;
  }
  app.innerHTML = `<p class="wait">Chargement de ${esc(info?.title ?? 'ton plan')}…</p>`;
  const pack = id === 'importe' ? imported! : await loadPack(id);
  if (location.hash !== `#plan-${id}`) return;
  const title = info?.title ?? pack.title;
  const secs = sections(pack);
  const S = pack.steps.length;
  app.innerHTML = `
  <div class="work">
    <section class="stage" id="stage">
      <div class="title"><h1>${esc(title)}</h1><p>${[info?.num, plural(pack.items.length / 3, 'pièce'), plural(pack.parts.length, 'référence'), info && !info.kit ? plural(info.steps, 'étape') : '', info?.grams ? `environ ${weightOf(info.grams)} de PLA` : ''].filter(Boolean).join(' · ')}</p>${info?.grams !== undefined && !info.kit ? `<p class="plaline">${plaChip(info)} ${esc(plaNote(info))}</p>` : ''}</div>
      <div class="seg look" id="look" role="group" aria-label="Rendu"><button type="button" data-v="lego" aria-pressed="true">Couleurs LEGO</button><button type="button" data-v="print" aria-pressed="false">Rendu imprimé</button></div>
      <div class="callout" id="callout" hidden></div>
      <output class="stepno" id="stepno"></output>
      <div class="deck">
        <button id="play" class="round" aria-label="Lancer le montage"></button>
        <button id="prev" class="round small" aria-label="Étape précédente"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button id="next" class="round small" aria-label="Étape suivante"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
        <input id="seek" type="range" min="0" max="${S}" step="1" value="${S}" aria-label="Étape du montage">
        <select id="speed" aria-label="Vitesse"><option value="0" selected>Auto</option><option value="0.7">Lent</option><option value="2">Normal</option><option value="8">Rapide</option></select>
        <label class="exp"${info?.kit ? ' hidden' : ''}>Éclaté<input id="explode" type="range" min="0" max="1.2" step="0.02" value="0"></label>
        <button id="frame" class="round small" aria-label="Recentrer la vue"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </div>
    </section>
    <aside>
      <h2 class="side">Impression</h2>
      <div class="picked" id="picked" hidden></div>
      <div id="watch"></div>
      <div id="print"></div>
      <p class="credit">${info?.kit ? 'Inventaire : Rebrickable. ' : ''}${pack.author ? `Modèle LDraw : ${esc(pack.author.replace(/\s*\[.*/, ''))}. ` : ''}Pièces : LDraw.org, licence CC BY.</p>
    </aside>
  </div>`;
  const $ = <T extends HTMLElement>(s: string) => app.querySelector<T>(s)!;
  const st = makeStage($('#stage'));
  const seek = $<HTMLInputElement>('#seek'), play = $('#play'), callout = $('#callout'), stepno = $('#stepno');
  const icon = () => {
    play.innerHTML = st?.playing ? '<svg viewBox="0 0 24 24"><path class="f" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path class="f" d="M8 4.5v15l12-7.5z"/></svg>';
    play.setAttribute('aria-label', st?.playing ? 'Mettre en pause' : 'Lancer le montage');
  };
  let shown = -1;
  const sync = () => {
    if (!st) return;
    seek.value = String(Math.round(st.time));
    icon();
    const step = Math.min(S - 1, Math.ceil(st.time) - 1);
    const done = st.time >= S || step < 0;
    stepno.textContent = done ? '' : String(step + 1);
    if (step === shown && !done) return;
    shown = done ? -1 : step;
    callout.hidden = done;
    if (done) return;
    const ls = linesOf(pack, step, step + 1);
    // En lecture rapide, dessiner chaque vignette coûterait plus cher que l'animation.
    const light = st.playing && st.speed > 4;
    callout.innerHTML = ls.slice(0, 8).map((l) => {
      const p = pack.parts[l.part], c = colorOf(colors, l.color);
      return `<figure title="${esc(p.name)}, ${esc(c.name)}">${light ? `<i style="background:${esc(c.hex)}"></i>` : `<img alt="" src="${partThumb(id + p.ref, pack.geoms[l.part], l.color, colors)}">`}<figcaption><b>${l.qty}×</b> ${esc(p.canon)}</figcaption></figure>`;
    }).join('') + (ls.length > 8 ? `<p>et ${ls.length - 8} autres</p>` : '');
  };
  if (st) {
    st.show(pack, colors, !!info?.kit);
    st.onTime = sync;
    sync();
    // Montage automatique : environ 20 s, quelle que soit la taille du modèle.
    const rate = () => { const v = +$<HTMLSelectElement>('#speed').value; st.speed = v || Math.max(1.5, S / 20); };
    rate();
    if (!info?.kit && S > 1 && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
      st.seek(0);
      st.playing = true;
      sync();
    }
    $('#speed').addEventListener('change', rate);
    play.addEventListener('click', () => {
      if (!st.playing && st.time >= S) st.seek(0);
      st.playing = !st.playing;
      sync();
    });
    const go = (t: number) => { st.playing = false; st.seek(t); sync(); };
    $('#prev').addEventListener('click', () => go(Math.ceil(st.time) - 1));
    $('#next').addEventListener('click', () => {
      // Pose l'étape suivante avec son animation, puis s'arrête.
      const target = Math.min(S, Math.floor(st.time) + 1), sp = st.speed;
      if (st.playing || matchMedia('(prefers-reduced-motion:reduce)').matches) return go(target);
      st.speed = 1.4;
      st.playing = true;
      st.onTime = () => {
        if (st.time >= target - 0.001) { st.seek(target); st.playing = false; st.speed = sp; st.onTime = sync; }
        sync();
      };
    });
    seek.addEventListener('input', () => { st.onTime = sync; go(+seek.value); });
    $('#explode').addEventListener('input', (e) => st.setExplode(+(e.target as HTMLInputElement).value));
    $('#frame').addEventListener('click', () => st.frame());
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,select,textarea,button')) return;
      if (e.key === ' ') { e.preventDefault(); play.click(); }
      if (e.key === 'ArrowRight') $('#next').click();
      if (e.key === 'ArrowLeft') $('#prev').click();
    };
    addEventListener('keydown', keys);
    cleanup.push(() => removeEventListener('keydown', keys));
  }
  // ---------------------------------------- rendu : couleurs LEGO ou pièce imprimée
  let printed = false;
  const look = () => {
    st?.setPrinted(printed, prefs.mode === 'mono' ? prefs.mono : undefined);
    app.querySelectorAll('#look button').forEach((x) => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.v === (printed ? 'print' : 'lego'))));
  };
  $('#look').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    printed = b.dataset.v === 'print';
    look();
  });

  // ---------------------------------------- pièces à surveiller à l'impression
  const all = linesOf(pack);
  const fit = (l: Line) => (pack.parts[l.part].flex ? 'non' : plaFit(pack.parts[l.part].name));
  const group = (f: string) => [...all.filter((l) => fit(l) === f).reduce((c, l) => c.set(l.part, (c.get(l.part) ?? 0) + l.qty), new Map<number, number>())].sort((x, y) => y[1] - x[1]);
  const listOf = (g: [number, number][]) => `<ul class="watch">${g.slice(0, 6).map(([k, q]) => `<li><span>${q}×</span> ${esc(pack.parts[k].name)}</li>`).join('')}${g.length > 6 ? `<li class="more">et ${g.length - 6} autres références</li>` : ''}</ul>`;
  const non = group('non'), delicate = group('delicate');
  const sum = (g: [number, number][]) => g.reduce((t, [, q]) => t + q, 0);
  $('#watch').innerHTML = [
    info?.kit ? `<p class="note first">Ce set n’a pas de plan 3D libre : seules ses pièces sont disponibles. ${info.absent ? `Absentes de la bibliothèque : ${info.absent.map((a) => `${esc(a.ref)} (${a.qty}×)`).join(', ')}. ` : ''}Pour le montage, utilise la notice officielle.</p>` : '',
    info?.missing ? `<p class="note first">${plural(info.missing, 'pièce')} du fichier d’origine n’exist${info.missing > 1 ? 'ent' : 'e'} pas dans la bibliothèque : ${info.missing > 1 ? 'elles ne seront pas imprimées' : 'elle ne sera pas imprimée'}.</p>` : '',
    pack.absent ? `<p class="note first">Absentes de la bibliothèque, donc pas imprimées : ${pack.absent.map((a) => `${esc(a.ref)} (${a.qty}×)`).join(', ')}.</p>` : '',
    non.length ? `<details class="warn" open><summary><em class="tag non">Pas en PLA</em> ${plural(sum(non), 'pièce')}</summary><p class="hint">Souples, électriques ou trop fines : rigides en PLA. Imprime-les en TPU ou garde les originales. Les tuyaux et câbles sont exclus des plateaux.</p>${listOf(non)}</details>` : '',
    delicate.length ? `<details class="warn"><summary><em class="tag delicate">Délicates</em> ${plural(sum(delicate), 'pièce')}</summary><p class="hint">Rondes, fines ou articulées : imprime une pièce de test et ajuste le jeu d’emboîtement.</p>${listOf(delicate)}</details>` : '',
    !non.length && !delicate.length && !info?.kit ? '<p class="note first ok">Toutes les pièces s’impriment sans souci en PLA.</p>' : '',
  ].join('');
  const csv = () => '\uFEFFReference;Nom;Couleur;Code couleur LDraw;Quantite;Largeur mm;Profondeur mm;Hauteur mm\r\n' + all.map((l) => {
    const p = pack.parts[l.part];
    return [p.canon, `"${p.name.replace(/"/g, '""')}"`, colorOf(colors, l.color).name, l.color, l.qty, mm(p.size[0]), mm(p.size[2]), mm(p.size[1])].join(';');
  }).join('\r\n');
  if (st) st.onPick = (i) => {
    const box = $('#picked');
    box.hidden = i === null;
    if (i === null) return;
    const p = pack.parts[pack.items[i * 3]], c = colorOf(colors, pack.items[i * 3 + 1]);
    box.innerHTML = `<img alt="" src="${partThumb(id + p.ref, pack.geoms[pack.items[i * 3]], pack.items[i * 3 + 1], colors)}"><div><b>${esc(p.canon)}</b> ${esc(p.name)}<small>${esc(c.name)}, ${dims(p.size)}<br>Posée à l’étape ${pack.items[i * 3 + 2] + 1}, ${esc(pretty(pack.steps[pack.items[i * 3 + 2]]))}</small></div>`;
  };

  printPanel($('#print'), pack, colors, title, secs, all, csv, (swatch) => {
    if (swatch) printed = true;
    look();
  });
}

// ================================================================ IMPRESSION

const FILAMENTS = [
  ['Gris clair', '#a0a5a9'], ['Blanc', '#f2f2f0'], ['Gris foncé', '#54595e'], ['Noir', '#1f2022'],
  ['Rouge', '#c8102e'], ['Bleu', '#0055bf'], ['Jaune', '#f5cd2f'], ['Vert', '#237841'],
];
const monoName = () => FILAMENTS.find((f) => f[1] === prefs.mono)?.[0] ?? 'Couleur choisie';

function bedFields() {
  return `
  <label class="field">Imprimante<select id="bed">${BEDS.map((b) => `<option value="${b.id}"${b.id === prefs.bed ? ' selected' : ''}>${b.name} (${usable(b).join(' × ')} mm)</option>`).join('')}</select></label>
  <label class="field">Jeu d’emboîtement <output id="fitv">${prefs.fit.toFixed(2).replace('.', ',')} mm</output><input id="fit" type="range" min="0" max="0.25" step="0.01" value="${prefs.fit}"></label>`;
}
function wireBed(root: HTMLElement, change: () => void) {
  root.querySelector<HTMLSelectElement>('#bed')!.addEventListener('change', (e) => { prefs.bed = (e.target as HTMLSelectElement).value; savePrefs(); change(); });
  root.querySelector<HTMLInputElement>('#fit')!.addEventListener('input', (e) => {
    prefs.fit = +(e.target as HTMLInputElement).value;
    root.querySelector('#fitv')!.textContent = `${prefs.fit.toFixed(2).replace('.', ',')} mm`;
    savePrefs();
    change();
  });
}
const bedNow = () => BEDS.find((b) => b.id === prefs.bed) ?? BEDS[3];

/** Réglages conseillés et préréglage à importer dans le slicer. */
function settingsCard() {
  return `<section class="settings" aria-labelledby="sett"><h3 id="sett">Réglages d’impression conseillés</h3>
    <dl>${SETTINGS.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <button class="btn ghost" id="preset" type="button">Télécharger le préréglage Bambu Studio</button>
    <p class="hint">Dans Bambu Studio : Fichier, Importer, Importer des configurations. Matière PLA, buse de 0,4 mm. Ce sont des valeurs de départ : la <a href="#calibrage">planche de calibrage</a> fait foi.</p></section>`;
}
function wirePreset(root: HTMLElement) {
  root.querySelector('#preset')!.addEventListener('click', () => save(`BrickForge-${bedNow().id.toUpperCase()}.json`, slicerPreset(bedNow())));
}

const SUPPORTED = ' · avec supports';
interface Job { ref: string; name: string; hex: string; colorName: string; qty: number; part: PrintPart }

/** `onLook` : la couleur ou le mode a changé ; `swatch` vaut vrai quand une bobine vient d'être choisie. */
function printPanel(root: HTMLElement, pack: PackModel, colors: Colors, title: string, secs: { name: string; from: number; to: number }[], all: Line[], csv: () => string, onLook?: (swatch: boolean) => void) {
  root.innerHTML = `
  <form class="form" onsubmit="return false">
    <label class="field">Quoi imprimer<select id="scope"><option value="">Le modèle entier</option>${secs.length > 1 ? secs.map((s, i) => `<option value="${i}">${esc(pretty(s.name))} (étapes ${s.from + 1} à ${s.to})</option>`).join('') : ''}</select></label>
    ${bedFields()}
    <fieldset><legend>Couleurs</legend>
      <div class="seg" id="mode"><button type="button" data-v="mono" aria-pressed="${prefs.mode === 'mono'}">Tout en une couleur</button><button type="button" data-v="color" aria-pressed="${prefs.mode === 'color'}">Une couleur par plateau</button></div>
      <div class="swatches" id="swatches" role="radiogroup" aria-label="Couleur de la bobine"${prefs.mode === 'mono' ? '' : ' hidden'}>${FILAMENTS.map(([n, h]) => `<button type="button" role="radio" aria-checked="${h === prefs.mono}" data-h="${h}" title="${n}" style="--c:${h}"><span class="sr">${n}</span></button>`).join('')}</div>
      <p class="hint" id="modehint"></p>
    </fieldset>
    <label class="field">Format des plateaux<select id="format"><option value="3mf"${prefs.format === '3mf' ? ' selected' : ''}>3MF, pour Bambu Studio et OrcaSlicer</option><option value="obj"${prefs.format === 'obj' ? ' selected' : ''}>OBJ</option></select></label>
    <button class="btn" id="prep">Préparer les plateaux</button>
  </form>
  <div id="out" aria-live="polite"></div>
  ${settingsCard()}`;
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const out = $('#out');
  const stale = () => { if (out.innerHTML) out.innerHTML = '<p class="note">Réglages modifiés : relance la préparation des plateaux.</p>'; };
  const hint = () => {
    $('#modehint').textContent = prefs.mode === 'mono'
      ? `Une seule bobine (${monoName().toLowerCase()}) pour tout le modèle : les plateaux sont remplis au maximum, sans changement de filament.`
      : 'Chaque plateau ne porte qu’une couleur : tu changes de bobine entre deux plateaux, sans AMS.';
    $('#swatches').hidden = prefs.mode !== 'mono';
  };
  hint();
  wireBed(root, stale);
  wirePreset(root);
  $('#mode').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    prefs.mode = b.dataset.v as 'mono' | 'color';
    savePrefs();
    root.querySelectorAll('#mode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    hint();
    stale();
    onLook?.(false);
  });
  $('#swatches').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    prefs.mono = b.dataset.h!;
    savePrefs();
    root.querySelectorAll('#swatches button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    hint();
    stale();
    onLook?.(true);
  });
  $('#format').addEventListener('change', (e) => { prefs.format = (e.target as HTMLSelectElement).value; savePrefs(); stale(); });
  $('#scope').addEventListener('change', stale);

  $('#prep').addEventListener('click', async () => {
    const btn = $<HTMLButtonElement>('#prep');
    btn.disabled = true;
    try {
      const sc = $<HTMLSelectElement>('#scope').value;
      const sec = sc === '' ? null : secs[+sc];
      const every = sec ? linesOf(pack, sec.from, sec.to) : all;
      const lines = every.filter((l) => !pack.parts[l.part].flex);
      const soft = every.reduce((s, l) => s + (pack.parts[l.part].flex ? l.qty : 0), 0);
      if (!lines.length) {
        out.innerHTML = '<p class="note">Ce sous-ensemble ne contient que des tuyaux ou câbles souples : rien à imprimer en PLA.</p>';
        return;
      }
      const ready = new Map<number, PrintPart>();
      const kinds = [...new Set(lines.map((l) => l.part))];
      out.innerHTML = '<progress max="1" value="0"></progress><p class="note">Fermeture et contrôle des pièces…</p>';
      await printReady();
      let t = performance.now();
      for (let i = 0; i < kinds.length; i++) {
        ready.set(kinds[i], preparePart(pack.parts[kinds[i]].name, pack.geoms[kinds[i]], prefs.fit));
        if (performance.now() - t > 40) {
          out.querySelector('progress')!.value = i / kinds.length;
          await pause();
          t = performance.now();
        }
      }
      if (!root.isConnected) return;
      const jobs: Job[] = lines.map((l) => {
        const p = pack.parts[l.part], c = colorOf(colors, l.color);
        return { ref: p.canon, name: p.name, hex: c.hex, colorName: c.name, qty: l.qty, part: ready.get(l.part)! };
      });
      btn.textContent = 'Recalculer les plateaux';
      btn.classList.add('ghost');
      showPlates(out, jobs, sec ? `${title} - ${pretty(sec.name)}` : title, csv, pack.author ? `${title} : modèle LDraw de ${pack.author}.` : `${title} : inventaire Rebrickable.`, soft);
    } catch (e) {
      out.innerHTML = `<p class="note">La préparation a échoué : ${esc((e as Error).message)}</p>`;
    } finally {
      btn.disabled = false;
    }
  });
}

const mono = () => prefs.mode === 'mono';
const fillOf = (j: Job) => (mono() ? prefs.mono : j.hex);
function drawPlate(plate: Plate, jobs: Job[], bed: Bed) {
  // Zones hors d'atteinte ou interdites, hachurées comme dans Bambu Studio.
  const [x0, , x1] = bed.area ?? [0, 0, bed.w, bed.d];
  const off = [...(x0 > 0 ? [[0, 0, x0, bed.d]] : []), ...(x1 < bed.w ? [[x1, 0, bed.w, bed.d]] : []), ...(bed.exclude ?? [])]
    .map(([a, b, c, d]) => `<rect class="off" x="${a}" y="${bed.d - Math.min(d, bed.d)}" width="${c - a}" height="${Math.min(d, bed.d) - b}"/>`).join('');
  return `<svg viewBox="0 0 ${bed.w} ${bed.d}" role="img" aria-label="Disposition du plateau"><rect class="bed" width="${bed.w}" height="${bed.d}" rx="6"/>${off}${plate.items.map((p) => {
    const j = jobs[+p.key];
    return `<rect x="${(p.x - p.w / 2).toFixed(1)}" y="${(bed.d - p.y - p.d / 2).toFixed(1)}" width="${p.w.toFixed(1)}" height="${p.d.toFixed(1)}" rx=".8" fill="${esc(fillOf(j))}"><title>${esc(j.ref)} ${esc(j.name)}</title></rect>`;
  }).join('')}</svg>`;
}
function placed(plate: Plate, jobs: Job[]): PlacedMesh[] {
  const m = new Map<string, PlacedMesh>();
  for (const p of plate.items) {
    const j = jobs[+p.key];
    let x = m.get(p.key);
    const color = mono() ? monoName() : j.colorName;
    if (!x) m.set(p.key, (x = { id: `${j.ref}_${slug(j.colorName)}`, name: `${j.ref} ${j.name} (${color})`, color: fillOf(j), mesh: j.part.mesh, at: [] }));
    x.at.push({ x: p.x, y: p.y, rot: p.rot });
  }
  return [...m.values()];
}
const plateBytes = (plate: Plate, jobs: Job[], name: string) => (prefs.format === 'obj' ? strToU8(toOBJ(placed(plate, jobs))) : to3MF(placed(plate, jobs), name));
const weight = (g: number) => (g >= 1000 ? (g / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' kg' : Math.ceil(g) + ' g');

function showPlates(out: HTMLElement, jobs: Job[], title: string, csv: () => string, credit: string, soft: number) {
  const bed = bedNow();
  // Les pièces qui ont besoin de supports vont sur leurs propres plateaux : on n'active les supports que là.
  const items: PlateItem[] = jobs.map((j, i) => ({ key: String(i), group: (mono() ? monoName() : j.colorName) + (j.part.supports ? SUPPORTED : ''), w: j.part.size[0], d: j.part.size[1], h: j.part.size[2], qty: j.qty }));
  const { plates, rejected } = packPlates(items, bed, prefs.gap);
  const grams = jobs.reduce((s, j) => s + j.part.grams * j.qty, 0);
  const plateGrams = (p: Plate) => p.items.reduce((s, it) => s + jobs[+it.key].part.grams, 0);
  const n = jobs.reduce((s, j) => s + j.qty, 0);
  const uniq = [...new Map(jobs.map((j) => [j.ref, j])).values()];
  const flagged = uniq.filter((j) => j.part.quality === 'a-verifier');
  const propped = uniq.filter((j) => j.part.supports);
  const advice = new Map<string, string[]>();
  for (const j of uniq) if (j.part.advice) advice.set(j.part.advice, [...(advice.get(j.part.advice) ?? []), j.ref]);
  const fitted = jobs.filter((j) => j.part.fitted).reduce((s, j) => s + j.qty, 0);
  const spools = new Set(plates.map((p) => p.group)).size;
  const label = (i: number) => (mono() ? `plateau-${String(i + 1).padStart(2, '0')}${plates[i].group.endsWith(SUPPORTED) ? '-avec-supports' : ''}` : `${String(i + 1).padStart(2, '0')}-${slug(plates[i].group)}`);
  const ext = prefs.format;
  const swatch = (p: Plate) => `<i style="background:${esc(fillOf(jobs[+p.items[0].key]))}"></i>`;
  out.innerHTML = `
  <div class="sum">
    <p><b>${plates.length > 1 ? `${nf.format(plates.length)} plateaux` : '1 plateau'}</b> de ${usable(bed).join(' × ')} mm pour ${plural(n, 'pièce')}, calculés pour l’imprimante ${esc(bed.name)}</p>
    <p>Environ ${weight(grams)} de PLA, soit ${filamentMeters(grams).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} m de filament${grams > 50 ? ` (${(grams / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} bobine de 1 kg)` : ''}${mono() ? `, une seule bobine ${esc(monoName().toLowerCase())}` : `, ${plural(spools, 'couleur')}, sans purge`}.</p>
  </div>
  <p class="note">Chaque pièce est posée à au moins 8 mm des bords et des zones interdites du plateau (${esc(bed.name)}${bed.exclude ? ', dont le coin du coupe-filament' : ''}). Si tu imprimes sur une autre imprimante, choisis-la plus haut et recalcule, sinon des pièces sortiront du plateau.</p>
  ${propped.length ? `<p class="note">${plural(propped.reduce((t, j) => t + j.qty, 0), 'pièce')} n’${propped.length > 1 ? 'ont' : 'a'} aucune face où se poser sans partie flottante (${propped.map((j) => esc(j.ref)).join(', ')}). Elles sont sur des plateaux à part, marqués « avec supports » : active les supports arborescents pour ces plateaux seulement.</p>` : ''}
  ${soft ? `<p class="note">${plural(soft, 'élément')} souple${soft > 1 ? 's' : ''} (tuyau, câble, chaîne) hors des plateaux : ${soft > 1 ? 'ils se plient' : 'il se plie'} au montage. Prends l’original, un tuyau du commerce ou du TPU.</p>` : ''}
  <button class="btn" id="zip">Tout télécharger (ZIP)</button>
  <p class="hint">Le ZIP contient les plateaux en ${ext.toUpperCase()}, chaque pièce en OBJ, la nomenclature, le préréglage Bambu Studio et une notice.</p>
  <details><summary>Contrôle des pièces</summary><ul>
    <li>Ton jeu d’emboîtement est appliqué à ${plural(fitted, 'pièce')} sur ${nf.format(n)} : tenons, tubes, trous, goupilles et axes.</li>
    ${n > fitted ? `<li>${plural(n - fitted, 'pièce')} sans surface d’emboîtement reconnue, laissée${n - fitted > 1 ? 's' : ''} aux cotes d’origine.</li>` : ''}
    <li>Chaque pièce est un seul volume fermé, posée sur la face qui évite les régions flottantes.</li>
    ${flagged.length ? `<li>À vérifier dans le slicer : ${flagged.map((j) => esc(j.ref)).join(', ')}.</li>` : ''}
    ${rejected.length ? `<li>Trop grandes pour ce plateau, exclues : ${rejected.map((r) => esc(jobs[+r.key].ref)).join(', ')}.</li>` : ''}
    ${[...advice].map(([a, r]) => `<li>${esc(a)} <small>${r.map(esc).join(', ')}</small></li>`).join('')}
  </ul></details>
  <ol class="plates">${plates.slice(0, 200).map((p, i) => `<li><button data-i="${i}" title="Télécharger ce plateau">${drawPlate(p, jobs, bed)}<b>Plateau ${i + 1}</b><span>${p.group.endsWith(SUPPORTED) ? '<em class="tag delicate">Supports</em> ' : ''}${mono() ? '' : `${swatch(p)}${esc(p.group.replace(SUPPORTED, ''))}, `}${plural(p.items.length, 'pièce')}, ${weight(plateGrams(p))}</span></button></li>`).join('')}</ol>
  ${plates.length > 200 ? `<p class="note">Les ${plates.length - 200} derniers plateaux sont dans le ZIP.</p>` : ''}`;
  out.querySelector('.plates')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) save(`${slug(title)}-${label(+b.dataset.i!)}.${ext}`, plateBytes(plates[+b.dataset.i!], jobs, `${title} - plateau ${+b.dataset.i! + 1}`));
  });
  const zb = out.querySelector<HTMLButtonElement>('#zip')!;
  zb.addEventListener('click', async () => {
    zb.disabled = true;
    const files: AsyncZippable = {
      'nomenclature.csv': strToU8(csv()),
      [`reglages/BrickForge-${bed.id.toUpperCase()}.json`]: strToU8(slicerPreset(bed)),
      'LISEZ-MOI.txt': strToU8([
        `${title}`, '', `Imprimante : ${bed.name}. Jeu d'emboîtement : ${prefs.fit} mm.`,
        mono() ? `Couleurs : tout en une couleur (${monoName()}), ${plates.length} plateaux.` : `Couleurs : une couleur par plateau, ${spools} bobines. Le nom de chaque fichier donne sa couleur.`, '',
        `plateaux/ : ouvrir chaque fichier dans Bambu Studio ou OrcaSlicer (un projet par plateau).`, 'pieces-obj/ : chaque pièce seule, en mm, Z vers le haut.',
        'reglages/ : préréglage à importer dans Bambu Studio (Fichier > Importer > Importer des configurations), puis à choisir comme réglage de processus.', '',
        `Plateaux calculés pour l'imprimante ${bed.name} (${usable(bed).join(' x ')} mm utiles), à 8 mm des bords et des zones interdites du plateau (coupe-filament, etc.). Sur une autre imprimante, recalcule-les sur le site.`,
        propped.length ? `Plateaux « avec supports » : ${propped.map((j) => j.ref).join(', ')} n'ont aucune pose sans partie flottante. Active les supports arborescents pour ces plateaux seulement.` : "Aucune pièce n'a besoin de supports.", '',
        'Réglages de départ (PLA, buse 0,4 mm) :', ...SETTINGS.map(([k, v]) => `  ${k} : ${v}`),
        '  Le jeu est déjà dans la géométrie : ne pas ajouter de compensation X-Y.', '',
        'Imprimer d\'abord la planche de calibrage du site.', '',
        `Crédits : ${credit} Pièces de la bibliothèque LDraw.org, licence CC BY.`,
        'LEGO est une marque du groupe LEGO, qui ne parraine ni n\'approuve ce projet. Usage personnel.',
      ].join('\r\n')),
    };
    try {
      for (const j of uniq) files[`pieces-obj/${j.ref.replace(/[^\w.-]+/g, '_')}.obj`] = strToU8(toOBJ([{ id: j.ref, name: j.name, color: fillOf(j), mesh: j.part.mesh, at: [] }]));
      for (let i = 0; i < plates.length; i++) {
        zb.textContent = `Plateau ${i + 1} sur ${plates.length}…`;
        await pause();
        files[`plateaux/${label(i)}.${ext}`] = [plateBytes(plates[i], jobs, `${title} - plateau ${i + 1}`), { level: ext === '3mf' ? 0 : 6 }];
      }
      zb.textContent = 'Compression…';
      const data = await new Promise<Uint8Array>((ok, ko) => zip(files, { level: 6 }, (e, d) => (e ? ko(e) : ok(d))));
      await save(`${slug(title)}-impression.zip`, data);
    } catch (e) {
      toast(`Le ZIP n’a pas pu être créé : ${(e as Error).message}`);
    } finally {
      zb.disabled = false;
      zb.textContent = 'Tout télécharger (ZIP)';
    }
  });
}

// ================================================================ CATALOGUE

const CATS: Record<string, string> = {
  Brick: 'Briques', Plate: 'Plaques', Tile: 'Tuiles', Slope: 'Pentes', Technic: 'Technic', Wedge: 'Biseaux', Wing: 'Ailes', Hinge: 'Charnières', Panel: 'Panneaux', Bracket: 'Équerres',
  Bar: 'Barres', Cone: 'Cônes', Cylinder: 'Cylindres', Dish: 'Coupoles', Arch: 'Arches', Window: 'Fenêtres', Door: 'Portes', Wheel: 'Roues', Tyre: 'Pneus', Baseplate: 'Plaques de base', Minifig: 'Figurines', Train: 'Train', Boat: 'Bateau', Vehicle: 'Véhicule', Turntable: 'Plateaux tournants', Plant: 'Plantes', Animal: 'Animaux',
};
const pf = { q: '', cat: '', w: '', d: '', deco: false };
/** Emprise de la pièce vue de dessus, tenons compris si on les connaît. */
function footprint(r: PartRow) {
  const w = r[3], d = r[5], k = 40 / Math.max(w, d, 80);
  const spec = brickSpec(r[1]);
  const dots = spec?.studs ? Array.from({ length: spec.w * spec.d }, (_, i) => `<circle cx="${24 - (w * k) / 2 + ((i % spec.w) * 20 + 10) * k}" cy="${24 - (d * k) / 2 + (Math.floor(i / spec.w) * 20 + 10) * k}" r="${6 * k}"/>`).join('') : '';
  return `<svg class="foot" viewBox="0 0 48 48" aria-hidden="true"><rect x="${24 - (w * k) / 2}" y="${24 - (d * k) / 2}" width="${w * k}" height="${d * k}" rx="1"/>${dots}</svg>`;
}

async function viewParts() {
  const rows = await loadParts();
  const cats = [...rows.reduce((m, r) => m.set(r[2], (m.get(r[2]) ?? 0) + 1), new Map<string, number>())].filter(([, n]) => n > 25).sort((a, b) => (CATS[a[0]] ?? a[0]).localeCompare(CATS[b[0]] ?? b[0]));
  app.innerHTML = `<section class="page">
    <h1>${nf.format(rows.length)} pièces, avec référence et dimensions</h1>
    <div class="bar">
      <input id="q" type="search" placeholder="Référence ou nom anglais (3001, slope 45…)" aria-label="Chercher une pièce" value="${esc(pf.q)}">
      <select id="cat" aria-label="Catégorie"><option value="">Toutes les catégories</option>${cats.map(([c, n]) => `<option value="${esc(c)}"${c === pf.cat ? ' selected' : ''}>${esc(CATS[c] ?? c)} (${n})</option>`).join('')}</select>
      <span class="size"><input id="w" type="number" min="1" max="60" placeholder="2" aria-label="Largeur en tenons" value="${pf.w}"> × <input id="d" type="number" min="1" max="60" placeholder="4" aria-label="Longueur en tenons" value="${pf.d}"> tenons</span>
      <label class="check"><input id="deco" type="checkbox"${pf.deco ? ' checked' : ''}>Pièces décorées</label>
    </div>
    <p class="note" id="count"></p>
    <ul class="parts" id="list"></ul>
    <button class="btn ghost" id="more" hidden>Afficher la suite</button>
  </section>`;
  const $ = <T extends HTMLElement>(s: string) => app.querySelector<T>(s)!;
  let limit = 120;
  const draw = () => {
    const q = norm(pf.q).split(/\s+/).filter(Boolean), w = +pf.w * 20, d = +pf.d * 20;
    const near = (a: number, b: number) => Math.abs(a - b) < 1.5;
    const hits = rows.filter((r) => {
      if (pf.cat && r[2] !== pf.cat) return false;
      if (!pf.deco && /pattern|sticker/i.test(r[1])) return false;
      if (w && d ? !((near(r[3], w) && near(r[5], d)) || (near(r[3], d) && near(r[5], w))) : w || d ? !(near(r[3], w || d) || near(r[5], w || d)) : false) return false;
      const t = (r[0] + ' ' + r[1]).toLowerCase();
      return q.every((x) => t.includes(x));
    });
    // Les pièces courantes d'abord : régénérables, puis présentes dans un plan.
    const rank = (r: PartRow) => (brickSpec(r[1]) ? 0 : r[6] >= 0 ? 1 : 2);
    hits.sort((a, b) => rank(a) - rank(b));
    if (q.length === 1) hits.sort((a, b) => +(b[0] === q[0]) - +(a[0] === q[0]) || +b[0].startsWith(q[0]) - +a[0].startsWith(q[0]));
    $('#count').textContent = hits.length ? `${plural(hits.length, 'résultat')}. Dessins vus de dessus.` : 'Aucune pièce ne correspond. Essaie le nom anglais, par exemple « plate » ou « wedge ».';
    $('#list').innerHTML = hits.slice(0, limit).map((r) => `<li><a href="#piece-${esc(encodeURIComponent(r[0]))}">${footprint(r)}<div><b>${esc(r[0])}</b> ${esc(r[1])}<small>${dims([r[3], r[4], r[5]])}</small></div></a></li>`).join('');
    $('#more').hidden = hits.length <= limit;
  };
  draw();
  const on = (id: string, f: (v: any) => void) => $(id).addEventListener('input', (e) => { const t = e.target as HTMLInputElement; f(t.type === 'checkbox' ? t.checked : t.value); limit = 120; draw(); });
  on('#q', (v) => (pf.q = v)); on('#cat', (v) => (pf.cat = v)); on('#w', (v) => (pf.w = v)); on('#d', (v) => (pf.d = v)); on('#deco', (v) => (pf.deco = v));
  $('#more').addEventListener('click', () => { limit += 240; draw(); });
}

async function viewPart(ref: string) {
  const [rows, colors, models] = await Promise.all([loadParts(), loadColors(), loadModels()]);
  const row = rows.find((r) => r[0] === ref);
  if (!row) {
    app.innerHTML = '<p class="wait">Cette référence n’existe pas dans la bibliothèque. <a href="#pieces">Revenir aux pièces</a></p>';
    return;
  }
  const spec = brickSpec(row[1]);
  app.innerHTML = `<div class="work">
    <section class="stage" id="stage"><div class="title"><h1>${esc(row[0])}</h1><p>${esc(row[1])}</p></div><p class="wait" id="w">Chargement de la pièce…</p></section>
    <aside class="form">
      <dl><dt>Largeur</dt><dd>${mm(row[3])} mm</dd><dt>Profondeur</dt><dd>${mm(row[5])} mm</dd><dt>Hauteur, tenons compris</dt><dd>${mm(row[4])} mm</dd><dt>Masse en PLA</dt><dd id="mass">…</dd><dt>État du maillage</dt><dd id="qual">…</dd></dl>
      ${bedFields()}
      <label class="field">Quantité<input id="qty" type="number" min="1" max="2000" value="1"></label>
      <button class="btn" id="obj" disabled>Télécharger la pièce en OBJ</button>
      <button class="btn ghost" id="mf" disabled>Télécharger les plateaux en 3MF</button>
      <p class="note" id="adv"></p>
      ${settingsCard()}
      <p class="note">${row[6] >= 0 ? `Utilisée notamment dans <a href="#plan-${models[row[6]].slug}">${esc(models[row[6]].title)}</a>. ` : ''}Voir la fiche sur <a href="https://rebrickable.com/parts/${encodeURIComponent(row[0])}/" target="_blank" rel="noopener">Rebrickable</a>.</p>
      <p class="credit">Géométrie : LDraw.org, licence CC BY.</p>
    </aside></div>`;
  const $ = <T extends HTMLElement>(s: string) => app.querySelector<T>(s)!;
  const st = makeStage($('#stage'));
  try {
    const geom = await loadPartGeom(row);
    if (!$('#w')) return;
    $('#w').remove();
    st?.show(singlePart(geom, 4), colors);
    st?.frameOrbit(1.15);
    await printReady();
    let p: PrintPart;
    const calc = () => {
      p = preparePart(row[1], geom, prefs.fit);
      $('#mass').textContent = `environ ${p.grams.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} g`;
      $('#qual').textContent = { parametrique: 'Cotes exactes, étanche', tranchable: 'Refermé, prêt à trancher', 'a-verifier': 'Approximatif, à vérifier' }[p.quality];
    };
    calc();
    $('#adv').textContent = [p!.advice, p!.fitted ? '' : 'Aucune surface d’emboîtement reconnue : cette pièce garde ses cotes d’origine.'].filter(Boolean).join(' ');
    let timer = 0;
    wireBed(app, () => { clearTimeout(timer); timer = window.setTimeout(calc, 120); });
    wirePreset(app);
    $<HTMLButtonElement>('#obj').disabled = $<HTMLButtonElement>('#mf').disabled = false;
    const file = slug(row[0]);
    $('#obj').addEventListener('click', () => { calc(); save(`${file}.obj`, toOBJ([{ id: row[0], name: row[1], color: prefs.mono, mesh: p.mesh, at: [] }])); });
    $('#mf').addEventListener('click', async () => {
      calc();
      const qty = Math.max(1, Math.min(2000, Math.round(+$<HTMLInputElement>('#qty').value) || 1));
      const { plates } = packPlates([{ key: '0', group: 'x', w: p.size[0], d: p.size[1], h: p.size[2], qty }], bedNow(), prefs.gap);
      if (!plates.length) return toast('Cette pièce ne tient pas sur le plateau choisi.');
      const one = (pl: Plate) => to3MF([{ id: row[0], name: `${row[0]} ${row[1]}`, color: prefs.mono, mesh: p.mesh, at: pl.items }], row[0]);
      if (plates.length === 1) return save(`${file}-x${qty}.3mf`, one(plates[0]));
      const files: AsyncZippable = {};
      plates.forEach((pl, i) => (files[`${file}-plateau-${i + 1}.3mf`] = [one(pl), { level: 0 }]));
      save(`${file}-x${qty}.zip`, await new Promise<Uint8Array>((ok, ko) => zip(files, (e, d) => (e ? ko(e) : ok(d)))));
    });
  } catch (e) {
    const w = $('#w');
    if (w) w.textContent = e instanceof TypeError ? 'Cette pièce se charge depuis la bibliothèque en ligne, inaccessible pour le moment.' : (e as Error).message;
  }
}

// ================================================================ CALIBRAGE

const FITS = [0, 0.05, 0.1, 0.15, 0.2, 0.25];
async function viewCalib() {
  const parts = FITS.map((fit, i) => ({ fit, w: i + 2, mesh: makeBrick({ w: i + 2, d: 2, h: 9.6, studs: true }, fit) }));
  const g = parts.reduce((s, p) => s + (volume(p.mesh) / 1000) * PLA_DENSITY, 0);
  app.innerHTML = `<section class="page calib">
    <h1>Trouve ton jeu d’emboîtement avant d’imprimer des centaines de pièces</h1>
    <div class="two"><div>
      <p>Chaque imprimante et chaque bobine de PLA donne un ajustement un peu différent. Imprime ces six briques (environ ${Math.ceil(g)} g), puis essaie-les entre elles et sur une vraie brique. La longueur indique le jeu.</p>
      <table><thead><tr><th>Brique</th><th>Jeu</th><th></th></tr></thead><tbody>${parts.map((p) => `<tr><td>2 × ${p.w}</td><td>${p.fit.toFixed(2).replace('.', ',')} mm</td><td><button data-f="${p.fit}" aria-pressed="${prefs.fit === p.fit}">${prefs.fit === p.fit ? 'Jeu actuel' : 'Utiliser'}</button></td></tr>`).join('')}</tbody></table>
      <button class="btn" id="dl">Télécharger la planche de briques (3MF)</button>
      <h2>Pièces Technic</h2>
      <p>Même principe avec une goupille, un axe et une poutre par jeu. Les six rangées vont du jeu le plus serré, devant, au plus large, au fond : décolle-les une par une pour ne pas les mélanger. La goupille et l’axe doivent entrer à la main et tenir seuls.</p>
      <button class="btn ghost" id="dlt">Télécharger la planche Technic (3MF)</button>
    </div><div>
      <label class="field">Imprimante<select id="bed">${BEDS.map((b) => `<option value="${b.id}"${b.id === prefs.bed ? ' selected' : ''}>${b.name} (${usable(b).join(' × ')} mm)</option>`).join('')}</select></label>
      ${settingsCard()}
      <p class="note">Briques et plaques posées tenons en haut, sans support. Le jeu est déjà dans la géométrie : la compensation X-Y reste à 0.</p>
    </div></div></section>`;
  app.querySelector('#bed')!.addEventListener('change', (e) => { prefs.bed = (e.target as HTMLSelectElement).value; savePrefs(); });
  wirePreset(app);
  app.querySelector('tbody')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    prefs.fit = +b.dataset.f!;
    savePrefs();
    app.querySelectorAll<HTMLElement>('tbody button').forEach((x) => { x.setAttribute('aria-pressed', String(x === b)); x.textContent = x === b ? 'Jeu actuel' : 'Utiliser'; });
  });
  app.querySelector('#dl')!.addEventListener('click', () => {
    const at = parts.map((p, i) => ({ x: 90, y: 34 + i * 22, p }));
    save('calibrage-jeu.3mf', to3MF(at.map(({ x, y, p }) => ({ id: `jeu-${p.fit}`, name: `2x${p.w} jeu ${p.fit} mm`, color: '#d6301c', mesh: p.mesh, at: [{ x, y, rot: false }] })), 'Calibrage du jeu'));
  });
  const dlt = app.querySelector<HTMLButtonElement>('#dlt')!;
  dlt.addEventListener('click', async () => {
    dlt.disabled = true;
    try {
      await printReady();
      const rows = await loadParts();
      const set = await Promise.all([['60483', 40], ['3673', 72], ['4519', 104]].map(async ([ref, x]) => {
        const row = rows.find((r) => r[0] === ref)!;
        return { ref, x: x as number, name: row[1], geom: await loadPartGeom(row) };
      }));
      save('calibrage-technic.3mf', to3MF(FITS.flatMap((fit, i) => set.map((s) => ({ id: `${s.ref}-${fit}`, name: `${s.ref} jeu ${fit} mm`, color: '#d6301c', mesh: preparePart(s.name, s.geom, fit).mesh, at: [{ x: s.x, y: 40 + i * 18, rot: false }] }))), 'Calibrage Technic'));
    } catch {
      toast('Les pièces Technic n’ont pas pu être chargées.');
    }
    dlt.disabled = false;
  });
}

// ================================================================ ROUTES

async function route() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'plans';
  reset();
  document.querySelectorAll('nav a').forEach((a) => a.toggleAttribute('aria-current', (a.getAttribute('href') === '#plans' && /^(plan|theme\/|catalogue)/.test(h)) || (a.getAttribute('href') === '#pieces' && h.startsWith('piece')) || a.getAttribute('href') === '#' + h));
  document.body.classList.toggle('full', /^(plan|piece)-/.test(h));
  try {
    if (h.startsWith('plan-')) await viewPlan(h.slice(5));
    else if (h === 'pieces') await viewParts();
    else if (h.startsWith('piece-')) await viewPart(h.slice(6));
    else if (h === 'calibrage') await viewCalib();
    else if (h === 'catalogue') await viewPlans('all');
    else if (h.startsWith('theme/')) await viewPlans(h.slice(6));
    else await viewPlans();
  } catch (e) {
    app.innerHTML = `<p class="wait">Le chargement a échoué : ${esc((e as Error).message)}. Recharge la page pour réessayer.</p>`;
  }
}
addEventListener('hashchange', route);
route();

// Utilisé par scripts/thumbs.mjs.
(window as any).brickforge = {
  async shot(slug: string, w: number, h: number) {
    const el = Object.assign(document.createElement('div'), { style: `position:fixed;inset:0 auto auto 0;width:${w}px;height:${h}px` });
    document.body.append(el);
    const s = new Stage(el);
    s.renderer.setPixelRatio(1);
    s.show(await loadPack(slug), await loadColors(), slug.endsWith('-kit'));
    s.render();
    const url = s.renderer.domElement.toDataURL('image/webp', 0.86);
    s.dispose();
    el.remove();
    return url;
  },
};
export type { ModelInfo };
