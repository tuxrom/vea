// Ve'a : serveur local, sans dépendance. Lancer avec « node serveur.mjs ».
import { createServer } from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { exec } from 'node:child_process';
import tls from 'node:tls';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { adressePrivee } from './reseau.mjs';
import { classer, cleLien, diagnostiquer, FUSEAU, imageDePage, jourLocal, langue, lire, lireDate, soigner, THEMES } from './analyse.mjs';

// Réseau d'entreprise filtré (Zscaler…) : son certificat est connu de Windows, pas de Node.
// On ajoute donc les certificats du système ; la vérification reste active.
if (tls.setDefaultCACertificates) {
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]);
} else console.warn('Node 22.19 ou plus récent est conseillé (certificats de Windows).');

const PORT = Number(process.env.PORT) || 4180;
const ADRESSE = `http://localhost:${PORT}`;
const INTERVALLE = 10 * 60_000;   // actualisation automatique
const REPOS = 30_000;             // délai minimal entre deux actualisations manuelles
const CONSERVATION = 180 * 86_400_000;
const MAX_PAR_SOURCE = 60;        // par source et par lecture
const DELAI = 20_000;
const SIMULTANES = 12;
const IMAGES_PAR_TOUR = 200;      // images cherchées dans les pages, à chaque actualisation
const TAILLE_MAX = 8_000_000;
const PAGE_VALABLE = 60 * 60_000;  // durée de vie d'une page lue
const MEMOIRE_PAGES = 60_000_000; // caractères gardés au total
const PREPARATIONS = 3;           // pages lues d'avance en même temps
const REDIRECTIONS = 5;
const gzipper = promisify(gzip);

const ici = f => new URL(f, import.meta.url);
const RUBRIQUES = [['international', 'International'], ['national', 'National'], ['local', 'Polynésie française']];

const { sources } = JSON.parse(await readFile(ici('./sources.json'), 'utf8'));
for (const s of sources) {
  if (!s.id || !s.nom || !s.url || !RUBRIQUES.some(([r]) => r === s.rubrique)) throw new Error(`sources.json : entrée incomplète ${JSON.stringify(s)}`);
}
const rang = new Map(sources.map((s, i) => [s.id, i]));

let articles = new Map();         // clé -> article
const etats = new Map(sources.map(s => [s.id, { ok: null, erreur: null, dernier: null }]));
let maj = null, enCours = null, debut = 0;
let perso = { favoris: [], mots: [] };   // favoris : copies d'articles, conservées sans limite de durée

try {
  const c = JSON.parse(await readFile(ici('./donnees/articles.json'), 'utf8'));
  articles = new Map(c.articles.filter(a => rang.has(a.source)).map(a => [a.cle, a]));
  maj = c.maj;
} catch (e) { if (e.code !== 'ENOENT') console.warn('Archive locale illisible, on repart de zéro :', e.message); }

try {
  perso = { ...perso, ...JSON.parse(await readFile(ici('./donnees/perso.json'), 'utf8')) };
} catch (e) {
  if (e.code !== 'ENOENT') { console.error(`donnees/perso.json est illisible (${e.message}). Corrigez-le ou renommez-le avant de relancer : il contient vos favoris.`); process.exit(1); }
}

// Une seule écriture à la fois par fichier : sinon deux écritures se disputent le même .tmp.
const ecritures = new Map();
function enregistrer(nom, contenu) {
  const suite = (ecritures.get(nom) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await mkdir(ici('./donnees/'), { recursive: true });
    await writeFile(ici(`./donnees/${nom}.tmp`), JSON.stringify(contenu));
    await rename(ici(`./donnees/${nom}.tmp`), ici(`./donnees/${nom}.json`));
  });
  ecritures.set(nom, suite);
  return suite;
}

// Version des données servies à la page : elle change à chaque modification visible (sert d'ETag).
let version = 0;
const modifie = () => { version++; };

/** Refuse les ports inhabituels et les adresses du réseau local (VEA_RESEAU_PRIVE=1 pour lever la règle). */
async function verifierDestination(url) {
  if (!/^https?:$/.test(url.protocol)) throw new Error('adresse refusée (protocole)');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('adresse refusée (port inhabituel)');
  if (process.env.VEA_RESEAU_PRIVE === '1') return;
  const h = url.hostname.replace(/^\[|\]$/g, '');
  let ips;
  try { ips = net.isIP(h) ? [h] : (await lookup(h, { all: true })).map(x => x.address); }
  catch (e) { throw new Error(e.message, { cause: e }); }
  if (ips.some(adressePrivee)) throw new Error('adresse refusée (réseau local)');
}

async function telecharger(adresse, { page = false } = {}) {
  const signal = AbortSignal.timeout(DELAI);
  const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) VeilleActu/1.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5', 'Accept-Language': 'fr' };
  let url = new URL(adresse), r;
  // Redirections suivies à la main : chaque étape est contrôlée.
  for (let i = 0; ; i++) {
    await verifierDestination(url);
    r = await fetch(url, { signal, headers, redirect: 'manual' });
    const suite = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!suite) break;
    await r.body?.cancel();
    if (i >= REDIRECTIONS) throw new Error('trop de redirections');
    url = new URL(suite, url);
  }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`le site a répondu ${r.status}`); }
  const genre = r.headers.get('content-type') ?? '';
  if (page && /pdf|octet-stream|^(image|video|audio)\//.test(genre)) {
    await r.body?.cancel();
    throw Object.assign(new Error('ce lien mène à un document, pas à une page'), { document: true });
  }
  if (Number(r.headers.get('content-length')) > TAILLE_MAX) { await r.body?.cancel(); throw new Error('page trop lourde'); }
  // Lecture comptée : un site qui n'annonce pas sa taille ne doit pas saturer la mémoire.
  const morceaux = [];
  let total = 0;
  for await (const m of r.body ?? []) {
    total += m.length;
    if (total > TAILLE_MAX) throw new Error('page trop lourde'); // la sortie de la boucle ferme le flux
    morceaux.push(m);
  }
  const octets = Buffer.concat(morceaux);
  const tete = new TextDecoder('latin1').decode(octets.subarray(0, 3000));
  const jeu = /charset=["']?([\w-]+)/i.exec(genre)?.[1] ?? /(?:encoding|charset)=["']?([\w-]+)/i.exec(tete)?.[1] ?? 'utf-8';
  let contenu;
  try { contenu = new TextDecoder(jeu).decode(octets); } catch { contenu = new TextDecoder('utf-8').decode(octets); } // jeu de caractères inconnu
  return { contenu, base: url.href };
}

/** Lecture demandée par l'utilisateur : un second essai si la connexion a échoué. */
const telechargerAvecReprise = (url, o) => telecharger(url, o).catch(e => {
  if (!e.cause?.code || /CERT|SIGNATURE|ENOTFOUND/.test(e.cause.code)) throw e;
  return telecharger(url, o);
});

function expliquer(e) {
  if (/répondu 40[13]$/.test(e.message)) return 'le site refuse la lecture automatique';
  if (e.name === 'TimeoutError') return `pas de réponse en ${DELAI / 1000} s`;
  const code = e.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'site introuvable (connexion Internet ?)';
  if (/CERT|SIGNATURE/.test(code ?? '')) return `certificat de sécurité invalide (${code})`;
  if (/TIMEOUT|ETIMEDOUT/.test(code ?? '')) return 'le site ne répond pas';
  if (/ECONNRESET|SOCKET|ECONNREFUSED/.test(code ?? '')) return 'connexion interrompue par le site';
  return code ?? e.message;
}

async function lireSource(s) {
  const annee = Number(jourLocal(Date.now()).slice(0, 4));
  const urls = [s.url].flat().map(u => u.replace('{annee}', annee).replace('{annee-1}', annee - 1));
  const lus = await Promise.allSettled(urls.map(async u => {
    const { contenu, base } = await telecharger(u);
    const trouves = lire(s.type, contenu, base);
    const blocage = !trouves.length && diagnostiquer(s.type, contenu);
    if (blocage) throw new Error(blocage);
    return trouves;
  }));
  const echec = lus.find(l => l.status === 'rejected');
  if (lus.every(l => l.status === 'rejected')) throw echec.reason;

  const filtre = s.inclure && new RegExp(s.inclure, 'i');
  const maintenant = Date.now();
  const valides = [];
  for (const a of lus.flatMap(l => l.value ?? [])) {
    const d = a.titre && a.lien && lireDate(a.date, s);
    if (!d) continue;
    if (filtre && !filtre.test([a.titre, a.resume, ...a.etiquettes].join(' '))) { valides.push(null); continue; }
    const cle = cleLien(a.lien);
    let ts = d.ts;
    // Date future (décalage horaire, publication programmée) : on retient le moment où on l'a vu.
    if (ts > maintenant) ts = Math.min(articles.get(`${s.rubrique}:${cle}`)?.ts ?? maintenant, maintenant);
    valides.push({ cle: `${s.rubrique}:${cle}`, source: s.id, rubrique: s.rubrique, theme: classer(s, a.titre, a.etiquettes),
      ...soigner(a), langue: langue(`${a.titre} ${a.resume}`), lien: a.lien, image: a.image, ts, jourSeul: d.jourSeul });
  }
  // Un flux vide est presque toujours une page qui a changé : on le signale au lieu de se taire.
  if (!valides.length) throw echec?.reason ?? new Error('aucun article lisible (le format du site a peut-être changé)');
  return valides.filter(Boolean).sort((x, y) => y.ts - x.ts).slice(0, MAX_PAR_SOURCE);
}

function actualiser() {
  if (enCours || Date.now() - debut < REPOS) return enCours;
  debut = Date.now();
  modifie();
  return enCours = (async () => {
    const file = [...sources];
    await Promise.all(Array.from({ length: SIMULTANES }, async () => {
      for (let s; (s = file.shift());) {
        const etat = etats.get(s.id);
        try {
          const lus = await lireSource(s);
          for (const a of lus) {
            const ancien = articles.get(a.cle);
            // Même article dans deux flux : la source citée en premier dans sources.json l'emporte.
            if (ancien && rang.get(ancien.source) < rang.get(a.source)) continue;
            articles.set(a.cle, { ...a, image: a.image ?? ancien?.image ?? null, imageCherchee: ancien?.imageCherchee, vu: ancien?.vu ?? Date.now() });
          }
          Object.assign(etat, { ok: true, erreur: null, dernier: lus[0]?.ts ?? null });
          modifie();
        } catch (e) {
          Object.assign(etat, { ok: false, erreur: expliquer(e) });
          console.warn(`  ! ${s.nom} : ${etat.erreur}`);
          modifie();
        }
      }
    }));
    const limite = Date.now() - CONSERVATION;
    for (const [k, a] of articles) if (a.ts < limite) articles.delete(k);
    for (const [k, p] of pages) if (Date.now() - p.le >= PAGE_VALABLE) oublierPage(k); // pages lues périmées
    maj = Date.now();
    const ok = [...etats.values()].filter(e => e.ok).length;
    console.log(`${new Date(maj).toLocaleTimeString('fr-FR', { timeZone: FUSEAU })}  ${articles.size} articles, ${ok}/${sources.length} sources à jour`);
    await archiver();
    completerImages(); // en arrière-plan, sans retenir l'affichage
  })().finally(() => { enCours = null; modifie(); });
}

const archiver = () => enregistrer('articles', { maj, articles: [...articles.values()] })
  .catch(e => console.warn('Archive locale non enregistrée :', e.message));

let imagesEnCours = false;
/** Cherche l'image de partage des articles récents dont le flux n'en donne pas. Un seul essai par article. */
async function completerImages() {
  if (imagesEnCours) return;
  imagesEnCours = true;
  try {
    const sans = new Set(sources.filter(s => s.sansImage).map(s => s.id));
    const file = [...articles.values()].filter(a => !a.image && !a.imageCherchee && !sans.has(a.source))
      .sort((a, b) => b.ts - a.ts).slice(0, IMAGES_PAR_TOUR);
    if (!file.length) return;
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let a; (a = file.shift());) {
        let image = null;
        try { const { contenu, base } = await telecharger(a.lien, { page: true }); image = imageDePage(contenu, base); }
        catch { /* pas d'image : l'article reste lisible sans */ }
        const actuel = articles.get(a.cle);
        if (actuel) Object.assign(actuel, { image: actuel.image ?? image, imageCherchee: true });
      }
    }));
    maj = Date.now();
    modifie();
    await archiver();
  } finally { imagesEnCours = false; }
}

/** Une image reprise par plusieurs articles d'une même source est un visuel par défaut : on ne la montre pas. */
function sansVisuelsRepetes(liste) {
  const compte = new Map();
  for (const a of liste) if (a.image) compte.set(a.source + a.image, (compte.get(a.source + a.image) ?? 0) + 1);
  return liste.map(({ imageCherchee, ...a }) => a.image && compte.get(a.source + a.image) > 2 ? { ...a, image: null } : a);
}

// ---------------------------------------------------------------- lecture d'un article

const pages = new Map();     // pages lues, en mémoire seulement
const lectures = new Map();  // lectures en cours : un clic rejoint celle qui a commencé d'avance
const refus = new Set();     // sources qui refusent la lecture : inutile de les solliciter d'avance
let poids = 0;
const trouver = cle => articles.get(cle) ?? perso.favoris.find(a => a.cle === cle);

function oublierPage(cle) {
  poids -= pages.get(cle)?.page.html.length ?? 0;
  pages.delete(cle);
}

function lirePage(a) {
  const garde = pages.get(a.cle);
  if (garde && Date.now() - garde.le < PAGE_VALABLE) return Promise.resolve(garde.page);
  if (!lectures.has(a.cle)) lectures.set(a.cle, telechargerPage(a).then(page => {
    refus.delete(a.source);
    oublierPage(a.cle);
    pages.set(a.cle, { page, le: Date.now() });
    poids += page.html.length;
    while (poids > MEMOIRE_PAGES && pages.size > 1) oublierPage(pages.keys().next().value);
    return page;
  }).catch(e => {
    if (/répondu 40[13]$/.test(e.message)) refus.add(a.source);
    throw e;
  }).finally(() => lectures.delete(a.cle)));
  return lectures.get(a.cle);
}

let aPreparer = [], preparateurs = 0;
/** Lit d'avance les articles que l'utilisateur a sous les yeux. Une nouvelle liste remplace l'ancienne. */
function preparer(cles, urgent) {
  const liste = cles.map(trouver).filter(a => a && !refus.has(a.source));
  if (urgent) { for (const a of liste.slice(0, 3)) lirePage(a).catch(() => {}); return; } // l'erreur sera montrée au clic
  aPreparer = liste;
  while (preparateurs < PREPARATIONS && aPreparer.length) {
    preparateurs++;
    (async () => {
      for (let a; (a = aPreparer.shift());) if (!refus.has(a.source)) await lirePage(a).catch(() => {});
    })().finally(() => { preparateurs--; });
  }
}

async function telechargerPage(a) {
  let page;
  // Le site de la Commission fabrique ses pages en JavaScript : on lit le texte dans son API publique.
  const com = /presscorner\/detail\/([a-z]{2})\/([a-z]+)_(\d+)_(\d+)/i.exec(a.lien);
  if (com) {
    const { contenu } = await telechargerAvecReprise(`https://ec.europa.eu/commission/presscorner/api/documents?reference=${com[2].toUpperCase()}/${com[3]}/${com[4]}&language=fr`);
    page = { html: `<main>${JSON.parse(contenu).docuLanguageResource?.htmlContent ?? ''}</main>`, base: a.lien };
  } else {
    const { contenu, base } = await telechargerAvecReprise(a.lien, { page: true });
    page = { html: contenu, base };
  }
  return page;
}

async function modifierPerso(m) {
  if (typeof m.ajouter === 'string') {
    const a = trouver(m.ajouter);
    if (!a) return false;
    if (!perso.favoris.some(f => f.cle === a.cle)) perso.favoris.push(a);
  } else if (typeof m.retirer === 'string') perso.favoris = perso.favoris.filter(f => f.cle !== m.retirer);
  else if (Array.isArray(m.mots)) {
    const vus = new Map(); // « Cyclone » et « cyclone » sont le même mot
    for (const x of m.mots.map(x => String(x).trim().slice(0, 60)).filter(Boolean)) {
      const k = x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (!vus.has(k)) vus.set(k, x);
    }
    perso.mots = [...vus.values()].slice(0, 50);
  }
  else return false;
  modifie();
  await enregistrer('perso', perso);
  return true;
}

async function corpsJson(req) {
  let t = '';
  req.setEncoding('utf8'); // sans cela, un caractère accentué coupé entre deux morceaux serait abîmé
  for await (const morceau of req) if ((t += morceau).length > 20_000) throw Object.assign(new Error('requête trop longue'), { statut: 413 });
  try { return JSON.parse(t); } catch { throw Object.assign(new Error('JSON invalide'), { statut: 400 }); }
}

const FICHIERS = { '/': ['index.html', 'text/html'], '/logo.svg': ['logo.svg', 'image/svg+xml'], '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'], '/lecture.js': ['lecture.js', 'text/javascript'], '/theme.js': ['theme.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'], '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  ...Object.fromEntries(['icone-192.png', 'icone-512.png', 'icone-masquable.png', 'icone-apple.png'].map(f => [`/${f}`, [f, 'image/png']])) };
const demarrage = Date.now().toString(36);
let reponse = { version: -1 }; // dernière réponse /api/articles fabriquée
// Hôtes acceptés dans l'en-tête Host. En conteneur derrière un proxy : HOTES_AUTORISES=vea.exemple.fr (séparés par des virgules).
const HOTES = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, ...(process.env.HOTES_AUTORISES ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean)]);

const serveur = createServer(async (req, res) => {
  const envoyer = (code, type, corps, extra = {}) => {
    res.writeHead(code, { 'Content-Type': type === 'image/png' ? type : `${type}; charset=utf-8`, 'Cache-Control': 'no-store', ...extra, 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https:; manifest-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'self'", 'Referrer-Policy': 'no-referrer' });
    res.end(corps);
  };
  try {
    // Un autre site ne doit pas pouvoir se faire passer pour cette page.
    if (!HOTES.has(req.headers.host?.toLowerCase())) return envoyer(403, 'text/plain', 'Hôte refusé');
    const { pathname: chemin, searchParams } = new URL(req.url, ADRESSE);
    if (req.method === 'POST' && chemin === '/api/actualiser') { actualiser(); return envoyer(202, 'application/json', '{}'); }
    if (req.method === 'PUT' && chemin === '/api/perso') {
      const ok = await modifierPerso(await corpsJson(req));
      return envoyer(ok ? 200 : 400, 'application/json', JSON.stringify(perso));
    }
    if (req.method === 'PUT' && chemin === '/api/preparer') {
      const { cles, urgent } = await corpsJson(req);
      if (!Array.isArray(cles)) return envoyer(400, 'application/json', '{}');
      preparer(cles.slice(0, 30), urgent === true);
      return envoyer(202, 'application/json', '{}');
    }
    if (req.method !== 'GET') return envoyer(405, 'text/plain', 'Méthode refusée');
    if (chemin === '/api/lecture') {
      const a = trouver(searchParams.get('cle'));
      if (!a) return envoyer(404, 'application/json', JSON.stringify({ erreur: 'article inconnu' }));
      try { return envoyer(200, 'application/json', JSON.stringify({ ...await lirePage(a), corps: sources.find(s => s.id === a.source)?.corps ?? null })); }
      catch (e) { return envoyer(502, 'application/json', JSON.stringify({ erreur: expliquer(e), document: !!e.document })); }
    }
    if (chemin === '/api/articles') {
      // Le corps (toute l'archive) n'est refabriqué que si les données ont changé ; sinon 304.
      if (reponse.version !== version) {
        const v = version;
        const corps = JSON.stringify({
          application: 'vea', perso, maj, enCours: !!enCours, fuseau: FUSEAU, rubriques: RUBRIQUES, themes: THEMES,
          sources: sources.map(({ id, nom, rubrique, officiel, site, url }) => ({ id, nom, rubrique, officiel, site: site ?? new URL([url].flat()[0]).origin, ...etats.get(id) })),
          articles: sansVisuelsRepetes([...articles.values()]).sort((a, b) => b.ts - a.ts || b.vu - a.vu),
        });
        reponse = { version: v, etag: `"${demarrage}-${v}"`, corps, gz: await gzipper(corps) };
      }
      const entetes = { ETag: reponse.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
      if (req.headers['if-none-match'] === reponse.etag) return envoyer(304, 'application/json', undefined, entetes);
      if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) return envoyer(200, 'application/json', reponse.gz, { ...entetes, 'Content-Encoding': 'gzip' });
      return envoyer(200, 'application/json', reponse.corps, entetes);
    }
    const f = FICHIERS[chemin];
    if (!f) return envoyer(404, 'text/plain', 'Introuvable');
    envoyer(200, f[1], await readFile(ici(`./public/${f[0]}`)));
  } catch (e) {
    if (e.statut) return envoyer(e.statut, 'text/plain', e.message);
    console.error(e); envoyer(500, 'text/plain', 'Erreur interne');
  }
});

const ouvrir = () => { if (process.argv.includes('--ouvrir')) exec(`start "" "${ADRESSE}"`); };

serveur.on('error', async e => {
  if (e.code !== 'EADDRINUSE') throw e;
  const deja = await fetch(`${ADRESSE}/api/articles`).then(r => r.json()).then(j => j.application === 'vea', () => false);
  if (deja) { console.log("Ve'a tourne déjà."); ouvrir(); process.exit(0); }
  console.error(`Le port ${PORT} est occupé par un autre programme. Choisissez-en un autre avec la variable PORT.`);
  process.exit(1);
});
serveur.listen(PORT, process.env.HOTE || '127.0.0.1', () => {
  console.log(`Ve'a est ouvert sur ${ADRESSE}\nLaissez cette fenêtre ouverte. Fermez-la pour arrêter.\n`);
  actualiser();
  setInterval(actualiser, INTERVALLE);
  ouvrir();
});
