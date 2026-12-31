import { extraire } from './lecture.js';

const $ = s => document.querySelector(s);
const PAR_PAGE = 50;
const etroit = matchMedia('(max-width: 1000px)');
const sombre = matchMedia('(prefers-color-scheme: dark)');

const lireStock = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
const ecrireStock = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch { /* stockage désactivé : réglages non conservés */ } };

const reglages = { vue: 'toutes', theme: '', presse: false, nonLus: false, masquees: [], taille: 1, ...lireStock('vea.reglages', {}) };
const repere = lireStock('vea.visite', null) ?? Date.now(); // ce qui arrive après est « nouveau »
const lus = new Set(lireStock('vea.lus', []));
let recherche = '', motsCherches = [], donnees = null, affiches = {}, relance = 0;
let sources = new Map(), themes = new Map(), rubriques = new Map(), motifs = [];
let ordre = [];        // une liste d'articles par colonne affichée, pour passer de l'un à l'autre
const rangee = a => ordre.find(l => l.some(x => x.cle === a?.cle)) ?? [];
let navigation = [];   // liste figée à l'ouverture du lecteur : un redessin (favori, lu) ne la modifie plus
let ouvert = null;     // article affiché dans le lecteur

function el(nom, props = {}, ...enfants) {
  const n = Object.assign(document.createElement(nom), props);
  n.append(...enfants.filter(e => e != null && e !== '' && e !== false));
  return n;
}
const SVG = 'http://www.w3.org/2000/svg';
function icone(nom) {
  const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('class', 'i'); svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${nom}`);
  svg.append(use);
  return svg;
}
const pluriel = (n, mot) => `${n.toLocaleString('fr-FR')} ${mot}${n > 1 ? 's' : ''}`;
const simplifier = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’ʻ']/g, "'").toLowerCase();
const estNouveau = a => a.vu > repere && !lus.has(a.cle);
const garderLus = () => ecrireStock('vea.lus', [...lus].slice(-3000));

/** Le texte, avec les mots cherchés entourés d'un <mark>, sans tenir compte des accents. */
function surligner(texte) {
  if (!motsCherches.length) return [texte];
  let plat = '';
  const origine = [];
  for (let i = 0; i < texte.length; i++) for (const c of simplifier(texte[i])) { plat += c; origine.push(i); }
  const zones = [];
  for (const m of motsCherches) for (let i = plat.indexOf(m); i >= 0; i = plat.indexOf(m, i + m.length)) zones.push([origine[i], origine[i + m.length - 1] + 1]);
  zones.sort((a, b) => a[0] - b[0]);
  const res = [];
  let fin = 0;
  for (const [d, f] of zones) {
    if (f <= fin) continue;
    res.push(texte.slice(fin, Math.max(d, fin)), el('mark', {}, texte.slice(Math.max(d, fin), f)));
    fin = f;
  }
  return [...res, texte.slice(fin)];
}
const estFavori = a => donnees.perso.favoris.some(f => f.cle === a.cle);
const motsDe = a => { const t = simplifier(`${a.titre} ${a.resume}`); return motifs.filter(m => m.re.test(t)).map(m => m.mot); };

let fJour, fHeure, fTitre, fCourt;
function preparerFormats(timeZone) {
  fJour = new Intl.DateTimeFormat('en-CA', { timeZone });
  fHeure = new Intl.DateTimeFormat('fr-FR', { timeZone, hour: '2-digit', minute: '2-digit' });
  fCourt = new Intl.DateTimeFormat('fr-FR', { timeZone, day: 'numeric', month: 'long', year: 'numeric' });
  fTitre = new Intl.DateTimeFormat('fr-FR', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function nomJour(ts) {
  const j = fJour.format(ts), nom = fTitre.format(ts);
  if (j === fJour.format(Date.now())) return `Aujourd’hui, ${nom}`;
  if (j === fJour.format(Date.now() - 86_400_000)) return `Hier, ${nom}`;
  return nom[0].toUpperCase() + nom.slice(1);
}
const dateLongue = a => `${fTitre.format(a.ts)}${a.jourSeul ? '' : ` à ${fHeure.format(a.ts)}`}`;

function regler(modif) {
  Object.assign(reglages, modif);
  ecrireStock('vea.reglages', reglages);
  affiches = {};
  dessiner({ haut: true });
}

/** Message bref en bas de l'écran, avec une action facultative. duree 0 : reste affiché. */
let finAnnonce = 0, sujetAnnonce = '';
function annoncer(texte, { action, faire, duree = 6000, sujet = '' } = {}) {
  const e = $('#annonce'), [t, b] = e.children;
  clearTimeout(finAnnonce);
  sujetAnnonce = sujet;
  t.textContent = texte;
  b.hidden = !action;
  b.textContent = action ?? '';
  b.onclick = () => { taire(); faire?.(); };
  e.hidden = false;
  if (duree) finAnnonce = setTimeout(taire, duree);
}
function taire(sujet) {
  if (typeof sujet === 'string' && sujet !== sujetAnnonce) return;
  $('#annonce').hidden = true;
  sujetAnnonce = '';
}

/** Favoris et mots suivis sont enregistrés par le serveur, dans donnees/perso.json. */
async function modifierPerso(corps) {
  try {
    const r = await fetch('/api/perso', { method: 'PUT', body: JSON.stringify(corps) });
    if (!r.ok) throw new Error(r.status);
    donnees.perso = await r.json();
  } catch { annoncer(surCePoste ? 'Modification non enregistrée. Ve’a est-il lancé ?' : 'Modification non enregistrée : pas de connexion.'); return false; }
  preparerMots();
  dessiner();
  if (ouvert) dessinerGarder();
  return true;
}
async function basculerFavori(a) {
  const garde = estFavori(a);
  if (!await modifierPerso(garde ? { retirer: a.cle } : { ajouter: a.cle }) || lecteur.open) return;
  annoncer(garde ? 'Article retiré des enregistrés' : 'Article enregistré', { action: 'Annuler', faire: () => modifierPerso(garde ? { ajouter: a.cle } : { retirer: a.cle }) });
}

function preparerMots() {
  motifs = donnees.perso.mots.map(mot => ({ mot, re: new RegExp(`(^|[^a-z0-9])${simplifier(mot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }));
}

// ---------------------------------------------------------------- listes

function lienArticle(a, ...contenu) {
  return el('a', { href: a.lien, target: '_blank', rel: 'noopener noreferrer', lang: a.langue, onclick: e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // nouvel onglet : on laisse le navigateur faire
    e.preventDefault();
    ouvrir(a);
  }, onpointerenter: () => { survol = setTimeout(() => preparer([a], true), 60); }, onpointerleave: () => clearTimeout(survol),
  onfocus: () => preparer([a], true) }, ...contenu);
}

// ---- lecture d'avance : le serveur lit les articles visibles, celui qu'on vise et les voisins de celui qu'on lit
let survol = 0, pause = 0;
const cartes = new WeakMap();   // élément affiché -> article
const prepares = new Map();     // clé -> heure de la demande
function preparer(liste, urgent = false) {
  const cles = liste.filter(a => a && !(Date.now() - prepares.get(a.cle) < 50 * 60_000)).map(a => a.cle);
  if (!cles.length) return;
  if (urgent) cles.forEach(c => prepares.set(c, Date.now()));
  fetch('/api/preparer', { method: 'PUT', body: JSON.stringify({ cles, urgent }) }).catch(() => {}); // simple avance : le clic refera la demande
}
/** Après une pause, demande les articles réellement à l'écran, du haut vers le bas. */
function preparerVisibles() {
  clearTimeout(pause);
  pause = setTimeout(() => {
    if (document.hidden || lecteur.open) return;
    const vus = [];
    for (const li of document.querySelectorAll('.article')) {
      const { top, bottom } = li.getBoundingClientRect();
      if (bottom > 0 && top < innerHeight) vus.push([top, cartes.get(li)]);
    }
    preparer(vus.sort((x, y) => x[0] - y[0]).slice(0, 30).map(v => v[1]));
  }, 600);
}
$('#colonnes').addEventListener('scroll', preparerVisibles, { passive: true, capture: true });

function boutonGarder(a, garde) {
  const nom = garde ? 'Retirer des articles enregistrés' : 'Enregistrer l’article';
  return el('button', { className: 'garder', title: nom, ariaLabel: nom, ariaPressed: String(garde), onclick: () => basculerFavori(a) }, icone('garder'));
}

function carte(a, avecRubrique) {
  const source = sources.get(a.source), garde = estFavori(a);
  const li = el('li', { className: `article${a.image ? ' illustre' : ''}${lus.has(a.cle) ? ' lu' : ''}` },
    a.jourSeul ? el('time', { title: 'La source ne précise pas l’heure' }, '–') : el('time', { dateTime: new Date(a.ts).toISOString() }, fHeure.format(a.ts)),
    el('div', {},
      el('h3', {}, lienArticle(a, ...surligner(a.titre))),
      a.resume && el('p', { className: 'resume', lang: a.langue }, ...surligner(a.resume)),
      el('div', { className: 'actions' },
        el('p', { className: 'meta' },
          estNouveau(a) && el('span', { className: 'nouveau' }, 'Nouveau · '),
          el('b', {}, source?.nom ?? a.source), ` · ${source?.officiel === false ? 'Presse' : 'Officiel'} · ${avecRubrique ? `${rubriques.get(a.rubrique)} · ` : ''}${themes.get(a.theme) ?? ''}`,
          a.langue === 'en' && ' · en anglais',
          ...motsDe(a).flatMap(m => [' ', el('span', { className: 'mot' }, m)])),
        boutonGarder(a, garde))));
  li.dataset.rubrique = a.rubrique;
  li.dataset.cle = a.cle;
  cartes.set(li, a);
  if (a.image) {
    const v = lienArticle(a, el('img', { src: a.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => { v.remove(); li.classList.remove('illustre'); } }));
    v.className = 'vignette'; v.tabIndex = -1; v.ariaHidden = 'true';
    li.append(v);
  }
  return li;
}

function remplir(col, id, liste, avecRubrique) {
  const limite = affiches[id] ?? PAR_PAGE;
  let jour = null, ol;
  for (const a of liste.slice(0, limite)) {
    const j = fJour.format(a.ts);
    if (j !== jour) { jour = j; col.append(el('p', { className: 'jour' }, nomJour(a.ts)), ol = el('ol')); }
    ol.append(carte(a, avecRubrique));
  }
  if (liste.length > limite) col.append(el('button', { className: 'bouton plus', onclick: () => { affiches[id] = limite + PAR_PAGE; dessiner(); } }, 'Afficher plus'));
  ordre.push(liste);
}

function chercher(liste) {
  return motsCherches.length ? liste.filter(a => { const t = simplifier(`${a.titre} ${a.resume} ${sources.get(a.source)?.nom ?? ''}`); return motsCherches.every(m => t.includes(m)); }) : liste;
}
/** Articles des sources choisies (officiel ou non, non masquées). */
const deSourcesChoisies = () => donnees.articles.filter(a => {
  const s = sources.get(a.source);
  return s && (s.officiel || reglages.presse) && !reglages.masquees.includes(s.id);
});

function toutMarquerLu(liste) {
  const neufs = liste.filter(a => !lus.has(a.cle)).map(a => a.cle);
  neufs.forEach(c => lus.add(c));
  garderLus();
  dessiner();
  annoncer(`${pluriel(neufs.length, 'article')} marqué${neufs.length > 1 ? 's' : ''} comme lu${neufs.length > 1 ? 's' : ''}`, { action: 'Annuler', faire: () => { neufs.forEach(c => lus.delete(c)); garderLus(); dessiner(); } });
}

function creerColonne(id, nom, liste) {
  const col = el('section', { className: 'colonne', ariaLabel: nom }, el('h2', {}, nom, el('span', {}, pluriel(liste.length, 'article')),
    id !== 'favoris' && liste.some(a => !lus.has(a.cle)) && el('button', { className: 'outil tout-lu', title: 'Tout marquer comme lu', ariaLabel: `${nom} : tout marquer comme lu`, onclick: () => toutMarquerLu(liste) }, icone('lu'))));
  col.dataset.rubrique = id;
  return col;
}

function rienTrouve() {
  if (donnees.enCours && !donnees.maj) return el('div', { className: 'vide' }, 'Lecture des sources en cours…');
  const tousLus = reglages.nonLus && !reglages.theme && !recherche;
  return el('div', { className: 'vide' }, tousLus ? 'Vous avez tout lu ici.' : 'Aucun article ne correspond à ces filtres.',
    filtresActifs() ? el('button', { className: 'bouton', onclick: effacerFiltres }, tousLus ? 'Revoir les articles lus' : 'Effacer les filtres')
      : !reglages.presse && el('button', { className: 'bouton', onclick: () => regler({ presse: true }) }, 'Ajouter la presse'));
}

function colonneRubrique(id, retenus) {
  const liste = retenus.filter(a => a.rubrique === id);
  const col = creerColonne(id, rubriques.get(id), liste);
  if (liste.length) remplir(col, id, liste); else col.append(rienTrouve());
  return col;
}

function colonneSuivis(retenus) {
  const { mots } = donnees.perso;
  const liste = retenus;
  const col = creerColonne('suivis', 'Mots suivis', liste);
  const champ = el('input', { id: 'mot', placeholder: 'cyclone, Rangiroa, Microsoft…', ariaLabel: 'Mot ou expression à suivre', maxLength: 60 });
  col.append(el('div', { className: 'veille-mots' },
    el('p', {}, 'Tous les articles qui contiennent l’un de ces mots, toutes rubriques confondues.'),
    el('form', { onsubmit: async e => {
      e.preventDefault();
      const neufs = champ.value.split(',').map(m => m.trim()).filter(Boolean);
      if (!neufs.length) return;
      await modifierPerso({ mots: [...mots, ...neufs] });
      $('#mot')?.focus();
    } }, champ, el('button', { className: 'bouton' }, 'Suivre')),
    mots.length && el('div', { className: 'puces' }, ...mots.map(m => el('button', { title: 'Ne plus suivre', ariaLabel: `Ne plus suivre ${m}`, onclick: () => modifierPerso({ mots: mots.filter(x => x !== m) }) }, `${m} ×`)))));
  if (liste.length) remplir(col, 'suivis', liste, true); else if (mots.length) col.append(rienTrouve());
  return col;
}

function colonneFavoris() {
  const liste = chercher([...donnees.perso.favoris].sort((a, b) => b.ts - a.ts));
  const col = creerColonne('favoris', 'Enregistrés', liste);
  if (!liste.length) { col.append(el('div', { className: 'vide' }, donnees.perso.favoris.length ? 'Aucun article enregistré ne correspond à cette recherche.' : 'Cliquez sur le marque-page d’un article pour le garder ici sans limite de durée.')); return col; }
  const copier = el('button', { className: 'bouton', onclick: async () => {
    const texte = liste.map(a => `${a.titre}\n${sources.get(a.source)?.nom ?? a.source}, ${fCourt.format(a.ts)}\n${a.lien}`).join('\n\n');
    try { await navigator.clipboard.writeText(texte); annoncer(`${pluriel(liste.length, 'article')} copié${liste.length > 1 ? 's' : ''}, à coller dans votre message`); } catch { annoncer('Copie refusée par le navigateur'); }
  } }, 'Copier la liste pour un e-mail');
  col.append(el('div', { className: 'veille-mots' }, el('div', {}, copier)));
  remplir(col, 'favoris', liste, true);
  return col;
}

const filtresActifs = () => !!(reglages.theme || reglages.nonLus || recherche);
function effacerFiltres() {
  $('#recherche').value = '';
  noterRecherche();
  regler({ theme: '', nonLus: false });
}

/** Met à jour une rangée de boutons sans la reconstruire, pour garder le focus et les animations. */
function boutons(conteneur, liste, actif, choisir, cle) {
  if (conteneur.childElementCount !== liste.length) conteneur.replaceChildren(...liste.map(([v]) => {
    const b = el('button', { onclick: () => choisir(v) });
    b.dataset[cle] = v;
    return b;
  }));
  liste.forEach(([v, nom, marque, inutile], i) => {
    const b = conteneur.children[i];
    b.replaceChildren(nom, ...(marque ? [marque] : []));
    b.disabled = !!inutile && v !== actif;
    b.setAttribute('aria-pressed', v === actif);
  });
}
const vueActive = () => etroit.matches && reglages.vue === 'toutes' ? 'international' : reglages.vue;

function dessinerEnTete(vue, choisis, base) {
  const neufs = choisis.filter(estNouveau);
  const pastille = n => n ? el('span', { className: 'pastille', title: n > 1 ? `${n} nouveaux` : '1 nouveau' }, n > 99 ? '99+' : String(n)) : null;
  const nbFav = donnees.perso.favoris.length;
  boutons($('#vues'), [['toutes', 'Tout'],
    ...[...rubriques].map(([id, nom]) => [id, nom, pastille(neufs.filter(a => a.rubrique === id).length)]),
    ['suivis', 'Mots suivis', pastille(motifs.length ? neufs.filter(a => motsDe(a).length).length : 0)],
    ['favoris', 'Enregistrés', nbFav ? el('span', { className: 'nb' }, String(nbFav)) : null]], vue, v => regler({ vue: v }), 'vue');
  const parTheme = new Map();
  for (const a of base) parTheme.set(a.theme, (parTheme.get(a.theme) ?? 0) + 1);
  const compte = n => el('span', { className: 'compte' }, n.toLocaleString('fr-FR'));
  boutons($('#themes'), [['', 'Tous', compte(base.length)], ...[...themes].map(([id, nom]) => [id, nom, compte(parTheme.get(id) ?? 0), !parTheme.get(id)])],
    reglages.theme, v => regler({ theme: v }), 'theme');
  for (const b of document.querySelectorAll('[data-presse]')) b.setAttribute('aria-pressed', (b.dataset.presse === 'oui') === reglages.presse);
  $('#non-lus').checked = reglages.nonLus;
  $('#effacer').hidden = !filtresActifs();
  $('#filtres').hidden = vue === 'favoris';
}

function dessiner({ haut = false } = {}) {
  if (!donnees) return;
  const vue = vueActive();
  const choisis = deSourcesChoisies();
  // base : tout ce que montre la vue, avant le filtre par thème (sert aussi aux compteurs)
  const base = chercher(choisis).filter(a => (!reglages.nonLus || !lus.has(a.cle)) && (vue === 'suivis' ? motsDe(a).length : vue === 'toutes' || a.rubrique === vue));
  const retenus = reglages.theme ? base.filter(a => a.theme === reglages.theme) : base;
  dessinerEnTete(vue, choisis, base);

  const zone = $('#colonnes');
  const defilement = haut ? {} : Object.fromEntries([...zone.children].map(c => [c.dataset.rubrique, c.scrollTop]));
  const saisie = $('#mot')?.value;
  const actif = zone.contains(document.activeElement) ? document.activeElement : null;
  const focus = actif && { cle: actif.closest('.article')?.dataset.cle, garder: actif.classList.contains('garder') };
  ordre = [];
  const cols = vue === 'favoris' ? [colonneFavoris()] : vue === 'suivis' ? [colonneSuivis(retenus)]
    : [...rubriques.keys()].filter(id => vue === 'toutes' || id === vue).map(id => colonneRubrique(id, retenus));
  zone.classList.toggle('seule', cols.length === 1);
  zone.replaceChildren(...cols);
  if (saisie && $('#mot')) $('#mot').value = saisie;
  for (const c of cols) c.scrollTop = defilement[c.dataset.rubrique] ?? 0;
  if (focus?.cle) viser(focus.cle, focus.garder);
  preparerVisibles();
}

/** Remet le focus clavier sur un article après une mise à jour de la liste. */
function viser(cle, garder) {
  const li = [...document.querySelectorAll('.article')].find(x => x.dataset.cle === cle);
  li?.querySelector(garder ? '.garder' : 'h3 a')?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- lecteur

const lecteur = $('#lecteur');

function dessinerGarder() {
  const g = estFavori(ouvert), b = $('#l-garder');
  b.title = b.ariaLabel = g ? 'Retirer des articles enregistrés' : 'Enregistrer l’article';
  b.setAttribute('aria-pressed', g);
}

function ouvrir(a) {
  ouvert = a;
  lus.delete(a.cle); lus.add(a.cle);
  garderLus();
  taire();
  const s = sources.get(a.source);
  $('#l-meta').replaceChildren(el('b', {}, s?.nom ?? a.source), ` · ${s?.officiel === false ? 'Presse' : 'Officiel'} · ${rubriques.get(a.rubrique)} · ${themes.get(a.theme) ?? ''}`);
  lecteur.dataset.rubrique = a.rubrique;
  $('#l-titre').textContent = a.titre;
  $('#l-titre').lang = $('#l-corps').lang = a.langue;
  $('#l-date').textContent = dateLongue(a);
  $('#l-original').href = a.lien;
  if (!lecteur.open || !navigation.some(x => x.cle === a.cle)) navigation = rangee(a);
  const file = navigation, i = file.findIndex(x => x.cle === a.cle);
  $('#l-position').textContent = i < 0 ? '' : `${(i + 1).toLocaleString('fr-FR')} / ${file.length.toLocaleString('fr-FR')}`;
  $('#l-avant').disabled = i <= 0;
  $('#l-apres').disabled = i < 0 || i >= file.length - 1;
  dessinerGarder();
  if (!lecteur.open) { lecteur.showModal(); if (!history.state?.lecteur) history.pushState({ lecteur: true }, ''); }
  lecteur.scrollTop = 0;
  $('#l-article').focus({ preventScroll: true });
  chargerTexte(a).then(() => { if (ouvert === a) preparer([file[i + 1], file[i + 2], file[i - 1]], true); });
}

const avis = (...t) => el('p', { className: 'avis' }, ...t);

async function chargerTexte(a) {
  const corps = $('#l-corps');
  // Tout de suite : l'image et le résumé, déjà connus. Le texte complet prend la suite.
  let secours = null;
  const une = a.image && el('figure', {}, el('img', { src: a.image, alt: '', referrerPolicy: 'no-referrer', onerror: () => { secours ? une.replaceWith(secours) : une.remove(); une.perdue = true; } }));
  corps.replaceChildren(...[une, a.resume && el('p', {}, a.resume),
    el('div', { className: 'squelette', role: 'status', ariaLabel: 'Chargement du texte complet' }, ...Array.from({ length: 7 }, () => el('i')))].filter(Boolean));
  avancer();
  let noeuds;
  try {
    const r = await fetch(`/api/lecture?cle=${encodeURIComponent(a.cle)}`);
    const page = await r.json();
    if (page.document) noeuds = [avis('Cet article est un document à télécharger. Ouvrez-le avec « Voir sur le site ».')];
    else if (!r.ok) noeuds = [avis(`Texte complet indisponible : ${page.erreur}.${a.resume ? ' Voici le résumé fourni par la source.' : ''} Ouvrez l’article avec « Voir sur le site ».`), a.resume && el('p', {}, a.resume),
      !/refuse/.test(page.erreur) && el('button', { className: 'bouton', onclick: () => chargerTexte(a) }, 'Réessayer')];
    else {
      const { contenu, longueur, abonnes, controle } = extraire(page, a.titre);
      noeuds = [];
      if (abonnes) noeuds.push(avis('Article réservé aux abonnés : seule la partie publique est affichée.'));
      if (controle) noeuds.push(avis('Ce site demande une vérification humaine avant de montrer le texte. Ouvrez l’article avec « Voir sur le site ». Voici le résumé fourni par la source.'), a.resume && el('p', {}, a.resume));
      else if (longueur < 40) noeuds.push(avis('La page ne contient pas de texte lisible ici. Ouvrez-la avec « Voir sur le site ».'), a.resume && el('p', {}, a.resume), ...contenu.childNodes);
      else {
        const debut = simplifier(a.resume).slice(0, 40);
        if (longueur < 300 && debut && !simplifier(contenu.textContent.replace(/\s+/g, ' ')).includes(debut)) noeuds.push(el('p', {}, a.resume));
        noeuds.push(...contenu.childNodes);
      }
    }
  } catch { noeuds = [avis('Ve’a ne répond plus. Relancez-le, puis rouvrez l’article.')]; }
  if (ouvert !== a) return; // un autre article a été ouvert entre-temps
  noeuds = noeuds.filter(Boolean);
  if (une && !une.perdue) {
    // L'image déjà affichée reste en place ; celle du haut de l'article lui donne sa légende et, si elle est plus nette, son contenu.
    const n = noeuds.slice(0, 3).find(x => x.querySelector?.('img'));
    secours = n && (n.matches('figure') ? n : n.querySelector('figure'));
    if (secours) {
      if (secours === n) noeuds.splice(noeuds.indexOf(n), 1); else secours.remove();
      const legende = secours.querySelector('figcaption'), img = une.querySelector('img'), src = secours.querySelector('img').src;
      if (legende) une.append(legende.cloneNode(true));
      if (src !== img.src) {
        const nette = el('img', { referrerPolicy: 'no-referrer', onload: () => { if (nette.naturalWidth > img.naturalWidth) img.src = src; } });
        nette.src = src;
      }
    }
    noeuds.unshift(une);
  }
  corps.replaceChildren(...noeuds);
  const minutes = Math.round(corps.textContent.split(/\s+/).length / 220);
  $('#l-date').textContent = `${dateLongue(a)}${minutes ? ` · ${minutes} min de lecture` : ''}`;
  avancer();
}

/** Barre de progression de lecture. */
function avancer() {
  const reste = lecteur.scrollHeight - lecteur.clientHeight;
  $('#l-avance').style.setProperty('--part', reste > 40 ? Math.min(1, lecteur.scrollTop / reste) : 0);
}
lecteur.addEventListener('scroll', avancer, { passive: true });

function voisin(pas) {
  const i = navigation.findIndex(x => x.cle === ouvert?.cle), suivant = i < 0 ? null : navigation[i + pas];
  if (ouvert && suivant) ouvrir(suivant);
}
function regleTaille(pas) {
  reglages.taille = Math.min(1.5, Math.max(.8, Math.round((reglages.taille + pas) * 10) / 10));
  ecrireStock('vea.reglages', reglages);
  lecteur.style.setProperty('--taille', reglages.taille);
}
regleTaille(0);
let retourVoulu = false; // le retour en arrière demandé à la fermeture arrive un peu plus tard
lecteur.addEventListener('close', () => {
  if (lecteur.open) return; // un autre article a déjà été ouvert
  const cle = ouvert?.cle;
  ouvert = null;
  navigation = [];
  $('#l-corps').replaceChildren();
  if (history.state?.lecteur && !retourVoulu) { retourVoulu = true; history.back(); }
  dessiner();
  if (cle) viser(cle);
});
addEventListener('popstate', () => {
  if (!retourVoulu) { if (lecteur.open) lecteur.close(); return; }
  retourVoulu = false;
  if (lecteur.open) history.pushState({ lecteur: true }, ''); // rouvert entre-temps : « Précédent » doit encore le fermer
  else if (history.state?.lecteur) { retourVoulu = true; history.back(); } // rouvert puis refermé entre-temps
});
if (history.state?.lecteur) history.replaceState(null, ''); // page rechargée pendant une lecture
lecteur.addEventListener('keydown', e => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === 'ArrowLeft') voisin(-1);
  if (e.key === 'ArrowRight') voisin(1);
});
$('#l-fermer').onclick = () => lecteur.close();
$('#l-avant').onclick = () => voisin(-1);
$('#l-apres').onclick = () => voisin(1);
$('#l-moins').onclick = () => regleTaille(-.1);
$('#l-plus').onclick = () => regleTaille(.1);
$('#l-garder').onclick = () => basculerFavori(ouvert);

// ---------------------------------------------------------------- en-tête, sources, thème

function dessinerEtat() {
  const pannes = donnees.sources.filter(s => s.ok === false).length, b = $('#actualiser');
  document.body.classList.toggle('en-cours', donnees.enCours);
  b.disabled = donnees.enCours;
  document.body.classList.toggle('hors-ligne', horsLigne);
  $('#heure').textContent = donnees.maj ? `${horsLigne && !surCePoste ? 'Hors ligne · ' : ''}${fHeure.format(donnees.maj)}` : '';
  b.title = b.ariaLabel = horsLigne ? `Réessayer (articles du ${fCourt.format(donnees.maj)} à ${fHeure.format(donnees.maj)})` : donnees.enCours ? 'Actualisation en cours' : `Actualiser (mis à jour à ${fHeure.format(donnees.maj)})`;
  $('#pannes').hidden = !pannes;
  $('#pannes').textContent = pannes;
  $('#ouvrir-sources').title = $('#ouvrir-sources').ariaLabel = pannes ? `Sources, ${pannes} en panne` : 'Sources';
}

function dessinerSources() {
  $('#liste-sources').replaceChildren(...donnees.rubriques.flatMap(([id, nom]) => [
    el('h3', {}, nom),
    ...donnees.sources.filter(s => s.rubrique === id).map(s => {
      const coche = el('input', { type: 'checkbox', id: `s-${s.id}`, checked: !reglages.masquees.includes(s.id),
        onchange: e => regler({ masquees: e.target.checked ? reglages.masquees.filter(x => x !== s.id) : [...reglages.masquees, s.id] }) });
      const etat = s.ok === false ? `En panne : ${s.erreur}` : !s.ok ? 'Pas encore lue' : s.dernier ? `Dernier article le ${fCourt.format(s.dernier)}` : 'Aucun article récent';
      return el('div', { className: 'source' }, coche,
        el('label', { htmlFor: `s-${s.id}` }, s.nom, el('small', { className: s.ok === false ? 'souci' : '' }, `${s.officiel ? 'Officiel' : 'Presse'} · ${etat}`)),
        el('a', { href: s.site, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir le site'));
    }),
  ]));
}

function dessinerTheme() {
  const mode = document.documentElement.dataset.theme ?? (sombre.matches ? 'sombre' : 'clair');
  const b = $('#theme');
  b.dataset.mode = mode;
  b.title = b.ariaLabel = mode === 'sombre' ? 'Passer en thème clair' : 'Passer en thème sombre';
  $('meta[name=theme-color]').content = mode === 'sombre' ? '#0d3338' : '#0c4a51'; // barre de titre de l'application installée
}
$('#theme').onclick = () => {
  const choix = $('#theme').dataset.mode === 'sombre' ? 'clair' : 'sombre';
  document.documentElement.dataset.theme = choix;
  try { localStorage.setItem('vea.theme', choix); } catch { /* choix valable pour cette visite */ }
  dessinerTheme();
};
sombre.addEventListener('change', dessinerTheme);
dessinerTheme();

// ---- hors connexion : le service worker fournit alors la dernière copie des articles
const surCePoste = ['localhost', '127.0.0.1'].includes(location.hostname);
let horsLigne = false;
function passerHorsLigne() {
  if (donnees) {
    donnees.enCours = false;
    if (!horsLigne) annoncer(surCePoste ? 'Ve’a est arrêté. Relancez « Lancer Vea ».' : `Pas de connexion : articles du ${fCourt.format(donnees.maj)} à ${fHeure.format(donnees.maj)}.`,
      { duree: surCePoste ? 0 : 6000, sujet: 'arret' });
    horsLigne = true;
    dessinerEtat();
  } else annoncer(surCePoste ? 'Ve’a est arrêté. Relancez « Lancer Vea ».' : 'Pas de connexion. Réessai automatique dans une minute.', { duree: 0, sujet: 'arret' });
}

async function charger() {
  clearTimeout(relance);
  try {
    const r = await fetch('/api/articles');
    if (!r.ok) throw new Error(r.status);
    const copie = r.headers.has('X-Vea-Copie');
    if (copie && donnees) throw new Error('hors connexion'); // ce qui est affiché est au moins aussi récent
    const neuves = await r.json();
    if (copie) neuves.enCours = false;
    const change = !donnees || neuves.maj !== donnees.maj || neuves.enCours !== donnees.enCours || neuves.articles.length !== donnees.articles.length;
    const connus = donnees && new Set(donnees.articles.map(a => a.cle));
    donnees = neuves;
    sources = new Map(donnees.sources.map(s => [s.id, s]));
    themes = new Map(donnees.themes);
    rubriques = new Map(donnees.rubriques);
    preparerFormats(donnees.fuseau);
    preparerMots();
    if (!copie) { horsLigne = false; taire('arret'); }
    if (change && !lecteur.open) {
      // Ne pas déplacer la liste sous les yeux de quelqu'un qui la parcourt : on propose les nouveautés.
      const parcourt = [...$('#colonnes').children].some(c => c.scrollTop > 40);
      const n = parcourt && connus ? deSourcesChoisies().filter(a => !connus.has(a.cle)).length : 0;
      if (!parcourt) dessiner();
      else if (n) annoncer(n > 1 ? `${n} nouveaux articles` : '1 nouvel article', { action: 'Afficher', faire: () => dessiner({ haut: true }), duree: 0 });
    }
    if (change && $('#sources').open) dessinerSources();
    if (copie) passerHorsLigne(); else dessinerEtat();
  } catch (e) {
    console.warn(e);
    document.body.classList.remove('en-cours');
    passerHorsLigne();
    $('#actualiser').disabled = false;
  }
  relance = setTimeout(charger, donnees?.enCours ? 1500 : 60_000);
}

$('#actualiser').onclick = async () => {
  horsLigne = false; // si la panne dure, on le redit
  await fetch('/api/actualiser', { method: 'POST' }).catch(() => {}); // charger() affiche la panne éventuelle
  charger();
};
function noterRecherche() {
  recherche = $('#recherche').value.trim();
  motsCherches = simplifier(recherche).split(/\s+/).filter(Boolean);
}
let attenteSaisie = 0;
$('#recherche').oninput = () => {
  clearTimeout(attenteSaisie);
  attenteSaisie = setTimeout(() => { noterRecherche(); affiches = {}; dessiner({ haut: true }); }, 120);
};
document.addEventListener('keydown', e => {
  if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]') || e.target.closest('input, textarea')) return;
  e.preventDefault();
  $('#recherche').select();
});
$('#non-lus').onchange = e => regler({ nonLus: e.target.checked });
$('#effacer').onclick = effacerFiltres;
for (const b of document.querySelectorAll('[data-presse]')) b.onclick = () => regler({ presse: b.dataset.presse === 'oui' });
$('#ouvrir-sources').onclick = () => { if (donnees) { dessinerSources(); $('#sources').showModal(); } };
$('#fermer-sources').onclick = () => $('#sources').close();
etroit.addEventListener('change', () => dessiner());
document.addEventListener('visibilitychange', () => { if (!document.hidden) charger(); });
addEventListener('online', () => charger());

// ---- installation
let invitation = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); invitation = e; $('#installer').hidden = false; });
addEventListener('appinstalled', () => { $('#installer').hidden = true; });
$('#installer').onclick = async () => {
  if (!invitation) return;
  invitation.prompt();
  await invitation.userChoice;
  invitation = null; // une invitation ne sert qu'une fois ; le navigateur en redonnera une s'il y a lieu
  $('#installer').hidden = true;
};
navigator.serviceWorker?.register('/sw.js').catch(e => console.warn('Lecture hors connexion indisponible :', e.message));

// Raccourcis de l'application installée : /?vue=local
const vueDemandee = new URLSearchParams(location.search).get('vue');
if (vueDemandee) {
  if (['toutes', 'international', 'national', 'local', 'suivis', 'favoris'].includes(vueDemandee)) reglages.vue = vueDemandee;
  history.replaceState(null, '', '/');
}
addEventListener('pagehide', () => ecrireStock('vea.visite', Date.now()));
charger();
