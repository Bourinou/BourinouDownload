# BourinouDownload

Page web (par ex. `https://download.ton-domaine.fr`) qui liste les fichiers et dossiers de `files.json` ; tes potes cliquent et téléchargent, direct depuis ton PC, en HTTPS.
Windows, macOS et Linux ; sous Windows, une icône dans la zone de notification en plus.

Chemin : ami → `https://download.ton-domaine.fr` → ta box (port 443) → Caddy (ce PC, HTTPS) → `server.js` (`127.0.0.1:3002`, jamais ouvert sur internet).

## Installation
1. [Node.js](https://nodejs.org) 20.15 ou plus, ou 22.2 ou plus (pas la branche 21 ; aucun paquet npm : rien à installer).
2. Copie `.env.example` en `.env` et remplis-le : `DOWNLOAD_DOMAIN` (ton sous-domaine), `DOWNLOAD_PORT` (443 en général)
   et `CF_API_TOKEN` (jeton d'API Cloudflare limité à « Zone / DNS / Edit » sur ton domaine, pour le certificat HTTPS).
3. `node get-caddy.js` : télécharge Caddy avec le module DNS Cloudflare dans `internet/`.
4. Chez Cloudflare : un enregistrement `A` pour ton sous-domaine → l'IP publique de ta box, **DNS only (nuage gris)**.
   Sur la box : redirige le port (443) vers ce PC ; autorise Caddy dans le pare-feu (Windows : `internet\caddy.exe`, port 443).
5. Lance-le (voir « Utilisation »).

Sans `.env` ni Caddy, tout marche quand même, mais seulement en local (`http://localhost:3002`).
`files.json` (ta liste) est créé par l'admin au premier ajout ; `files.example.json` montre le format.
`.env`, `files.json`, `settings.json`, `.id-secret`, `crc-cache.json`, Caddy et les journaux ne sont jamais publiés (`.gitignore`).

### Déjà un Caddy pour d'autres sites ?
Un seul programme peut tenir le port 443 : partage le même Caddy. Mets dans `.env` :
- `CADDY_DIR` = son dossier (`caddy` + `Caddyfile`, et son propre `.env` s'il en a un : il est alors passé à Caddy à la place de celui-ci) ;
- `CADDY_SHARED_PORTS` = les ports locaux de ces autres sites (ex. `8080,8081`) : tant que l'un tourne, BourinouDownload n'éteint pas Caddy ;
- ajoute à son `Caddyfile` un bloc comme celui de `internet/Caddyfile`.
Si ce Caddy tourne déjà, BourinouDownload s'en sert tel quel.

## Utilisation
- **Partout** : `npm start` (ou `npm run admin` pour ouvrir aussi l'admin) démarre Caddy puis le serveur ; Ctrl+C arrête tout.
- **Windows, sans fenêtre** : double-clic sur `BourinouDownload.vbs` (ou un raccourci vers lui) → `tray.ps1` lance `start.js` caché
  et pose une icône dans la zone de notification (à côté de l'horloge ; si elle est dans la flèche ^, glisse-la dans la barre).
  - **Double-clic sur l'icône** → l'**admin** (`http://localhost:3003`) dans ton navigateur.
  - **Clic droit** → Ouvrir l'admin · Copier le lien public · Voir la page · Démarrer avec Windows · Éteindre le partage.
  - Déjà lancé ? Le raccourci rouvre juste l'admin. Sortie dans `server.log` et `server-erreurs.log`.

Dans l'admin (`http://localhost:3003`) :
- le lien public en haut, avec « Copier » ;
- « ＋ Fichier(s)… » / « ＋ Dossier… » ouvrent le sélecteur du système (Windows ; macOS ; Linux avec `zenity` ou `kdialog`,
  sinon le chemin est demandé) ;
- modifie les descriptions (ce que tes potes voient), l'ordre (↑ ↓), retire (✕, rien n'est supprimé du PC) : enregistré tout seul ;
- « Modifier files.json à la main » : le JSON brut, vérifié avant d'être enregistré ;
- « Voir la page » telle que tes potes la voient (ce lien marque ton navigateur : la page publique y affiche alors
  un bouton « Ouvrir l'admin », seulement sur ce PC ; `?pasmoi` enlève la marque) ;
- « Limites » : téléchargements à la fois par personne (3 par défaut) et en tout, débit d'envoi max en Mb/s
  (0 = pas de limite ; enregistré dans `settings.json`, appliqué tout de suite, même aux envois en cours) ;
- « Téléchargements » : une barre par téléchargement en direct (%, vitesse, temps restant, appareil et fournisseur
  d'accès du visiteur), et l'« Historique » en dessous ;
- « Éteindre » coupe tout, Caddy compris (sauf si un des `CADDY_SHARED_PORTS` tourne encore).

L'admin écoute sur `127.0.0.1:3003` seulement (Caddy ne renvoie que vers 3002) et refuse toute requête qui ne vient pas de `localhost` : rien n'y accède depuis internet ni depuis un autre site web. Elle n'a pas de mot de passe : un autre programme ou un autre compte de ce PC peut s'en servir.

Style des pages : `style.css` (couleurs Kagamine Rin & Len, Rin et Len animés dans `img/`, Poppins + Press Start 2P dans `fonts/`),
servi par `assets.js` aux deux pages (liste fermée : rien d'autre du dossier n'est accessible).

`files.json` reste modifiable à la main (relu à chaque visite), au format de `files.example.json` :
```json
[
  { "description": "Mon modpack Minecraft", "path": "C:\Users\moi\Downloads\modpack.zip" },
  { "description": "Tout le dossier du serveur", "path": "D:\Jeux\MonServeur" }
]
```
Chemin (Windows) : clic droit → « Copier en tant que chemin », colle-le après `"path": ` ; macOS / Linux : `"/home/moi/modpack.zip"`. Pas besoin de doubler les `\` (un chemin réseau `\\nas\partage\…` se colle tel quel aussi). Pas de `\` dans les descriptions.
L'admin garde la version précédente dans `files.json.bak` à chaque enregistrement ; une version illisible
(cassée à la main) est mise de côté dans `files.json.casse`, que les enregistrements suivants n'écrasent pas.

Raccourci Windows : clic droit sur `BourinouDownload.vbs` → Envoyer vers → Bureau, puis Propriétés → Changer d'icône → `icon.ico`.
Lancement avec Windows : activé automatiquement au premier lancement (raccourci `BourinouDownload.lnk` dans `shell:startup`, qui vise `BourinouDownload.exe`, un petit lanceur compilé par `tray.ps1`). Active-le ou désactive-le dans Paramètres → Applications → Démarrage, ou par clic droit sur l'icône → « Démarrer avec Windows ».

Seuls les éléments listés sont accessibles (lien par identifiant) ; les chemins de ton PC ne sont jamais montrés, seulement les noms.
L'identifiant mêle le chemin à un secret créé au premier lancement (`.id-secret`) : impossible de deviner un chemin à partir d'un lien. Si tu supprimes ce fichier, les liens directs déjà partagés changent.

### Dossiers
Ajoute un dossier avec « ＋ Dossier… » (ou son chemin dans `files.json`). Sa taille s'affiche après quelques secondes (calcul en arrière-plan).
- Clic sur le dossier (ou « Télécharger ») → `MonModpack.zip` dans les Téléchargements de ton pote ; clic droit → « Extraire tout ».
  Le zip est fabriqué pendant l'envoi, sans compression : démarrage immédiat, vitesse = ton upload, rien d'écrit sur ton disque, >4 Go OK.
- « Ouvrir » → page pour naviguer dans le dossier et prendre des fichiers ou sous-dossiers (.zip) un par un.
- Sécurité : impossible de sortir du dossier partagé (`..`, `:`, raccourcis/jonctions ignorés) ; `desktop.ini` / `Thumbs.db` cachés.

Les téléchargements interrompus (fichiers **et** zips) peuvent reprendre (bouton « Reprendre » du navigateur). Un fichier seul reprend tant qu'il n'a pas changé.
Un zip reprend même si le dossier a changé entre-temps, tant que les fichiers qui restent à envoyer ont gardé leur taille : ce qui était déjà reçu reste tel quel, le reste part dans sa version actuelle, les fichiers ajoutés depuis n'y sont pas. Sinon (un fichier à venir a changé de taille ou disparu, ou le serveur a redémarré après un changement) le téléchargement repart du début.
La reprise d'un zip démarre tout de suite, même après un redémarrage du serveur : les empreintes déjà calculées sont gardées dans `crc-cache.json`.
Un fichier qu'on ne peut pas ouvrir (verrouillé par un programme, par exemple) est laissé hors du zip, et noté dans l'« Historique » de l'admin.
⚠ Un dossier dont les fichiers changent pendant l'envoi (serveur de jeu qui tourne) : si un fichier change de taille, le téléchargement est coupé et repart de zéro. Partage plutôt une copie, ou arrête le programme le temps du téléchargement.
Limites (réglables dans l'admin) : quand il n'y a plus de place, la page affiche un message au lieu de lancer le téléchargement.
Un visiteur = une IP : deux personnes derrière la même box partagent leurs places.
⚠ Pas de mot de passe : n'importe qui ayant le lien voit la liste.

## Lien internet
Le 1er lancement prend ~1 min (certificat Let's Encrypt), voir `caddy.log` dans le dossier de Caddy en cas de souci.
Si l'IP de ta box change, mets à jour l'enregistrement `A` chez Cloudflare.

## Code
| Fichier | Rôle |
|---|---|
| `start.js` | lanceur : lit `.env`, démarre Caddy puis `server.js`, éteint Caddy en partant |
| `server.js` | page publique : routes, pages HTML, envoi des fichiers et des zips |
| `admin.js`, `admin.html`, `admin-page.js` | admin locale (`127.0.0.1:3003`) |
| `list.js` | `files.json` : lecture souple, écriture, sauvegardes ; identifiants des liens |
| `settings.js` | `settings.json` : limites de l'admin |
| `share.js` | dossiers partagés : chemins sûrs, contenu, tailles |
| `zip.js` | zip stocké écrit à la volée (ZIP64, reprise) |
| `transfers.js` | places, débit max, suivi en direct, historique |
| `picker.js` | fenêtre de choix du système (Windows, macOS, Linux) |
| `assets.js`, `format.js`, `style.css` | fichiers communs aux deux pages |
| `get-caddy.js`, `internet/Caddyfile` | Caddy et sa configuration |
| `tray.ps1`, `BourinouDownload.vbs` | icône Windows par-dessus `start.js` (`BourinouDownload.exe` : lanceur généré, pour le démarrage avec Windows) |

## Licence et crédits
- Code : © 2026 Dimitri PAPE, tous droits réservés (`LICENSE`) : publié pour être consulté, pas de réutilisation sans accord. Les polices et l'image gardent leurs propres licences, ci-dessous.
- Polices [Poppins](https://github.com/itfoundry/Poppins) et [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P) :
  SIL Open Font License 1.1 (`fonts/OFL-*.txt`).
- Rin et Len (`img/rinlen.webp`) : fan art trouvée sur [gifer.com/en/C3NE](https://gifer.com/en/C3NE), auteur inconnu ;
  fond rendu transparent et animation ralentie. Personnages Kagamine Rin / Len © Crypton Future Media, INC. www.piapro.net,
  utilisés hors commerce selon la [Piapro Character License](https://piapro.net/intl/en_for_creators.html).
  Le dessin reste à son auteur : s'il le demande, il sera retiré.
- Projet perso, sans usage commercial.
