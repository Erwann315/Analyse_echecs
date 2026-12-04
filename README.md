# Analysé — Analyseur de coups basé sur Stockfish

Application web 100 % locale : vos parties sont analysées par Stockfish 19
**dans votre navigateur**. Aucun serveur applicatif, aucun compte, aucune donnée envoyée à l'auteur (le pseudo n'est transmis à Chess.com ou Lichess que si vous importez vos parties).

## Personnalisation

- **3 langues** : français, anglais, espagnol (⚙ Réglages ; au premier lancement, la langue du navigateur est utilisée).
  Le texte français sert de clé (`t("texte")`, `js/i18n/`) ; un texte sans traduction reste en français. Les lettres des coups
  suivent la langue (Cf3 en français et en espagnol, Nf3 en anglais). Pour ajouter une langue : un fichier `js/i18n/xx.js` et `LANGS` dans `js/i18n/index.js`.
- **5 designs** au choix (⚙ Réglages), chacun en clair et en sombre : Ardoise & Laiton, Aurore Nocturne,
  Papier de Tournoi, Bordeaux & Perle, Océan & Corail.
- **Couleurs de l'échiquier** au choix (8 thèmes + couleurs personnalisées) : elles s'appliquent à l'analyse,
  à la vidéo et à la scène 3D de l'accueil.

## Analyse express et application installable

- **Express** (⚙ Réglages) : profondeur 8, une seule ligne par position. Très rapide, un peu moins précis : idéal sur téléphone.
- **Application installable (PWA)** : une fois le site publié, un bouton « Installer » apparaît et, après une première visite,
  le site s'ouvre et analyse **hors ligne**. `build_dist.py` écrit `sw-config.js` (version + fichiers à garder) ;
  chaque nouvelle publication change la version et remplace l'ancien cache.
- **À vérifier à la main dans Chrome ou Edge après la première publication** : le navigateur de test utilisé pendant le développement
  refuse tout service worker. La logique est testée (`tests/sw-harness.js`), mais l'installation et le mode hors ligne réels ne l'ont pas été.
  Essai local : `python build_dist.py --draft`, puis `python serve.py 8090 --root dist-draft` et ouvrir `http://localhost:8090/?sw`.

## Sécurité

Tout est calculé sur l'appareil. Les données relues du stockage sont validées, les liens de partage sont
limités en taille et demandent une confirmation, `serve.py` n'expose qu'une liste blanche de dossiers.
`python check_vendor.py` vérifie que les bibliothèques de `vendor/` n'ont pas été modifiées.

## Tests

Ouvrir <http://localhost:8080/tests/> (serveur lancé) : 77 tests automatiques dans le navigateur
(calculs, classification des coups, lecture des PGN, protections de sécurité, attaques rejouées, service worker, mode express).
Le titre de l'onglet affiche `OK 70/70`. Aucun outil à installer.

## Limites de protection

Une partie : 80 000 caractères et 600 demi-coups maximum. Un fichier : 2 Mo, 200 parties lues.
Lien de partage : 20 000 caractères, 200 Ko décompressés. Cache d'évaluations et réglages validés à chaque lecture.

## Mise en ligne

Publier **uniquement le dossier `dist/`**, jamais la racine du projet (elle contient `serve.py`, `tests/`, `check_vendor.py`).

```
python build_dist.py --source-url https://github.com/<toi>/<depot> --host "Nom de l'hébergeur" --contact "adresse@exemple.fr"
```

Le script refuse de construire si un fichier tiers a changé, si le lien du code source, l'hébergeur ou le contact manquent,
si un fichier inattendu ou une adresse extérieure se glisse dans le site. `--draft` fait un essai dans `dist-draft/` (à ne jamais publier).
`_headers` contient les en-têtes de sécurité (CSP, HSTS…) pour Cloudflare Pages ou Netlify ; `netlify.toml` indique `dist` comme dossier publié.

## Lancer

```powershell
python serve.py
```

Puis ouvrir <http://localhost:8080>.

## Architecture

```
index.html            coquille (écrans Accueil / Analyse, réglages)
serve.py              serveur de dev : CSP, COOP/COEP, types MIME
css/
  tokens.css          5 directions artistiques × clair/sombre (variables CSS)
  base.css            couches @layer, typo, grain
  components.css      boutons, cartes, onglets, badges, toasts, réglages
  screens.css         mise en page des écrans + responsive
  pages.css           écrans Stats, Coach, Profil, Entraînement, Vidéo
js/
  boot-theme.js       applique le thème avant l'affichage (pas de flash)
  main.js             routeur, réglages, lancement des analyses
  state/store.js      état central (pub/sub)
  i18n/               t(), langues en/es (dictionnaires dans parts/), traduction du HTML statique
  core/
    game.js           PGN → GameRecord (coups, FEN, horloges [%clk])
    engine.js         pilote UCI de Stockfish (Web Worker, file d'attente)
    evaluation.js     win%, précision (formules Lichess) — fonctions pures
    classify.js       catégories de coups + détection de sacrifice — pures
    openings.js       base d'ouvertures CC0 (reconnaît les transpositions)
    analyzer.js       orchestration N+1 positions, cache IndexedDB
    tactics.js        le « pourquoi » d'une erreur (pièce en prise, fourchette…)
    pgnExport.js      export PGN annoté (NAG, [%eval], commentaires)
  import/
    chesscom.js       API publique Chess.com (série, réessai 429)
    lichess.js        API publique Lichess (NDJSON)
  render/
    board.js          échiquier SVG animé (flèche, pastilles)
    charts.js         graphique d'évaluation
  stats/
    gameStats.js      statistiques d'une partie (phases, temps, moments clés)
    profileStats.js   bilan multi-parties sans moteur (cadences, ouvertures…)
    coach.js          points faibles + preuves + conseils
    eloEstimate.js    Elo estimé (fourchette + fiabilité)
  training/
    deck.js           exercices tirés de vos erreurs (répétition espacée)
  video/
    timeline.js, renderer.js, recorder.js   montage vidéo (Canvas + MediaRecorder)
  utils/
    dom.js            h()/s() sans innerHTML, toasts
    storage.js, history.js, share.js        réglages, cache, historique, lien de partage
  ui/
    home.js           import (PGN, fichier, glisser-déposer, Chess.com, Lichess)
    analysis.js       écran d'analyse réactif + clavier
    stats.js, coach.js, profile.js, training.js, video.js   autres écrans
  three/
    pieces.js         pièces 3D procédurales (LatheGeometry / ExtrudeGeometry)
    hero.js           scène 3D de l'accueil (chargée à la demande, mise en pause)
vendor/               Stockfish 19 lite, chess.js 1.4, Three.js 0.187, ouvertures + LICENSES/
fonts/                polices hébergées (latin, SIL OFL) : un fichier .css par style
assets/pieces/        pièces SVG « cburnett » (GPL v2+)
```

## Raccourcis

← → coup précédent / suivant · ↑ ↓ début / fin · Espace lecture · F retourner

## Licences

Le projet est publié sous **GNU GPL v3** (fichier `LICENSE`). Le détail des composants tiers (Stockfish, chess.js,
Three.js, base d'ouvertures, pièces d'échecs, polices) est dans `CREDITS.md` ; leurs textes de licence sont dans
`vendor/LICENSES/` et `fonts/licenses/`. Aucune requête n'est envoyée à un service tiers à part Chess.com et Lichess,
et seulement quand l'utilisateur importe ses parties.
