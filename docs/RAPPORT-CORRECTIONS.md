# Ve’a : rapport des corrections (revue de code du 2026-12-30)

Périmètre : `analyse.mjs`, `serveur.mjs`, `public/app.js`, nouveau `reseau.mjs`.
Tests : 14 (10 avant, 4 ajoutés), tous verts (`node --test test/`).
Commits : `0aae9bd` (corrections), `7042e29` (conteneur), puis `SUIVI`.

## Résumé

| # | Gravité | Problème | Fichier | Statut |
|---|---|---|---|---|
| 1 | Important | Date invalide : exception qui met toute la source « en panne » | `analyse.mjs` | Corrigé, testé |
| 2 | Important | `/api/articles` renvoie toute l'archive à chaque appel | `serveur.mjs` | Corrigé, testé à la main |
| 3 | Important | Requêtes automatiques vers des adresses choisies par les flux (SSRF aveugle) | `serveur.mjs`, `reseau.mjs` | Corrigé, adresses testées |
| 4 | Moyen | Écritures concurrentes sur le même `.tmp` | `serveur.mjs` | Corrigé, testé à la main |
| 5 | Moyen | « j'ai » classé en « SI & technologie » | `analyse.mjs` | Corrigé, testé |
| 6 | Moyen | Navigation du lecteur cassée après un redessin | `public/app.js` | Corrigé, non testé en navigateur |
| 7 | Mineur | Divers (voir plus bas) | plusieurs | Corrigé, sauf un point |

## Détail

### 1. Dates impossibles (`analyse.mjs`, `instant`)
- Avant : `lireDate('30/13/2026')`, `'32 janvier 2026'` ou `'2026-13-01'` levaient `RangeError: Invalid time value` (`Intl.DateTimeFormat.format(NaN)`). L'exception sortait de la boucle de `lireSource`, hors du `allSettled` : un seul article fautif rendait toute la source « en panne ». `31/02/2026` était accepté et devenait le 3 mars.
- Après : `instant` renvoie `NaN` si `Date.parse` échoue ou si le jour relu (`toISOString`) diffère du jour demandé. Les appelants testaient déjà `Number.isNaN`, la date devient `null` et l'article est ignoré.
- Test : `dates impossibles : ignorées, sans exception` (6 cas, plus le 29/02/2028 valide).

### 2. Poids de `/api/articles` (`serveur.mjs`)
- Avant : toute l'archive (jusqu'à 180 jours) était copiée, triée, sérialisée et envoyée à chaque appel, toutes les 60 s et toutes les 1,5 s pendant une actualisation.
- Après :
  - compteur `version`, incrémenté par `modifie()` à chaque changement visible (début et fin d'actualisation, chaque source lue, images complétées, modification de `perso`) ;
  - corps JSON et version gzip fabriqués une seule fois par version ;
  - `ETag` (`demarrage-version`) et `Cache-Control: no-cache` : le navigateur revalide, le serveur répond `304` sans corps ;
  - `Content-Encoding: gzip` si le client l'accepte.
- Mesure : 189 Ko transférés en gzip pour 1 016 articles (la taille réelle croît avec l'archive). 200 gzip puis 304 vérifiés avec `curl`.
- Limite : après chaque changement, le premier appel refabrique tout le corps (bloquant). Pour aller plus loin : ne servir que 30 à 60 jours et charger le reste à la demande.

### 3. Requêtes vers le réseau local (`serveur.mjs`, `reseau.mjs`)
- Avant : `telecharger` suivait les redirections sans contrôle et acceptait `localhost`, `192.168.x.x`, `169.254.x.x`, tout port. `completerImages` (200 liens par tour) et la lecture d'avance déclenchaient ces GET sans clic de l'utilisateur.
- Après :
  - `reseau.mjs` : `adressePrivee(ip)` (127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, 0/8, multicast et réservé, `::`, `::1`, `fc00::/7`, `fe80::/10`, IPv4 mappées en IPv6) ;
  - `verifierDestination` : protocole http(s), ports 80 et 443 seulement, résolution DNS de toutes les adresses, refus si l'une est privée ;
  - redirections suivies à la main (`redirect: 'manual'`, 5 maximum), chaque étape est contrôlée ;
  - lecture du corps comptée pendant le flux : plus de dépassement de `TAILLE_MAX` avec une réponse sans `Content-Length` ;
  - jeu de caractères inconnu : repli sur UTF-8 au lieu d'une exception.
- Levée de la règle : `VEA_RESEAU_PRIVE=1` (réseau interne de confiance).
- Test : `reseau.test.mjs` (14 adresses privées, 5 publiques). Le blocage d'une vraie requête n'a pas été testé de bout en bout.
- Limite connue : le contrôle DNS et la requête sont deux résolutions distinctes. Un DNS qui change de réponse entre les deux (rebinding) reste théoriquement possible. Pour le fermer, il faudrait un `dispatcher` undici avec un `lookup` qui épingle l'adresse, ce qui demande une dépendance.

### 4. Écritures concurrentes (`serveur.mjs`, `enregistrer`)
- Avant : deux écritures simultanées (archivage de l'actualisation et de `completerImages`, ou deux `PUT /api/perso`) partageaient `articles.json.tmp` ou `perso.json.tmp`. Le second `rename` échouait en `ENOENT`, l'état en mémoire était modifié mais pas enregistré.
- Après : une file de promesses par nom de fichier (`ecritures`), les écritures passent l'une après l'autre. Une erreur d'écriture n'empêche plus les suivantes.
- Test à la main : deux `PUT` simultanés, `perso.json` cohérent.

### 5. Règle de thème « ai » (`analyse.mjs`)
- Avant : `\bai\b` captait « j'ai », « l'ai ».
- Après : `ai` retiré de la règle `tech`. « AI » en capitales (testé sur le titre d'origine, avant mise en minuscules) reste reconnu comme tech.
- Test : `thèmes : « j'ai » n'est pas de l'IA, « AI » en capitales si`.

### 6. Navigation du lecteur (`public/app.js`)
- Avant : `rangee(ouvert)` relisait `ordre`, reconstruit à chaque `dessiner()`. Avec « Non lus », mettre en favori l'article ouvert le faisait disparaître de la liste : flèches inertes, compteur obsolète. En vue « Enregistrés », retirer l'article ouvert faisait sauter « Suivant » au premier.
- Après : variable `navigation`, figée à l'ouverture (ou recalculée seulement si l'article n'y figure pas), vidée à la fermeture ; `voisin` l'utilise.
- Non testé dans un navigateur : à vérifier à la main (Non lus actif, marque-page dans le lecteur, puis flèches).

### 7. Mineurs
- `corpsJson` : `setEncoding('utf8')` (accents coupés entre deux morceaux) ; JSON invalide renvoie 400, corps trop long 413, au lieu de 500.
- Mots suivis : dédoublonnés sans tenir compte de la casse ni des accents.
- Pages lues périmées (plus d'une heure) purgées à chaque actualisation.
- `attribut()` : `(?<![\w-])` pour ne plus confondre `data-width` et `width` (test ajouté).
- Non corrigé : les thèmes des anciens articles restent ceux calculés à l'archivage, car les étiquettes ne sont pas conservées.

## Changements de déploiement (commit `7042e29`)
- `Dockerfile` (node:22-alpine, utilisateur `node`), `.dockerignore`.
- `HOTE` (adresse d'écoute, défaut 127.0.0.1) et `HOTES_AUTORISES` (noms acceptés dans l'en-tête Host, comparaison insensible à la casse).
- Aucune authentification : favoris et mots suivis sont communs à tous les visiteurs d'une instance publique.

## Reste à faire
- Tests de `public/lecture.js` (extraction du corps) et de la date future dans `lireSource`.
- Épingler l'adresse DNS (point 3) si l'instance reste publique.
- Conserver les étiquettes pour reclasser l'archive.
- Ne servir qu'une fenêtre récente dans `/api/articles`.
- Sources en échec constatées : RNZ Pacific (page anti-robot), info.gouv.fr (403), ANSSI (ponctuel ?).
