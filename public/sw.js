// Permet d'installer Ve’a et de la lire hors connexion. Le réseau passe toujours en premier :
// une nouvelle version du site s'affiche donc sans attendre, la copie locale ne sert qu'en secours.
const COQUE = 'vea-coque-1', DONNEES = 'vea-donnees-1', LECTURES = 'vea-lectures-1';
const FICHIERS = ['/', '/style.css', '/app.js', '/lecture.js', '/theme.js', '/logo.svg', '/manifest.webmanifest', '/icone-192.png'];
const PATIENCE = 6000;       // au-delà, sur un réseau trop faible, on montre la copie
const MAX_LECTURES = 40;     // articles ouverts gardés pour la lecture hors connexion

self.addEventListener('install', e => {
  e.waitUntil(caches.open(COQUE).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  const gardes = [COQUE, DONNEES, LECTURES];
  e.waitUntil(caches.keys().then(noms => Promise.all(noms.filter(n => n.startsWith('vea-') && !gardes.includes(n)).map(n => caches.delete(n)))).then(() => self.clients.claim()));
});

/** Réseau d'abord ; la copie si le réseau échoue, tarde trop, ou si le serveur est en erreur. */
async function reseauDAbord(e, nomCache, cle) {
  const cache = await caches.open(nomCache);
  const reseau = fetch(e.request).then(async r => {
    if (r.status >= 500) throw r;
    if (r.ok && !r.redirected) {
      const etag = r.headers.get('etag'), ancienne = etag && await cache.match(cle);
      if (!ancienne || ancienne.headers.get('etag') !== etag) await cache.put(cle, r.clone()).catch(() => {}); // stockage plein : tant pis pour la copie
    }
    return r;
  });
  e.waitUntil(reseau.catch(() => {}));
  const copie = async () => {
    const r = await cache.match(cle);
    if (!r) return null;
    const entetes = new Headers(r.headers);
    for (const h of ['content-encoding', 'content-length']) entetes.delete(h); // le corps gardé est déjà décompressé
    entetes.set('X-Vea-Copie', '1'); // la page prévient que ces données ne sont pas fraîches
    return new Response(r.body, { status: 200, headers: entetes });
  };
  let minuteur;
  const attente = new Promise(ok => { minuteur = setTimeout(async () => { const c = await copie(); if (c) ok(c); }, PATIENCE); });
  try { return await Promise.race([reseau, attente]); }
  catch (err) { return await copie() ?? (err instanceof Response ? err : Response.error()); }
  finally { clearTimeout(minuteur); }
}

/** Un article ouvert reste lisible hors connexion. */
async function lecture(e) {
  const cache = await caches.open(LECTURES);
  try {
    const r = await fetch(e.request);
    if (r.ok) {
      const copie = r.clone();
      e.waitUntil((async () => {
        await cache.delete(e.request);
        await cache.put(e.request, copie);
        const cles = await cache.keys();
        await Promise.all(cles.slice(0, Math.max(0, cles.length - MAX_LECTURES)).map(k => cache.delete(k)));
      })().catch(() => {}));
    }
    return r;
  } catch {
    return await cache.match(e.request)
      ?? new Response(JSON.stringify({ erreur: 'pas de connexion, et cet article n’avait pas été ouvert avant' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // enregistrements et images : directement au réseau
  if (e.request.mode === 'navigate') { if (url.pathname === '/') e.respondWith(reseauDAbord(e, COQUE, '/')); }
  else if (url.pathname === '/api/articles') e.respondWith(reseauDAbord(e, DONNEES, url.pathname));
  else if (url.pathname === '/api/lecture') e.respondWith(lecture(e));
  else if (FICHIERS.includes(url.pathname)) e.respondWith(reseauDAbord(e, COQUE, url.pathname));
});
