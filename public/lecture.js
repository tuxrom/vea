// Extrait le texte d'une page d'article. La page est analysée sans être exécutée (DOMParser),
// puis reconstruite avec une liste fermée de balises : rien du code d'origine n'est repris.

const INUTILES = 'script,style,noscript,template,svg,form,button,input,select,nav,footer,aside,iframe,video,audio,dialog,object,embed,[hidden],[aria-hidden="true"],[role="navigation"],[role="dialog"],[role="complementary"]';
const PARASITES = /(^|[\s_-])(shar(e|ing)|partag\w*|social\w*|newsletter\w*|related|recommend\w*|cookies?|consent|breadcrumbs?|ariane|comments?|sidebar|advert\w*|ads?|promo|outbrain|taboola|tags?|pagination|pager|a-lire|lire-aussi|read-more|toolbar|skip|sr-only|visually-hidden|fr-sr-only|screen-reader-text|sommaire|toc|fr-summary|publication-after-title-elements)(?=$|[\s_-])/i;
const LIGNES_PARASITES = /^(lire aussi|à lire aussi|lire également|voir aussi|partager|imprimer|publicité|copier le lien|read more|share|retour|retrouvez[- ]nous en téléchargeant)\b.{0,140}$|^(facebook|twitter|linkedin|whatsapp|x|e-?mail)$|^envoyer à un ami\b/i;
const BLOCS = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY DD DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN OL P PRE SECTION TABLE TBODY TD TH THEAD TR UL DETAILS SUMMARY'.split(' '));
const EN_LIGNE = { A: 'a', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', SUP: 'sup', SUB: 'sub', CODE: 'code', MARK: 'mark' };

const net = s => s.replace(/\s+/g, ' ').trim();
const cree = nom => document.createElement(nom);

function adresse(valeur, base) {
  try { const u = new URL(valeur, base); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}

function donneesStructurees(doc) {
  const res = [];
  const visiter = o => {
    if (Array.isArray(o)) o.forEach(visiter);
    else if (o && typeof o === 'object') { res.push(o); if (o['@graph']) visiter(o['@graph']); }
  };
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) try { visiter(JSON.parse(s.textContent)); } catch { /* JSON invalide sur le site */ }
  return res;
}

function nettoyer(doc) {
  doc.querySelectorAll(INUTILES).forEach(e => e.remove());
  const total = doc.body.textContent.length;
  for (const e of [...doc.body.querySelectorAll('[class],[id]')]) {
    if (EN_LIGNE[e.tagName] && e.closest('p,li')) continue; // un mot de la phrase, même si sa classe s'appelle « tag »
    const nom = `${e.getAttribute('class') ?? ''} ${e.id}`;
    if (e.isConnected && PARASITES.test(nom) && e.textContent.length < total * 0.35) e.remove();
  }
}

/** Le bloc qui porte le plus de vrai texte, en écartant les listes de liens. */
function trouverCorps(doc) {
  const points = new Map();
  const ajouter = (e, n) => { if (e && e !== doc.documentElement) points.set(e, (points.get(e) ?? 0) + n); };
  const directs = new Map();
  const parcours = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let t; (t = parcours.nextNode());) {
    const n = net(t.data).length;
    if (!n) continue;
    let e = t.parentElement, lien = false;
    while (e && !BLOCS.has(e.tagName)) { lien ||= e.tagName === 'A'; e = e.parentElement; }
    if (e && !lien) directs.set(e, (directs.get(e) ?? 0) + n);
  }
  for (const [e, n] of directs) {
    if (n < 40) continue;
    const p = e.parentElement;
    if (/^(P|LI|BLOCKQUOTE|PRE|TD|H\d)$/.test(e.tagName)) { ajouter(p, n); ajouter(p?.parentElement, n * 0.7); ajouter(p?.parentElement?.parentElement, n * 0.4); }
    else { ajouter(e, n); ajouter(p, n * 0.7); ajouter(p?.parentElement, n * 0.4); }
  }
  let mieux = null, max = 0;
  for (const [e, n] of points) {
    const total = net(e.textContent).length || 1;
    const liens = [...e.querySelectorAll('a')].reduce((s, a) => s + net(a.textContent).length, 0);
    const score = n * (1 - liens / total);
    if (score > max) { max = score; mieux = e; }
  }
  // Un article peut être découpé en plusieurs sections sœurs : on remonte tant que le parent apporte surtout du texte.
  while (mieux?.parentElement && mieux.parentElement !== doc.body) {
    const p = mieux.parentElement;
    const gain = (points.get(p) ?? 0) - max * 0.7;
    if (gain < max * 0.25) break;
    max = Math.max(max, points.get(p)); mieux = p;
  }
  return mieux;
}

function reconstruire(racine, base, titre) {
  const dest = cree('div');
  const vues = new Set();
  const titreNet = net(titre).toLowerCase();

  const image = (img, ou, legende) => {
    const src = [img.getAttribute('data-src'), img.getAttribute('data-lazy-src'), img.getAttribute('data-original'), img.getAttribute('src'),
      (img.getAttribute('srcset') ?? img.getAttribute('data-srcset') ?? '').split(/,\s/).pop().trim().split(' ')[0]].find(s => s && !s.startsWith('data:'));
    const lien = src && adresse(src, base)?.replace(/^http:/, 'https:');
    if (!lien || /\.(svg|gif)(\?|$)|logo|pixel|emoji|avatar|picto|icon/i.test(lien) || Number(img.getAttribute('width') ?? 999) < 120) return;
    const nom = new URL(lien).pathname.split('/').pop();
    if (vues.has(nom)) return;
    vues.add(nom);
    const f = cree('figure'), i = cree('img');
    Object.assign(i, { src: lien, alt: img.getAttribute('alt') ?? '', loading: 'lazy', referrerPolicy: 'no-referrer' });
    i.onerror = () => f.remove();
    f.append(i);
    const l = net(legende ?? '');
    if (l) { const c = cree('figcaption'); c.textContent = l; f.append(c); }
    ou.append(f);
  };

  const enLigne = (noeud, ou) => {
    for (const n of noeud.childNodes) {
      if (n.nodeType === 3) ou.append(n.data.replace(/\s+/g, ' '));
      else if (n.nodeType !== 1) continue;
      else if (n.tagName === 'BR') ou.append(cree('br'));
      else if (EN_LIGNE[n.tagName]) {
        const href = n.tagName === 'A' && n.hasAttribute('href') ? adresse(n.getAttribute('href'), base) : null;
        if (n.tagName === 'A' && !href) { enLigne(n, ou); continue; }
        const e = cree(EN_LIGNE[n.tagName]);
        if (href) Object.assign(e, { href, target: '_blank', rel: 'noopener noreferrer' });
        enLigne(n, e);
        if (e.textContent) ou.append(e);
      } else enLigne(n, ou);
    }
  };

  const enBloc = (noeud, ou) => {
    let p = null;
    const clore = () => { if (p) { while (p.lastChild?.nodeName === 'BR') p.lastChild.remove(); if (net(p.textContent)) ou.append(p); } p = null; };
    for (const n of noeud.childNodes) {
      if (n.nodeType === 3 && !n.data.trim() && p?.lastChild?.nodeName === 'BR') continue;
      if (n.nodeType === 3) { if (p || n.data.trim()) (p ??= cree('p')).append(n.data.replace(/\s+/g, ' ')); continue; }
      if (n.nodeType !== 1) continue;
      const nom = n.tagName;
      if (nom === 'BR') { if (p?.lastChild?.nodeName === 'BR') clore(); else p?.append(cree('br')); continue; }
      const contient = n.querySelector('img,p,div,ul,ol,table,h1,h2,h3,h4,blockquote,figure,section');
      if (!BLOCS.has(nom) && nom !== 'IMG' && nom !== 'PICTURE' && !contient) {
        const boite = cree('p'), copie = document.createDocumentFragment();
        boite.append(n.cloneNode(true)); enLigne(boite, copie);
        (p ??= cree('p')).append(copie);
        continue;
      }
      clore();
      if (/^H[1-6]$/.test(nom)) {
        const t = net(n.textContent);
        if (t && t.toLowerCase() !== titreNet) { const h = cree(nom <= 'H2' ? 'h2' : 'h3'); h.textContent = t; ou.append(h); }
      } else if (nom === 'UL' || nom === 'OL') {
        const l = cree(nom.toLowerCase());
        for (const li of n.children) { const e = cree('li'); if (li.querySelector('ul,ol,p,div,img')) enBloc(li, e); else enLigne(li, e); if (net(e.textContent) || e.querySelector('img')) l.append(e); }
        const texte = net(l.textContent).length, liens = [...l.querySelectorAll('a')].reduce((s, a) => s + net(a.textContent).length, 0);
        if (l.childElementCount && !(l.childElementCount > 3 && liens > texte * 0.9 && ou === dest && !/:$/.test(net(ou.lastChild?.textContent ?? '')))) ou.append(l);
      } else if (nom === 'BLOCKQUOTE') { const b = cree('blockquote'); enBloc(n, b); if (net(b.textContent)) ou.append(b); }
      else if (nom === 'PRE') { const e = cree('pre'); e.textContent = n.textContent; ou.append(e); }
      else if (nom === 'IMG') image(n, ou);
      else if (nom === 'FIGURE' && n.querySelector('img')) image(n.querySelector('img'), ou, n.querySelector('figcaption')?.textContent);
      else if (nom === 'TABLE' && !n.querySelector('table,h2,h3,figure') && n.rows.length > 1) {
        const boite = cree('div'), t = cree('table');
        boite.className = 'tableau';
        for (const r of n.rows) { const tr = cree('tr'); for (const c of r.cells) { const e = cree(c.tagName === 'TH' ? 'th' : 'td'); e.colSpan = c.colSpan; e.rowSpan = c.rowSpan; enLigne(c, e); tr.append(e); } t.append(tr); }
        boite.append(t); ou.append(boite);
      } else enBloc(n, ou);
    }
    clore();
  };

  if (racine.tagName === 'P') { const boite = racine.ownerDocument.createElement('div'); racine.replaceWith(boite); boite.append(racine); racine = boite; }
  enBloc(racine, dest);
  for (const e of dest.querySelectorAll('p,li,h2,h3')) if (LIGNES_PARASITES.test(net(e.textContent))) e.remove();
  for (const e of dest.querySelectorAll('ul,ol')) if (!e.childElementCount) e.remove();
  while (/^H\d$/.test(dest.lastElementChild?.tagName ?? '')) dest.lastElementChild.remove(); // titre sans suite
  return dest;
}

/** -> { contenu: <div>, longueur, abonnes, controle } ; longueur vaut 0 sans texte ; controle : la page demande une vérification humaine. */
export function extraire({ html, base, corps }, titre) {
  // Styles et scripts intégrés : de toute façon jamais repris, on les ôte pour ne pas saturer la console d'avertissements.
  const doc = new DOMParser().parseFromString(html.replace(/<style\b[\s\S]*?<\/style>|<style\b[^>]*>/gi, '').replace(/([\s"'])(?:style|on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '$1'), 'text/html');
  const infos = donneesStructurees(doc);
  const abonnes = infos.some(o => /article/i.test(o['@type']) && /^false$/i.test(String(o.isAccessibleForFree)));
  const choisis = corps ? [...doc.querySelectorAll(corps)].filter(e => net(e.textContent)) : [];
  let racine;
  if (choisis.length) {
    racine = doc.createElement('div');
    racine.append(...choisis.filter(e => !choisis.some(x => x !== e && x.contains(e))));
    doc.body.replaceChildren(racine);
    nettoyer(doc);
  } else { nettoyer(doc); racine = trouverCorps(doc); }
  let contenu = racine ? reconstruire(racine, base, titre) : cree('div');
  let longueur = net(contenu.textContent).length;
  if (longueur < 250 && !abonnes) { // texte absent de la page mais fourni dans ses données structurées
    const texte = infos.find(o => typeof o.articleBody === 'string' && o.articleBody.length > longueur)?.articleBody;
    if (texte) {
      contenu = cree('div');
      const brut = new DOMParser().parseFromString(texte.replace(/\n+/g, '<br><br>'), 'text/html');
      nettoyer(brut);
      contenu = reconstruire(brut.body, base, titre);
      longueur = net(contenu.textContent).length;
    }
  }
  const controle = longueur < 600 && /vérification de sécurité|captcha|just a moment|enable javascript|navigateur web est obsolète/i.test(contenu.textContent);
  return controle ? { contenu: cree('div'), longueur: 0, abonnes, controle } : { contenu, longueur, abonnes };
}
