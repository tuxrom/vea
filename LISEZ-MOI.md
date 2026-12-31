# Ve’a

Veille d'actualité en 3 rubriques (International, National, Polynésie française), de la plus récente à la plus ancienne, à l'heure de Tahiti.

*Ve’a* veut dire « messager » et « journal » en tahitien. Le logo est une voile polynésienne, en forme de V, sur sa pirogue.

## Lancer

Double-cliquez sur `Lancer Vea.cmd`. La page s'ouvre sur http://localhost:4180. Laissez la fenêtre noire ouverte : la fermer arrête Ve’a.

Seul prérequis : Node.js 22.19 ou plus récent. Rien d'autre à installer.

## Installer comme une application

Ve’a s'installe sur ordinateur et sur téléphone, avec son icône et sa propre fenêtre :

- **Edge, Chrome, Android** : bouton « Installer » (flèche vers le bas) en haut de la page, ou menu du navigateur.
- **iPhone, iPad** : dans Safari, bouton Partager, puis « Sur l'écran d'accueil ».

L'adresse doit être en `https`, ou `localhost` sur votre poste. Dans ce dernier cas, la fenêtre noire doit rester ouverte pour recevoir les nouveautés.

**Hors connexion**, Ve’a montre la dernière liste reçue et les 40 derniers articles ouverts. Les images peuvent manquer, et on ne peut rien enregistrer. La liste redevient à jour dès le retour du réseau.

## Utiliser

- **Lire un article** : cliquez sur son titre, il s'ouvre en entier dans Ve’a. Flèches gauche et droite pour passer d'un article à l'autre, Échap pour fermer. Ctrl + clic ouvre directement le site d'origine.
- **Officiel / Officiel + presse** : par défaut, seules les sources officielles s'affichent.
- **Thèmes** : attribués par source, sinon d'après les mots du titre. Le classement est donc parfois approximatif.
- **Mots suivis** : une vue qui réunit tous les articles contenant vos mots (« cyclone » trouve aussi « cyclonique »).
- **Marque-page** : garde un article dans « Enregistrés » sans limite de durée. Un bouton copie la liste pour un e-mail.
- **Soleil / lune** : thème clair ou sombre. Sans choix de votre part, Ve’a suit Windows.
- **Non lus** : cache ce que vous avez déjà ouvert. La double coche d'une colonne marque tout comme lu.
- **Recherche** : la touche `/` y place le curseur ; les mots trouvés sont surlignés.
- **Pastille jaune** : nombre de nouveautés dans la rubrique, ou de sources en panne sur le bouton Sources.
- **Nouveau** : article arrivé depuis votre dernière visite. Les titres déjà lus sont grisés.
- **–** à la place de l'heure : la source ne donne que le jour.
- **Sources** : masquer une source, voir la date de son dernier article ou la raison d'une panne.

Actualisation toutes les 10 minutes tant que Ve’a tourne.

Pour que les articles s'ouvrent vite, Ve’a lit d'avance ceux qui sont à l'écran, celui que vous survolez et les voisins de celui que vous lisez. Le serveur garde ces pages une heure en mémoire, jamais sur le disque. Seuls les articles que vous ouvrez sont gardés dans votre navigateur, pour la lecture hors connexion ; effacer les données du site les supprime.

## Texte complet : les limites

Ve’a lit la page publique de l'article au moment où vous l'ouvrez, et ne contourne aucune protection.

- **Articles payants** (Le Monde, Next) : seule la partie publique s'affiche.
- **Conseil de l'UE, ministères de l'Économie et du Travail** : ces sites refusent la lecture automatique. Ve’a montre le résumé et le bouton « Voir sur le site ».
- **Vidéos et PDF** : à ouvrir sur le site.

Le texte complet n'est pas archivé : un article enregistré garde son titre, son résumé et son lien.

## Vos données

- `donnees/perso.json` : articles enregistrés et mots suivis. **À sauvegarder** si vous changez de poste.
- `donnees/articles.json` : les articles des 180 derniers jours. Se reconstruit tout seul, sauf les plus anciens.

## Ajouter une source

Ajoutez une ligne dans `sources.json`, puis relancez :

```json
{ "id": "mon-id", "nom": "Nom affiché", "rubrique": "local", "officiel": true, "url": "https://exemple.pf/feed/" }
```

- `rubrique` : `international`, `national` ou `local`
- `theme` (facultatif) : impose le thème ; `defaut` : thème utilisé si le titre ne dit rien. Valeurs : `politique`, `economie`, `tech`, `cyber`, `sante`, `environnement`, `general`
- `inclure` (facultatif) : ne garde que les articles contenant ce mot
- `corps` (facultatif) : sélecteur CSS du texte de l'article, si Ve’a choisit le mauvais bloc de la page
- `sansImage` (facultatif) : `true` pour ne pas chercher d'image dans les pages

## Sources sans flux RSS

Le gouvernement de la Polynésie française, le haut-commissariat, l'ISPF et le ministère des Affaires étrangères sont lus directement sur leur page d'actualités. Si l'un d'eux refait son site, il passera « en panne » dans le panneau Sources et sa lecture sera à adapter dans `analyse.mjs`.

## Sécurité réseau

Ve’a lit des adresses données par les flux. Il refuse donc les ports autres que 80 et 443 et les adresses du réseau local (127.x, 10.x, 192.168.x, 169.254.x…), y compris après une redirection. Pour lever cette règle sur un réseau interne de confiance : variable `VEA_RESEAU_PRIVE=1`.

Tests : `node --test test/`

## En conteneur

`Dockerfile` fourni. Variables : `PORT` (4180), `HOTE` (adresse d'écoute, 0.0.0.0 dans l'image), `HOTES_AUTORISES` (noms de domaine acceptés derrière un proxy, séparés par des virgules). Monter `/app/donnees` pour garder favoris et archive. Ve’a n'a pas d'authentification : à placer derrière un proxy qui en ajoute une si l'adresse est publique, car favoris et mots suivis sont communs à tous les visiteurs.
