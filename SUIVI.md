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

## Décidé
- Pas de dépendance : le filtre d'adresses se fait par résolution DNS avant chaque requête (une réponse DNS changeante entre le contrôle et la requête reste théoriquement possible).

## À faire
- Thèmes des anciens articles : figés à l'archivage (les étiquettes ne sont pas conservées).
- Tests de `public/lecture.js` (extraction du corps) et de la logique de date future.
- RNZ Pacific : le site renvoie une page de contrôle anti-robot aux requêtes automatiques (source « en panne », hors code).
- Choisir une licence (aucune pour l'instant).
