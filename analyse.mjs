// Lecture des flux RSS/Atom et des pages officielles sans flux.
// Le contenu reçu n'est pas fiable : tout est ramené à du texte brut ici.

export const FUSEAU = 'Pacific/Tahiti';

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
  agrave: 'à', acirc: 'â', ccedil: 'ç', icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', ucirc: 'û', uuml: 'ü',
  Eacute: 'É', Egrave: 'È', Ecirc: 'Ê', Agrave: 'À', Acirc: 'Â', Ccedil: 'Ç', Icirc: 'Î', Ocirc: 'Ô', oelig: 'œ', OElig: 'Œ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', euro: '€', deg: '°', middot: '·', bull: '•' };

export function decoder(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (tout, code) => {
    if (code[0] !== '#') return ENTITES[code] ?? tout;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}

/** Retire la couche XML : CDATA tel quel, le reste décodé une fois. */
function valeurXml(s) {
  return s.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map(p => p.startsWith('<![CDATA[') ? p.slice(9, -3) : decoder(p)).join('');
}

/** HTML -> texte simple sur une ligne. */
export function texte(html) {
  return decoder(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

export function abreger(s, max = 260) {
  if (s.length <= max) return s;
  return s.slice(0, max).replace(/\s+\S*$/, '').replace(/[\s,;:.–-]+$/, '') + '…';
}

function balise(bloc, ...noms) {
  for (const nom of noms) {
    const m = new RegExp(`<${nom}(?:\\s[^>]*)?>([\\s\\S]*?)</${nom}>`, 'i').exec(bloc);
    if (m && m[1].trim()) return valeurXml(m[1]).trim();
  }
  return '';
}

export function lienAbsolu(href, base) {
  try {
    const u = new URL(decoder(href.trim()), base);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch { return null; }
}

/** Identité d'un article : son adresse sans ancre ni paramètres de suivi. */
export function cleLien(lien) {
  const u = new URL(lien);
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|xtor|at_|fbclid)/i.test(k)) u.searchParams.delete(k);
  return (u.host.replace(/^www\./, '') + u.pathname.replace(/\/$/, '') + u.search).toLowerCase();
}

// ---------------------------------------------------------------- images

const IMAGE_VIDE = /\b(logo|pixel|spacer|emoji|avatar|favicon|badge|placeholder|meta-facebook|fb-og|card-preview|og-cover)|s\.w\.org|\.(svg|ico|gif)(\?|$)/i;

/** Adresse d'image utilisable (https, pas un logo ni un pixel de suivi), sinon null. */
export function lienImage(src, base) {
  const lien = src && lienAbsolu(src, base)?.replace(/^http:/, 'https:');
  return lien && !IMAGE_VIDE.test(lien) ? lien : null;
}
const attribut = (balise, nom) => new RegExp(`(?<![\\w-])${nom}\\s*=\\s*["']([^"']+)`, 'i').exec(balise)?.[1];

function imageDuFlux(bloc, base) {
  for (const [b] of bloc.matchAll(/<(?:enclosure|media:content|media:thumbnail)\b[^>]*>/gi)) {
    const url = attribut(b, 'url'), genre = attribut(b, 'type') ?? attribut(b, 'medium') ?? '';
    if (url && (genre.startsWith('image') || (!genre && (/^<media:thumbnail/i.test(b) || /\.(jpe?g|png|webp|avif)/i.test(url))))) {
      const lien = lienImage(url, base);
      if (lien) return lien;
    }
  }
  const html = balise(bloc, 'description') + balise(bloc, 'content:encoded');
  for (const [b] of html.matchAll(/<img\b[^>]*>/gi)) {
    const lien = Number(attribut(b, 'width') ?? 999) > 80 && lienImage(attribut(b, 'src'), base);
    if (lien) return lien;
  }
  return null;
}

/** Image de partage déclarée par la page d'un article. */
export function imageDePage(html, base) {
  for (const [b] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (/(?:property|name)\s*=\s*["'](?:og:image|twitter:image)["']/i.test(b)) {
      const lien = lienImage(/\bcontent\s*=\s*"([^"]+)"/i.exec(b)?.[1] ?? attribut(b, 'content'), base);
      if (lien) return lien;
    }
  }
  return null;
}

// ---------------------------------------------------------------- dates

const MOIS = { jan: 1, fev: 2, mar: 3, avr: 4, mai: 5, juin: 6, juil: 7, aou: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export const sansAccent = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const p2 = n => String(n).padStart(2, '0');

const formats = new Map();
/** Date et heure murales d'un instant dans un fuseau. */
function mural(ts, fuseau) {
  if (!formats.has(fuseau)) formats.set(fuseau, new Intl.DateTimeFormat('en-CA', { timeZone: fuseau, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const o = Object.fromEntries(formats.get(fuseau).formatToParts(ts).map(p => [p.type, p.value]));
  return { jour: `${o.year}-${o.month}-${o.day}`, heure: `${o.hour}:${o.minute}:${o.second}` };
}

export const jourLocal = ts => mural(ts, FUSEAU).jour;

function instant(jour, heure, fuseau) {
  const utc = Date.parse(`${jour}T${heure}Z`);
  // Date.parse accepte « 31 février » et le range au mois suivant : on exige que le jour relu soit identique.
  if (Number.isNaN(utc) || new Date(utc).toISOString().slice(0, 10) !== jour) return NaN;
  let ts = utc;
  for (let i = 0; i < 2; i++) { // deux passes pour les changements d'heure
    const m = mural(ts, fuseau);
    ts += utc - Date.parse(`${m.jour}T${m.heure}Z`);
  }
  return ts;
}

/**
 * Renvoie { ts, jourSeul } ou null. Quand la source ne donne que le jour,
 * l'article est placé au début de ce jour à Tahiti, pour garder la bonne date à l'écran.
 */
export function lireDate(brut, { fuseau = 'Europe/Paris', jourSeul = false } = {}) {
  const s = brut.trim();
  const unJour = j => { const ts = instant(j, '00:00:00', FUSEAU); return Number.isNaN(ts) ? null : { ts, jourSeul: true }; };
  let m;
  if ((m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) return unJour(`${m[3]}-${p2(m[2])}-${p2(m[1])}`);
  if ((m = /(\d{1,2})(?:er)?[\s-]+([a-z]+)\.?[\s-]+(\d{4})$/.exec(sansAccent(s)))) {
    const cle = Object.keys(MOIS).find(k => m[2].startsWith(k));
    if (cle) return unJour(`${m[3]}-${p2(MOIS[cle])}-${p2(m[1])}`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return unJour(s);
  if ((m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/.exec(s))) {
    const ts = instant(m[1], m[2] + (m[3] ?? ':00'), fuseau);
    return Number.isNaN(ts) ? null : { ts, jourSeul: false };
  }
  const ts = Date.parse(s);
  if (Number.isNaN(ts)) return null;
  if (/00:00:00 (\+0000|GMT|Z)$/.test(s)) return unJour(mural(ts, 'UTC').jour);
  const chezEux = mural(ts, fuseau);
  if (jourSeul || chezEux.heure === '00:00:00') return unJour(chezEux.jour);
  return { ts, jourSeul: false };
}

// ---------------------------------------------------------------- flux

export function lireFlux(xml, base) {
  const res = [];
  for (const [, , bloc] of xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const atom = [...bloc.matchAll(/<(?:atom:)?link\b([^>]*)>/gi)].map(m => m[1]).filter(a => /href=/i.test(a));
    const alt = atom.find(a => /rel=["']alternate/i.test(a)) ?? atom.find(a => !/rel=/i.test(a));
    const guid = balise(bloc, 'guid', 'id');
    const href = balise(bloc, 'link') || /href=["']([^"']+)/i.exec(alt ?? '')?.[1] || (/^https?:/.test(guid) ? guid : '');
    res.push({
      titre: texte(balise(bloc, 'title')),
      lien: href && lienAbsolu(href, base),
      image: imageDuFlux(bloc, base),
      resume: texte(balise(bloc, 'description', 'summary', 'content:encoded', 'content')),
      date: balise(bloc, 'pubDate', 'published', 'dc:date', 'updated', 'a10:updated'),
      etiquettes: [...bloc.matchAll(/<(category|dc:subject)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].map(m => texte(valeurXml(m[2]))),
    });
  }
  return res;
}

// ---------------------------------------------------------------- pages sans flux

const cherche = (re, s) => texte(re.exec(s)?.[1] ?? '');
const blocs = (html, sep) => html.split(sep).slice(1);
const premiereImage = (b, base) => lienImage(/<img\b[^>]*\bsrc="([^"]+)"/.exec(b)?.[1], base);

const PAGES = {
  'gouvernement-pf'(html, base) {
    const vus = blocs(html, /<div class="actu_item\b/).map(b => ({
      titre: cherche(/<img\b[^>]*\balt="([^"]+)"/, b) || cherche(/actu_title[^>]*>([^<]+)/, b),
      lien: lienAbsolu(/href="(\/fr\/actualites\/[^"]+)"/.exec(b)?.[1] ?? '', base),
      image: premiereImage(b, base), resume: '', date: cherche(/actu_date[^>]*>([^<]+)/, b), etiquettes: [cherche(/actu_categorie[^>]*>([^<]+)/, b)],
    }));
    const cm = /href="(\/fr\/conseils-des-ministres\/seance-du-([a-z0-9-]+))"/.exec(html);
    if (cm) vus.push({ titre: `Conseil des ministres : séance du ${cherche(/Séance du ([^<]+)/, html) || cm[2].replaceAll('-', ' ')}`,
      lien: lienAbsolu(cm[1], base), resume: 'Communiqué du Conseil des ministres de la Polynésie française.', date: cm[2], etiquettes: ['politique'] });
    return vus;
  },
  'haut-commissariat': (html, base) => blocs(html, /<h[2-4] class="fr-card__title">/).map(b => ({
    titre: cherche(/<a\b[^>]*>([\s\S]*?)<\/a>/, b), lien: lienAbsolu(/href="([^"]+)"/.exec(b)?.[1] ?? '', base), image: premiereImage(b, base),
    resume: cherche(/fr-card__desc[^>]*>([\s\S]*?)<\/p>/, b), date: cherche(/Publié le ([\d/]+)/, b), etiquettes: [],
  })),
  diplomatie: (html, base) => blocs(html, /<article\b/).map(b => ({
    titre: cherche(/fr-card__title[^>]*>([\s\S]*?)<\/h\d>/, b), lien: lienAbsolu(/href="([^"]+)"/.exec(b)?.[1] ?? '', base), image: premiereImage(b, base),
    resume: cherche(/fr-card__desc[^>]*>([\s\S]*?)<\/p>/, b),
    date: cherche(/fr-card__detail[^>]*>\s*(\d[^<]+)</, b),
    etiquettes: [...b.matchAll(/fr-tag">([^<]+)</g)].map(m => texte(m[1])),
  })),
  ispf: (html, base) => blocs(html, /<a (?=href="\/actualites\/[^"]+" class="list-group-item)/).map(b => ({
    titre: cherche(/<h2[^>]*>([\s\S]*?)<\/h2>/, b), lien: lienAbsolu(/href="([^"]+)"/.exec(b)?.[1] ?? '', base), image: premiereImage(b, base),
    resume: cherche(/<p[^>]*>([\s\S]*?)<\/p>/, b), date: cherche(/<h3[^>]*>([\s\S]*?)<\/h3>/, b), etiquettes: [],
  })),
};

export const lire = (type, contenu, base) => type ? PAGES[type](contenu, base) : lireFlux(contenu, base);

const ANTI_ROBOT = /_incapsula_|incapsula incident|(?<!re)captcha|just a moment|_cf_chl|datadome|access denied|you are (a )?human|vérification de sécurité|enable javascript/i;
/** Pourquoi une réponse sans article n'en contient pas : contrôle anti-robot, page web à la place du flux, ou null si on ne sait pas. */
export function diagnostiquer(type, contenu) {
  const debut = contenu.slice(0, 5000).replace(/<!--[\s\S]*?-->|<\?xml[^>]*>/g, '').trimStart();
  if (!/^<(!doctype html|html|head)\b/i.test(debut)) return null;
  if (ANTI_ROBOT.test(contenu.slice(0, 50_000))) return 'le site bloque la lecture depuis cet ordinateur ou ce serveur (contrôle anti-robot)';
  return type ? null : 'le site envoie une page web au lieu de son flux (blocage, ou adresse du flux changée)';
}

// ---------------------------------------------------------------- mise au propre

const compter = (s, re) => (s.match(re) ?? []).length;
/** Les flux « français » de l'UE contiennent souvent des textes anglais : on regarde le texte lui-même. */
export function langue(s) {
  const t = ` ${s.toLowerCase()} `;
  return compter(t, /(?<=\s)(the|of|and|to|for|with|by|in|on|its|from|after|is|are)(?=\s)/g)
    > compter(t, /(?<=\s)(le|la|les|de|des|du|et|pour|une|un|en|au|aux|sur|dans|par|à)(?=\s)|(?<=\s)[ldnsc]['’]/g) ? 'en' : 'fr';
}

/** Titre parlant et résumé qui ne répète pas le titre. */
export function soigner({ titre, resume }) {
  if (resume && /^\p{L}+ \d{4}$/u.test(titre)) {
    const fin = resume.indexOf(titre); // « La lettre de l'IEOM - Décembre 2026 - rubriques… »
    return { titre: abreger(fin < 0 ? resume : resume.slice(0, fin + titre.length), 120), resume: '' };
  }
  resume = resume.replace(/\s*(L[’']article .* est apparu en premier sur|The post .* appeared first on) .*$/, ''); // ajout automatique de WordPress
  if (resume.startsWith(titre)) resume = resume.slice(titre.length).replace(/^[\s:.–-]+/, '');
  return { titre, resume: abreger(resume) };
}

// ---------------------------------------------------------------- thèmes

export const THEMES = [
  ['politique', 'Politique'], ['economie', 'Économie'], ['tech', 'SI & technologie'], ['cyber', 'Cybersécurité'],
  ['sante', 'Santé'], ['environnement', 'Environnement & météo'], ['general', 'Général'],
];

// Testés dans l'ordre, sur le titre et les étiquettes, sans accents.
const REGLES = [
  ['cyber', /\b(cyber\w*|piratage\w*|hackers?|hacking|ransomwares?|rancongiciels?|malwares?|phishing|hameconnage|vulnerabilit\w*|failles? (de securite|critiques?|zero)|zero-day|cve-\d+|fuites? de donnees)\b/],
  ['tech', /\b(numerique\w*|digital\w*|informatique\w*|intelligence artificielle|ia|openai|chatgpt|anthropic|logiciels?|software|cloud|data ?centers?|algorithm\w*|technolog\w*|telecoms?|internet|5g|fibre optique|cable sous-marin|semi-conducteurs?|microsoft|google|apple|nvidia|smartphones?|robots?|donnees personnelles|rgpd)\b/],
  ['environnement', /\b(climat(?! des affaires| social| politique)\w*|environnement\w*|meteo\w*|cyclon\w*|orsec|depression (?!post|nerveuse)|tempetes?|ouragans?|typhons?|seismes?|tsunamis?|inondations?|houle|vigilance|biodiversite|pollution|secheresse|canicule|oceans?|corail|coraux|ecolog\w*|incendies?|nature)\b/],
  ['sante', /\b(sante|health|medecins?|medecine|medica\w*|hopita\w*|vaccin\w*|epidemi\w*|pandemi\w*|virus|dengue|chikungunya|leptospirose|maladies?|cancers?|soins|chpf|oms)\b/],
  ['economie', /\b(econom\w*|budget\w*|inflation|prix|emploi\w*|chomage|entreprises?|commerce|commercia\w*|tourisme|touristique\w*|croissance|fiscal\w*|impots?|taxes?|banques?|financ\w*|investisse\w*|industrie\w*|salaires?|salaria\w*|bourse|marche du travail|exportations?|importations?|cost of living)\b/],
  ['politique', /\b(politi\w*|president\w*|ministres?|ministeriel\w*|gouvernement\w*|parlement\w*|senat\w*|senateurs?|deput\w*|assemblee\w*|election\w*|elections|municipales|legislatives|vote\w*|scrutin|projet de loi|loi|diplomat\w*|sommet|traite|sanctions?|guerre|conflits?|cessez-le-feu|frappes?|otan|onu|ukraine|russie|gaza|israel\w*|iran\w*|maire|prefet|haut-commissaire|autonomi\w*|independan\w*|government|minister|prime minister)\b/],
];

export function classer(source, titre, etiquettes) {
  if (source.theme) return source.theme;
  for (const s of [titre, etiquettes.join(' | ')]) {
    const t = sansAccent(s) + (/\bAI\b/.test(s) ? ' ia' : ''); // « AI » en capitales : l'intelligence artificielle, pas « j'ai »
    for (const [theme, re] of REGLES) if (re.test(t)) return theme;
  }
  return source.defaut ?? 'general';
}
