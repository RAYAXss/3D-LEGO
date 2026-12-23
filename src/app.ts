import '@fontsource-variable/rethink-sans';
import './style.css';
import { zip, strToU8, type AsyncZippable } from 'fflate';
import { importModel, loadColors, loadModels, loadPack, loadPartGeom, loadParts, thumbUrl, type ModelInfo, type PartRow } from './data.ts';
import { brickSpec, makeBrick } from './core/brick.ts';
import { BEDS, LDU, packPlates, preparePart, volume, PLA_DENSITY, type Plate, type PlateItem, type PrintPart } from './core/print.ts';
import { to3MF, toOBJ, type PlacedMesh } from './core/export.ts';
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
const prefs = { bed: '256', fit: 0.1, byColor: true, format: '3mf', gap: 3 };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('brickforge') ?? '{}')); } catch { /* stockage indisponible */ }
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

let filter = { q: '', theme: '', kind: '', sort: 'pieces' };
let imported: PackModel | null = null;

async function viewPlans() {
  const models = await loadModels();
  const star = models.find((m) => m.num === '10030') ?? models[0];
  const count = models.reduce((c, m) => c.set(m.theme, (c.get(m.theme) ?? 0) + 1), new Map<string, number>());
  const TOP = 11;
  const themes = [...count].filter(([t]) => t !== 'Divers').sort((a, b) => b[1] - a[1]).map(([t]) => t).concat('Divers');
  app.innerHTML = `
  <section class="hero">
    <a href="#plan-${star.slug}"><img src="${thumbUrl(star.slug)}" alt="${esc(star.title)}" width="960" height="720"></a>
    <div>
      <h1>Des plans complets, brique par brique, jusqu’au plateau d’impression</h1>
      <p>${nf.format(models.filter((m) => !m.kit).length)} modèles à monter en 3D et ${models.filter((m) => m.kit).length} kits de pièces, avec leurs références. Récupère ensuite les planches pour ta Bambu Lab.</p>
      <a class="btn" href="#plan-${star.slug}">Ouvrir le destroyer stellaire</a>
      <a class="btn" href="#plan-75367-venator-class-republic-attack-cruiser-kit">Ouvrir le Venator</a>
      <label class="btn ghost">Importer un plan (.mpd, .ldr)<input id="import" type="file" accept=".mpd,.ldr" hidden></label>
    </div>
  </section>
  <section class="page">
    <div class="bar">
      <input id="q" type="search" placeholder="Nom ou numéro de set" aria-label="Chercher un plan" value="${esc(filter.q)}">
      <select id="kind" aria-label="Type de plan"><option value="">Plans et kits</option><option value="plan">Avec montage animé</option><option value="kit">Kits de pièces, sans montage</option></select>
      <select id="sort" aria-label="Trier"><option value="pieces">Les plus grands</option><option value="small">Les plus petits</option><option value="new">Les plus récents</option><option value="old">Les plus anciens</option></select>
      <select id="theme" aria-label="Autres thèmes"><option value="">Autres thèmes</option>${themes.slice(TOP).sort((a, b) => a.localeCompare(b)).map((t) => `<option>${esc(t)}</option>`).join('')}</select>
      <div class="chips" role="group" aria-label="Thème">${['', ...themes.slice(0, TOP)].map((t) => `<button data-t="${esc(t)}" aria-pressed="${t === filter.theme}">${esc(t || 'Tous')}</button>`).join('')}</div>
    </div>
    <p class="note" id="found"></p>
    <div class="grid" id="grid"></div>
    <button class="btn ghost" id="more" hidden>Afficher la suite</button>
    <p class="credit">Modèles et pièces : auteurs LDraw.org, licence CC BY. Inventaires : Rebrickable. LEGO est une marque du groupe LEGO, qui ne parraine ni n’approuve ce site.</p>
  </section>`;
  const grid = app.querySelector('#grid')!, more = app.querySelector<HTMLButtonElement>('#more')!, found = app.querySelector('#found')!;
  const PAGE = 48;
  let limit = PAGE;
  const order: Record<string, (a: ModelInfo, b: ModelInfo) => number> = { pieces: (a, b) => b.pieces - a.pieces, small: (a, b) => a.pieces - b.pieces, new: (a, b) => b.year - a.year || b.pieces - a.pieces, old: (a, b) => (a.year || 9999) - (b.year || 9999) };
  const draw = () => {
    const q = norm(filter.q);
    const list = models.filter((m) => (!filter.theme || m.theme === filter.theme) && (!filter.kind || (filter.kind === 'kit') === !!m.kit) && (!q || norm(`${m.num} ${m.title} ${m.theme} ${ALIASES[m.num] ?? ''}`).includes(q))).sort(order[filter.sort]);
    found.textContent = list.length ? plural(list.length, 'plan') : '';
    more.hidden = list.length <= limit;
    grid.innerHTML = list.length
      ? list.slice(0, limit).map((m) => `<a class="plan" href="#plan-${m.slug}"><img loading="lazy" src="${thumbUrl(m.slug)}" alt="" width="480" height="360"><h2>${esc(m.title)}</h2><p>${m.num}${m.year ? `, ${m.year}` : ''} &nbsp; ${plural(m.pieces, 'pièce')}${m.kit ? '<br>Kit, sans montage' : ''}</p></a>`).join('')
      : `<p class="empty">Aucun plan ne correspond à « ${esc(filter.q)} ». Tu peux importer un fichier LDraw (.mpd ou .ldr) avec le bouton plus haut.</p>`;
  };
  const redraw = () => { limit = PAGE; draw(); };
  draw();
  app.querySelector('#q')!.addEventListener('input', (e) => { filter.q = (e.target as HTMLInputElement).value; redraw(); });
  more.addEventListener('click', () => { limit += PAGE * 2; draw(); });
  const kind = app.querySelector<HTMLSelectElement>('#kind')!;
  kind.value = filter.kind;
  kind.addEventListener('change', () => { filter.kind = kind.value; redraw(); });
  const sort = app.querySelector<HTMLSelectElement>('#sort')!, other = app.querySelector<HTMLSelectElement>('#theme')!;
  sort.value = filter.sort;
  sort.addEventListener('change', () => { filter.sort = sort.value; redraw(); });
  const setTheme = (t: string) => {
    filter.theme = t;
    other.value = t;
    if (other.selectedIndex < 0) other.value = '';
    app.querySelectorAll<HTMLElement>('.chips button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.t === t)));
    redraw();
  };
  other.addEventListener('change', () => setTheme(other.value));
  if (filter.theme) setTheme(filter.theme);
  app.querySelector('.chips')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    setTheme(b.dataset.t!);
  });
  const input = app.querySelector<HTMLInputElement>('#import')!;
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    const label = input.parentElement!.firstChild!;
    const before = label.textContent;
    try {
      imported = await importModel(f.name, await f.text(), (n) => (label.textContent = `Lecture des pièces… ${n} fichiers`));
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
      <div class="title"><h1>${esc(title)}</h1><p>${info?.num ? info.num + ' &nbsp; ' : ''}${plural(pack.items.length / 3, 'pièce')} &nbsp; ${plural(pack.parts.length, 'référence')}</p></div>
      <div class="callout" id="callout" hidden></div>
      <output class="stepno" id="stepno"></output>
      <div class="deck">
        <button id="play" class="round" aria-label="Lancer le montage"></button>
        <button id="prev" class="round small" aria-label="Étape précédente"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button id="next" class="round small" aria-label="Étape suivante"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
        <input id="seek" type="range" min="0" max="${S}" step="1" value="${S}" aria-label="Étape du montage">
        <select id="speed" aria-label="Vitesse"><option value="0.7">Lent</option><option value="2" selected>Normal</option><option value="8">Rapide</option><option value="0">En 40 s</option></select>
        <label class="exp"${info?.kit ? ' hidden' : ''}>Éclaté<input id="explode" type="range" min="0" max="1.2" step="0.02" value="0"></label>
        <button id="frame" class="round small" aria-label="Recentrer la vue"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </div>
    </section>
    <aside>
      <div class="tabs" role="tablist"><button role="tab" data-p="bom" aria-selected="true">Pièces</button><button role="tab" data-p="print" aria-selected="false">Impression</button></div>
      <div id="bom" role="tabpanel"></div>
      <div id="print" role="tabpanel" hidden></div>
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
    const rate = () => { const v = +$<HTMLSelectElement>('#speed').value; st.speed = v || Math.max(1, S / 40); };
    rate();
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
  app.querySelector('.tabs')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    app.querySelectorAll<HTMLElement>('.tabs button').forEach((x) => {
      x.setAttribute('aria-selected', String(x === b));
      $('#' + x.dataset.p).hidden = x !== b;
    });
  });

  // ---------------------------------------- liste des pièces
  const all = linesOf(pack);
  const bom = $('#bom');
  bom.innerHTML = `
    ${info?.kit ? `<p class="note first">Ce set n’a pas de plan 3D libre : voici son inventaire, rangé par couleur. ${info.absent ? `Pièces absentes de la bibliothèque : ${info.absent.map((a) => `${esc(a.ref)} (${a.qty}×)`).join(', ')}. ` : ''}Pour le montage, utilise la notice officielle.</p>` : ''}
    ${info?.missing ? `<p class="note first">${plural(info.missing, 'pièce')} du fichier d’origine n’exist${info.missing > 1 ? 'ent' : 'e'} pas dans la bibliothèque et ne figure${info.missing > 1 ? 'nt' : ''} pas ici.</p>` : ''}
    <div class="picked" id="picked" hidden></div>
    <input type="search" id="bq" placeholder="Référence, nom ou couleur" aria-label="Chercher une pièce">
    <ul class="bom">${all.map((l, i) => {
      const p = pack.parts[l.part], c = colorOf(colors, l.color);
      return `<li data-i="${i}" data-s="${esc(norm(`${p.canon} ${p.ref} ${p.name} ${c.name}`))}"><img alt="" width="56" height="56"><div><b>${esc(p.canon)}</b> ${esc(p.name)}<small>${esc(c.name)}, ${dims(p.size)}</small></div><span>${l.qty}×</span></li>`;
    }).join('')}</ul>
    <button class="btn ghost" id="csv">Télécharger la nomenclature (CSV)</button>`;
  const io = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) {
      const li = e.target as HTMLElement, l = all[+li.dataset.i!];
      io.unobserve(li);
      try { li.querySelector('img')!.src = partThumb(id + pack.parts[l.part].ref, pack.geoms[l.part], l.color, colors); } catch { /* sans WebGL */ }
    }
  }, { rootMargin: '200px' });
  bom.querySelectorAll('li').forEach((li) => io.observe(li));
  cleanup.push(() => io.disconnect());
  $('#bq').addEventListener('input', (e) => {
    const q = norm((e.target as HTMLInputElement).value);
    bom.querySelectorAll<HTMLElement>('li').forEach((li) => (li.hidden = !li.dataset.s!.includes(q)));
  });
  const csv = () => '\uFEFFReference;Nom;Couleur;Code couleur LDraw;Quantite;Largeur mm;Profondeur mm;Hauteur mm\r\n' + all.map((l) => {
    const p = pack.parts[l.part];
    return [p.canon, `"${p.name.replace(/"/g, '""')}"`, colorOf(colors, l.color).name, l.color, l.qty, mm(p.size[0]), mm(p.size[2]), mm(p.size[1])].join(';');
  }).join('\r\n');
  $('#csv').addEventListener('click', () => save(`${slug(title)}-nomenclature.csv`, csv()));
  if (st) st.onPick = (i) => {
    const box = $('#picked');
    box.hidden = i === null;
    if (i === null) return;
    const p = pack.parts[pack.items[i * 3]], c = colorOf(colors, pack.items[i * 3 + 1]);
    box.innerHTML = `<img alt="" src="${partThumb(id + p.ref, pack.geoms[pack.items[i * 3]], pack.items[i * 3 + 1], colors)}"><div><b>${esc(p.canon)}</b> ${esc(p.name)}<small>${esc(c.name)}, ${dims(p.size)}<br>Posée à l’étape ${pack.items[i * 3 + 2] + 1}, ${esc(pretty(pack.steps[pack.items[i * 3 + 2]]))}</small></div>`;
  };

  printPanel($('#print'), pack, colors, title, secs, all, csv);
}

// ================================================================ IMPRESSION

function bedFields() {
  return `
  <label>Imprimante<select id="bed">${BEDS.map((b) => `<option value="${b.id}"${b.id === prefs.bed ? ' selected' : ''}>${b.name}, ${b.w} × ${b.d} mm</option>`).join('')}</select></label>
  <label>Jeu d’emboîtement <output id="fitv">${prefs.fit.toFixed(2).replace('.', ',')} mm</output><input id="fit" type="range" min="0" max="0.25" step="0.01" value="${prefs.fit}"></label>`;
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
const bedNow = () => BEDS.find((b) => b.id === prefs.bed) ?? BEDS[1];

interface Job { ref: string; name: string; hex: string; colorName: string; qty: number; part: PrintPart }

function printPanel(root: HTMLElement, pack: PackModel, colors: Colors, title: string, secs: { name: string; from: number; to: number }[], all: Line[], csv: () => string) {
  root.innerHTML = `
  <form class="form" onsubmit="return false">
    <label>Quoi imprimer<select id="scope"><option value="">Le modèle entier</option>${secs.length > 1 ? secs.map((s, i) => `<option value="${i}">${esc(pretty(s.name))} (étapes ${s.from + 1} à ${s.to})</option>`).join('') : ''}</select></label>
    ${bedFields()}
    <label class="check"><input type="checkbox" id="bycolor"${prefs.byColor ? ' checked' : ''}>Une couleur par planche</label>
    <label>Planches au format<select id="format"><option value="3mf"${prefs.format === '3mf' ? ' selected' : ''}>3MF (conseillé pour Bambu Studio)</option><option value="obj"${prefs.format === 'obj' ? ' selected' : ''}>OBJ</option></select></label>
    <button class="btn" id="prep">Préparer les planches</button>
  </form>
  <div id="out" aria-live="polite"></div>`;
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const out = $('#out');
  const stale = () => { if (out.innerHTML) out.innerHTML = '<p class="note">Réglages modifiés : relance la préparation des planches.</p>'; };
  wireBed(root, stale);
  $('#bycolor').addEventListener('change', (e) => { prefs.byColor = (e.target as HTMLInputElement).checked; savePrefs(); stale(); });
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
      showPlates(out, jobs, sec ? `${title} - ${pretty(sec.name)}` : title, csv, pack.author ? `${title} : modèle LDraw de ${pack.author}.` : `${title} : inventaire Rebrickable.`, soft);
    } catch (e) {
      out.innerHTML = `<p class="note">La préparation a échoué : ${esc((e as Error).message)}</p>`;
    } finally {
      btn.disabled = false;
    }
  });
}

function drawPlate(plate: Plate, jobs: Job[], bed: { w: number; d: number }) {
  return `<svg viewBox="0 0 ${bed.w} ${bed.d}" role="img" aria-label="Disposition de la planche"><rect class="bed" width="${bed.w}" height="${bed.d}" rx="6"/>${plate.items.map((p) => {
    const j = jobs[+p.key];
    return `<rect x="${(p.x - p.w / 2).toFixed(1)}" y="${(bed.d - p.y - p.d / 2).toFixed(1)}" width="${p.w.toFixed(1)}" height="${p.d.toFixed(1)}" rx=".8" fill="${esc(j.hex)}"><title>${esc(j.ref)} ${esc(j.name)}</title></rect>`;
  }).join('')}</svg>`;
}
function placed(plate: Plate, jobs: Job[]): PlacedMesh[] {
  const m = new Map<string, PlacedMesh>();
  for (const p of plate.items) {
    const j = jobs[+p.key];
    let x = m.get(p.key);
    if (!x) m.set(p.key, (x = { id: `${j.ref}_${slug(j.colorName)}`, name: `${j.ref} ${j.name} (${j.colorName})`, color: j.hex, mesh: j.part.mesh, at: [] }));
    x.at.push({ x: p.x, y: p.y, rot: p.rot });
  }
  return [...m.values()];
}
const plateBytes = (plate: Plate, jobs: Job[], name: string) => (prefs.format === 'obj' ? strToU8(toOBJ(placed(plate, jobs))) : to3MF(placed(plate, jobs), name));

function showPlates(out: HTMLElement, jobs: Job[], title: string, csv: () => string, credit: string, soft: number) {
  const bed = bedNow();
  const items: PlateItem[] = jobs.map((j, i) => ({ key: String(i), group: prefs.byColor ? j.colorName : 'Toutes couleurs', w: j.part.size[0], d: j.part.size[1], h: j.part.size[2], qty: j.qty }));
  const { plates, rejected } = packPlates(items, bed, prefs.gap);
  const grams = jobs.reduce((s, j) => s + j.part.grams * j.qty, 0);
  const n = jobs.reduce((s, j) => s + j.qty, 0);
  const uniq = [...new Map(jobs.map((j) => [j.ref, j])).values()];
  const flagged = uniq.filter((j) => j.part.quality === 'a-verifier');
  const advice = new Map<string, string[]>();
  for (const j of uniq) if (j.part.advice) advice.set(j.part.advice, [...(advice.get(j.part.advice) ?? []), j.ref]);
  const fitted = jobs.filter((j) => j.part.fitted).reduce((s, j) => s + j.qty, 0);
  const label = (i: number) => `${String(i + 1).padStart(2, '0')}-${slug(plates[i].group)}`;
  const ext = prefs.format;
  out.innerHTML = `
  <p class="sum"><b>${plural(plates.length, 'planche')}</b> pour ${plural(n, 'pièce')}, environ ${grams >= 1000 ? (grams / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' kg' : Math.ceil(grams) + ' g'} de PLA sans compter les purges.</p>
  ${soft ? `<p class="note">${plural(soft, 'élément')} souple${soft > 1 ? 's' : ''} (tuyau, câble, chaîne) hors des planches : ${soft > 1 ? 'ils se plient' : 'il se plie'} au montage. Prends l’original, un tuyau du commerce ou du TPU.</p>` : ''}
  <button class="btn" id="zip">Tout télécharger (ZIP)</button>
  <p class="note">Le ZIP contient les planches en ${ext.toUpperCase()}, chaque pièce en OBJ et la nomenclature.</p>
  <details><summary>Contrôle des pièces</summary><ul>
    <li>Ton jeu d’emboîtement est appliqué à ${plural(fitted, 'pièce')} sur ${nf.format(n)} : tenons, tubes, trous, goupilles et axes.</li>
    ${n > fitted ? `<li>${plural(n - fitted, 'pièce')} sans surface d’emboîtement reconnue, laissée${n - fitted > 1 ? 's' : ''} aux cotes d’origine.</li>` : ''}
    ${flagged.length ? `<li>À vérifier dans le slicer : ${flagged.map((j) => esc(j.ref)).join(', ')}.</li>` : ''}
    ${rejected.length ? `<li>Trop grandes pour ce plateau, exclues des planches : ${rejected.map((r) => esc(jobs[+r.key].ref)).join(', ')}.</li>` : ''}
    ${[...advice].map(([a, r]) => `<li>${esc(a)} <small>${r.map(esc).join(', ')}</small></li>`).join('')}
  </ul></details>
  <ol class="plates">${plates.slice(0, 200).map((p, i) => `<li><button data-i="${i}" title="Télécharger cette planche">${drawPlate(p, jobs, bed)}<b>Planche ${i + 1}</b><span>${esc(p.group)}, ${plural(p.items.length, 'pièce')}</span></button></li>`).join('')}</ol>`;
  out.querySelector('.plates')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) save(`${slug(title)}-${label(+b.dataset.i!)}.${ext}`, plateBytes(plates[+b.dataset.i!], jobs, `${title} - planche ${+b.dataset.i! + 1}`));
  });
  const zb = out.querySelector<HTMLButtonElement>('#zip')!;
  zb.addEventListener('click', async () => {
    zb.disabled = true;
    const files: AsyncZippable = {
      'nomenclature.csv': strToU8(csv()),
      'LISEZ-MOI.txt': strToU8([
        `${title}`, '', `Imprimante : ${bed.name}. Jeu d'emboîtement : ${prefs.fit} mm.`, '',
        'planches/ : ouvrir chaque fichier dans Bambu Studio (un projet par planche).', 'pieces-obj/ : chaque pièce seule, en mm, Z vers le haut.', '',
        'Réglages de départ conseillés : PLA, couche 0,12 à 0,16 mm, 4 parois, 15 à 20 % de remplissage, sans support pour les briques et plaques.',
        'Imprimer d\'abord la planche de calibrage du site.', '',
        `Crédits : ${credit} Pièces de la bibliothèque LDraw.org, licence CC BY.`,
        'LEGO est une marque du groupe LEGO, qui ne parraine ni n\'approuve ce projet. Usage personnel.',
      ].join('\r\n')),
    };
    try {
      for (const j of uniq) files[`pieces-obj/${j.ref.replace(/[^\w.-]+/g, '_')}.obj`] = strToU8(toOBJ([{ id: j.ref, name: j.name, color: j.hex, mesh: j.part.mesh, at: [] }]));
      for (let i = 0; i < plates.length; i++) {
        zb.textContent = `Planche ${i + 1} sur ${plates.length}…`;
        await pause();
        files[`planches/${label(i)}.${ext}`] = [plateBytes(plates[i], jobs, `${title} - planche ${i + 1}`), { level: ext === '3mf' ? 0 : 6 }];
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
      <label>Quantité<input id="qty" type="number" min="1" max="2000" value="1"></label>
      <button class="btn" id="obj" disabled>Télécharger la pièce en OBJ</button>
      <button class="btn ghost" id="mf" disabled>Télécharger les planches en 3MF</button>
      <p class="note" id="adv"></p>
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
    $<HTMLButtonElement>('#obj').disabled = $<HTMLButtonElement>('#mf').disabled = false;
    const file = slug(row[0]);
    $('#obj').addEventListener('click', () => { calc(); save(`${file}.obj`, toOBJ([{ id: row[0], name: row[1], color: '#c91a09', mesh: p.mesh, at: [] }])); });
    $('#mf').addEventListener('click', async () => {
      calc();
      const qty = Math.max(1, Math.min(2000, Math.round(+$<HTMLInputElement>('#qty').value) || 1));
      const { plates } = packPlates([{ key: '0', group: 'x', w: p.size[0], d: p.size[1], h: p.size[2], qty }], bedNow(), prefs.gap);
      if (!plates.length) return toast('Cette pièce ne tient pas sur le plateau choisi.');
      const one = (pl: Plate) => to3MF([{ id: row[0], name: `${row[0]} ${row[1]}`, color: '#c91a09', mesh: p.mesh, at: pl.items }], row[0]);
      if (plates.length === 1) return save(`${file}-x${qty}.3mf`, one(plates[0]));
      const files: AsyncZippable = {};
      plates.forEach((pl, i) => (files[`${file}-planche-${i + 1}.3mf`] = [one(pl), { level: 0 }]));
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
      <h2>Réglages de départ pour Bambu Studio</h2>
      <ul>
        <li>Couche de 0,12 à 0,16 mm, buse de 0,4 mm.</li>
        <li>4 parois, remplissage de 15 à 20 %.</li>
        <li>Pas de support pour les briques et les plaques, posées tenons en haut.</li>
        <li>Compensation du pied d’éléphant activée, sinon la première couche bloque l’emboîtement.</li>
        <li>Compensation X-Y à 0, ici comme pour les plans : le jeu est déjà dans la géométrie.</li>
      </ul>
      <p class="note">Ces valeurs sont un point de départ. Seul l’essai sur ton imprimante fait foi.</p>
    </div></div></section>`;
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
  document.querySelectorAll('nav a').forEach((a) => a.toggleAttribute('aria-current', (a.getAttribute('href') === '#plans' && h.startsWith('plan')) || (a.getAttribute('href') === '#pieces' && h.startsWith('piece')) || a.getAttribute('href') === '#' + h));
  document.body.classList.toggle('full', /^(plan|piece)-/.test(h));
  try {
    if (h.startsWith('plan-')) await viewPlan(h.slice(5));
    else if (h === 'pieces') await viewParts();
    else if (h.startsWith('piece-')) await viewPart(h.slice(6));
    else if (h === 'calibrage') await viewCalib();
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
