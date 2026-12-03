# Crédits et licences

**Analysé** est un logiciel libre, publié sous licence **GNU GPL version 3** (voir `LICENSE`).
Son code source complet est disponible à l'adresse indiquée sur la page « À propos et licences » du site.

Analysé n'est ni affilié à, ni approuvé par Chess.com, Lichess ou l'équipe Stockfish. Ces noms appartiennent
à leurs propriétaires et ne servent ici qu'à décrire d'où viennent les parties importées et quel moteur analyse les coups.

## Composants tiers

| Composant | Version | Licence | Source | Fichiers dans ce projet |
|---|---|---|---|---|
| **Stockfish** (moteur d'échecs), via **Stockfish.js** de Chess.com, LLC | 19 (paquet npm `stockfish` 19.0.1) | **GPL v3** | Code source correspondant (version exacte) : <https://github.com/nmrugg/Stockfish.js/tree/v19.0.1> · <https://github.com/official-stockfish/Stockfish/releases/tag/sf_19> | `vendor/stockfish/` (fichiers **non modifiés**, empreintes dans `vendor.sha256`) |
| Réseau de neurones de Stockfish (par Chris Bao) | nn-61e7af4bb97d | distribué avec Stockfish sous GPL v3 (aucune licence distincte déclarée) | <https://tests.stockfishchess.org/nns?network_name=nn-61e7af4bb97d> | inclus dans le `.wasm` |
| **chess.js** (règles et lecture des PGN) | 1.4.0 | BSD 2 clauses | <https://github.com/jhlywa/chess.js/releases/tag/v1.4.0> | `vendor/chess.js` |
| **Three.js** (scène 3D de l'accueil) | 0.187.0 | MIT | <https://github.com/mrdoob/three.js/releases/tag/r187> | `vendor/three/` |
| Base d'ouvertures **lichess-org/chess-openings** | derniers fichiers `a`–`e` | **CC0** (domaine public) | <https://github.com/lichess-org/chess-openings> | `vendor/openings/` |
| Pièces d'échecs « cburnett » de **Colin M.L. Burnett** | via le dépôt de Lichess | **GPL v2 ou ultérieure**, utilisées ici selon les termes de la GPL v3 | <https://github.com/lichess-org/lila> (`public/piece/cburnett`) | `assets/pieces/` |
| Polices (sous-ensemble latin) | voir ci-dessous | **SIL Open Font License 1.1** | <https://fonts.google.com> | `fonts/` |

Les textes de licence complets sont fournis dans `LICENSE`, `vendor/LICENSES/` et `fonts/licenses/`.

## Polices

Fraunces, IBM Plex Sans, IBM Plex Mono, Unbounded, Manrope, JetBrains Mono, Bricolage Grotesque, Public Sans,
DM Mono, Playfair Display, Lato, Fira Code, Sora, DM Sans, Space Mono. Chaque famille a ses propres auteurs ;
leur avis de droit d'auteur est dans `fonts/licenses/<famille>-OFL.txt`.
Les polices sont servies en sous-ensemble latin (conversion WOFF2 par Google Fonts) ; les noms de famille sont conservés.

## Services externes (non inclus)

L'import de parties interroge, depuis le navigateur de l'utilisateur et seulement s'il le demande,
l'API publique de Chess.com et l'API publique de Lichess. Aucune donnée n'est envoyée à un autre service.

## Vérifier l'intégrité des bibliothèques

`python check_vendor.py` compare chaque fichier de `vendor/` à l'empreinte SHA-256 enregistrée dans `vendor.sha256`.
