# Suivi Ve’a

## Fait
- Revue de code complète, puis corrections :
  - dates impossibles ignorées sans faire tomber la source (`31/02` refusé) ;
  - `/api/articles` : réponse mise en cache, ETag (304) et gzip ;
  - lectures réseau : ports 80/443 seulement, adresses locales refusées, redirections contrôlées, taille comptée pendant la lecture ;
  - écritures de `donnees/` sérialisées par fichier ;
  - « ai » retiré des règles de thème (« AI » en capitales reste reconnu) ;
  - navigation du lecteur figée à l'ouverture ;
  - corps JSON en UTF-8, 400/413 au lieu de 500 ;
  - mots suivis sans doublon de casse ou d'accent ; pages lues périmées purgées ; `data-width` ignoré.
- Tests : 14 (dont dates impossibles, thèmes, adresses privées).

- Déployé le 2026-12-30 : conteneur `vea` (`/home/debian/compose/vea`, clone local), https://vea.openspec.fr, sans Authelia. DNS IONOS, hôte NPM n° 77 + certificat n° 89, tuile Homarr, sondes Kuma n° 178 (`vea`) et 179 (`web: vea.openspec.fr`) rattachées à la maintenance 1.
- Sauvegardes : `claude/npm-proxy-hosts.bak-20261230-vea.json`, `claude/kuma-vea.bak-20261230.sql`, `homarr/db/db.sqlite.bak-20261230-vea`.

## Décidé
- Pas de dépendance : le filtre d'adresses se fait par résolution DNS avant chaque requête (une réponse DNS changeante entre le contrôle et la requête reste théoriquement possible).

## À faire
- Kuma : redémarrer `uptime-kuma` pour que les sondes 178 et 179 démarrent (en attente d'accord).
- Le dépôt GitHub est en retard sur le commit « Conteneur » (non poussé) ; le clone de déploiement vient du dossier local.
- Thèmes des anciens articles : figés à l'archivage (les étiquettes ne sont pas conservées).
- Tests de `public/lecture.js` (extraction du corps) et de la logique de date future.
- RNZ Pacific : le site renvoie une page de contrôle anti-robot aux requêtes automatiques (source « en panne », hors code).
- Choisir une licence (aucune pour l'instant).
