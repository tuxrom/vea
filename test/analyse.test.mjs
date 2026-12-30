import test from 'node:test';
import assert from 'node:assert/strict';
import { imageDePage, lienImage, abreger, classer, cleLien, diagnostiquer, jourLocal, langue, lire, lireDate, lireFlux, soigner, texte } from '../analyse.mjs';

const iso = d => new Date(d.ts).toISOString();

test('RSS : CDATA, entités doubles, balises retirées, liens dangereux refusés', () => {
  const [a, b] = lireFlux(`<rss><item><title><![CDATA[L&#8217;été <b>ici</b>]]></title><link>https://x.fr/a?utm_source=r#z</link>
    <description>&lt;p&gt;Vu &amp;eacute;t&amp;eacute;&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;</description><pubDate>Wed, 30 Dec 2026 18:28:00 +0100</pubDate><category>Eco</category></item>
    <item><title>B</title><link>javascript:alert(1)</link></item></rss>`, 'https://x.fr/');
  assert.equal(a.titre, 'L’été ici');
  assert.equal(a.resume, 'Vu été');
  assert.deepEqual(a.etiquettes, ['Eco']);
  assert.equal(cleLien(a.lien), 'x.fr/a');
  assert.equal(b.lien, null);
});

test('Atom : lien alternate et date updated', () => {
  const [a] = lireFlux('<feed><entry><title>T</title><link rel="self" href="https://x.fr/s"/><link rel="alternate" href="/a"/><updated>2026-12-30T10:00:00Z</updated></entry></feed>', 'https://x.fr/');
  assert.equal(a.lien, 'https://x.fr/a');
  assert.equal(a.date, '2026-12-30T10:00:00Z');
});

test('dates : formats rencontrés dans les flux', () => {
  assert.equal(iso(lireDate('Mon,28 Dec 2026 16:51:04 GMT')), '2026-12-28T16:51:04.000Z');
  assert.equal(iso(lireDate('Tue, 29 Dec 26 12:30:00 +0000')), '2026-12-29T12:30:00.000Z');
  assert.equal(iso(lireDate('2026-12-30 10:25:06')), '2026-12-30T09:25:06.000Z');
  assert.equal(iso(lireDate('2026-07-30 10:25:06')), '2026-07-30T08:25:06.000Z');
  assert.equal(lireDate('n’importe quoi'), null);
  assert.equal(lireDate(''), null);
});

test('dates sans heure : le jour affiché à Tahiti reste celui de la source', () => {
  for (const [s, jour, o] of [
    ['29 déc. 2026', '2026-12-29'], ['1er août 2026', '2026-08-01'], ['23-decembre-2026', '2026-12-23'], ['24/12/2026', '2026-12-24'],
    ['3 juillet 2026', '2026-07-03'], ['3 juin 2026', '2026-06-03'], ['10 février 2026', '2026-02-10'],
    ['Wed, 25 Nov 2026 00:00:00 +0000', '2026-11-25'],
    ['Tue, 29 Dec 2026 23:00:00 GMT', '2026-12-30', { fuseau: 'Europe/Brussels' }],
    ['Tue, 29 Dec 26 12:00:00 +0000', '2026-12-29', { jourSeul: true }],
  ]) {
    const d = lireDate(s, o);
    assert.equal(d?.jourSeul, true, s);
    assert.equal(jourLocal(d.ts), jour, s);
  }
});

test('page du haut-commissariat', () => {
  const [a] = lire('haut-commissariat', `<h2 class="fr-card__title"><a class="fr-card__link" href="/Actualites/x">
    Levée d'alerte </a></h2><p class="fr-card__detail">Publié le 24/12/2026</p>`, 'https://www.polynesie-francaise.gouv.fr/');
  assert.deepEqual([a.titre, a.lien, a.date], ["Levée d'alerte", 'https://www.polynesie-francaise.gouv.fr/Actualites/x', '24/12/2026']);
});

test('thèmes', () => {
  const t = (titre, src = {}, e = []) => classer(src, titre, e);
  assert.equal(t('Une cyberattaque vise un hôpital'), 'cyber');
  assert.equal(t('L’IA générative au bureau'), 'tech');
  assert.equal(t('Dépression tropicale ZITA'), 'environnement');
  assert.equal(t('Le climat des affaires s’envole, les entreprises confiantes'), 'economie');
  assert.equal(t('Il a dit que la mairie ouvre'), 'general');
  assert.equal(t('Un titre neutre', { defaut: 'economie' }), 'economie');
  assert.equal(t('Budget voté', { theme: 'cyber' }), 'cyber');
});

test('texte et résumé', () => {
  assert.equal(texte('a < b et 3 > 2'), 'a < b et 3 > 2');
  assert.equal(abreger('un deux trois quatre', 12), 'un deux…');
});

test('langue du texte, pas celle annoncée par le flux', () => {
  assert.equal(langue("Statement by the President of the Commission"), 'en');
  assert.equal(langue("L'Europe et la relance de l'industrie"), 'fr');
});

test('titres vagues et résumés redondants', () => {
  assert.deepEqual(soigner({ titre: 'Décembre 2026', resume: "La lettre de l'IEOM - Décembre 2026 - Lettres" }), { titre: "La lettre de l'IEOM - Décembre 2026", resume: '' });
  assert.deepEqual(soigner({ titre: 'Permanence', resume: 'Permanence - Huahine' }), { titre: 'Permanence', resume: 'Huahine' });
  assert.equal(soigner({ titre: 'A', resume: 'Du texte. L’article A est apparu en premier sur TNTV.' }).resume, 'Du texte.');
});

test('images : flux, page de partage, logos écartés', () => {
  const lireImage = corps => lireFlux(`<item><title>T</title><link>https://x.fr/a</link>${corps}</item>`, 'https://x.fr/')[0].image;
  assert.equal(lireImage('<enclosure url="http://x.fr/a.jpg?w=1&amp;h=2" type="image/jpeg"/>'), 'https://x.fr/a.jpg?w=1&h=2');
  assert.equal(lireImage('<enclosure url="https://x.fr/a.mp3" type="audio/mpeg"/>'), null);
  assert.equal(lireImage('<media:content medium="image" url="https://x.fr/b"></media:content>'), 'https://x.fr/b');
  assert.equal(lireImage('<description>&lt;img src="/c.png"&gt;</description>'), 'https://x.fr/c.png');
  assert.equal(lireImage('<description><![CDATA[<img src="/logo-x.png">]]></description>'), null);
  assert.equal(imageDePage(`<meta content="https://x.fr/l'eau.jpg" property="og:image">`, 'https://x.fr/'), "https://x.fr/l'eau.jpg");
  assert.equal(lienImage('javascript:alert(1)', 'https://x.fr/'), null);
});

test('dates impossibles : ignorées, sans exception', () => {
  for (const s of ['30/13/2026', '00/00/2026', '32 janvier 2026', '2026-13-01', '31/02/2026', '2026-02-31', '2026-12-30 25:00']) assert.equal(lireDate(s), null, s);
  assert.equal(jourLocal(lireDate('29/02/2028').ts), '2028-02-29');
});

test('thèmes : « j’ai » n’est pas de l’IA, « AI » en capitales si', () => {
  assert.equal(classer({}, 'Ce que j’ai vu à Papeete', []), 'general');
  assert.equal(classer({}, 'New AI rules in Brussels', []), 'tech');
});

test('attribut : data-width n’est pas width', () => {
  const [a] = lireFlux('<item><title>T</title><link>https://x.fr/a</link><description>&lt;img data-width="10" src="/g.jpg"&gt;</description></item>', 'https://x.fr/');
  assert.equal(a.image, 'https://x.fr/g.jpg');
});

test('source sans article : un blocage anti-robot n’est pas un changement de format', () => {
  const imperva = '<html style="height:100%"><head><META NAME="ROBOTS" CONTENT="NOINDEX, NOFOLLOW"><script src="/_Incapsula_Resource?SWJIYLWA=1"></script></head><body></body></html>';
  const cloudflare = '<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title></head><body></body></html>';
  for (const page of [imperva, cloudflare]) {
    assert.deepEqual(lireFlux(page, 'https://x.fr/'), []);
    assert.match(diagnostiquer(undefined, page), /contrôle anti-robot/);
  }
  assert.match(diagnostiquer('ispf', cloudflare), /contrôle anti-robot/);
  assert.match(diagnostiquer(undefined, '<!-- a -->\n<!doctype html><html><body>Accueil</body></html>'), /page web au lieu de son flux/);
  assert.equal(diagnostiquer('ispf', '<!doctype html><html><body><script src="recaptcha.js"></script></body></html>'), null); // site refait : message habituel
  assert.equal(diagnostiquer(undefined, '<?xml version="1.0"?><rss><channel></channel></rss>'), null); // flux vide
});
