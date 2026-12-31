import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const lire = f => readFile(new URL(`../${f}`, import.meta.url));
const serveur = String(await lire('serveur.mjs')), sw = String(await lire('public/sw.js'));
const servi = chemin => serveur.includes(`'${chemin}'`) || serveur.includes(`'${chemin.slice(1)}'`);

test('fiche d’installation : icônes présentes, servies et à la taille annoncée', async () => {
  const m = JSON.parse(await lire('public/manifest.webmanifest'));
  for (const i of [...m.icons, { src: '/icone-apple.png', sizes: '180x180' }]) {
    const png = await lire(`public${i.src}`);
    assert.equal(png.toString('latin1', 1, 4), 'PNG', i.src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, i.sizes, i.src);
    assert.ok(servi(i.src), `${i.src} n'est pas servi`);
  }
  assert.ok(m.icons.some(i => i.purpose === 'maskable'));
});

test('hors connexion : chaque fichier mis de côté existe et est servi', async () => {
  // Un seul fichier manquant ferait échouer toute l'installation du service worker.
  const liste = JSON.parse(/const FICHIERS = (\[[^\]]+\])/.exec(sw)[1].replaceAll("'", '"'));
  for (const f of liste) { assert.ok(servi(f), f); await lire(`public/${f === '/' ? 'index.html' : f}`); }
  const page = String(await lire('public/index.html'));
  for (const [, f] of page.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/[^"]+\.(?:js|css))"/g)) assert.ok(liste.includes(f), `${f} manque hors connexion`);
});
