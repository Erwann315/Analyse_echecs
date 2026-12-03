# Publier Analysé gratuitement, pas à pas

Coût : **0 €**. Il vous faut un compte GitHub (pour le code source, obligatoire avec la licence GPLv3) et un compte Cloudflare (pour héberger le site). Prévoir environ 45 minutes la première fois.

Les noms de boutons des sites changent parfois : si un libellé diffère, cherchez le plus proche.

## Étape 1 — Créer le dépôt GitHub (le code source)

1. Créez un compte sur github.com, puis **New repository** (nom conseillé : `analyse`). Choisissez **Public**. Ne cochez pas « Add a README ».
2. Notez l'adresse : `https://github.com/<votre-nom>/analyse`. C'est votre `--source-url`.
3. Dans le dossier du projet (PowerShell). `git` doit être installé (git-scm.com) :

```powershell
git init
git add .
git status
```

Vérifiez dans `git status` qu'il n'y a ni `dist/`, ni `marketing/`, ni `.claude/` (ils sont exclus par `.gitignore`).

```powershell
git commit -m "Première version d'Analysé"
git branch -M main
git remote add origin https://github.com/<votre-nom>/analyse.git
git push -u origin main
```

La licence GPLv3 impose que le code source soit disponible à tous : le dépôt public répond à cette obligation.

## Étape 2 — Choisir l'adresse de contact

La page Confidentialité l'affiche publiquement. Créez de préférence une adresse dédiée (par exemple `analyse.contact@...`) plutôt que votre adresse personnelle ou scolaire.

## Étape 3 — Construire le dossier à publier

```powershell
python check_vendor.py
python build_dist.py --source-url https://github.com/<votre-nom>/analyse --host "Cloudflare Pages" --contact "adresse@exemple.fr"
```

Le script refuse de construire si un fichier tiers a changé ou s'il manque une information. Il crée le dossier `dist/` : c'est **le seul dossier à publier**, jamais la racine du projet.

## Étape 4 — Héberger gratuitement sur Cloudflare Pages

Pourquoi Cloudflare Pages : gratuit, rapide dans le monde entier, et il applique le fichier `_headers` du projet (protections de sécurité). GitHub Pages est gratuit aussi, mais il ignore `_headers` : le site serait moins protégé.

1. Créez un compte sur cloudflare.com.
2. **Workers & Pages** → **Create** → **Pages** → **Upload assets** (envoi direct).
3. Donnez un nom au projet (par exemple `analyse`) : l'adresse sera `https://analyse.pages.dev`.
4. Glissez le dossier **`dist`** (son contenu doit être à la racine, avec `index.html`), puis **Deploy**.
5. Ouvrez l'adresse obtenue et testez (voir étape 5).

Pour publier une mise à jour : relancez l'étape 3, puis **Create deployment** sur le projet et glissez le nouveau `dist/`.

Alternative équivalente : Netlify (`netlify.toml` est déjà prêt), même principe d'envoi du dossier `dist`.

## Étape 5 — Vérifier le site en ligne (indispensable)

À faire dans **Chrome ou Edge**, sur l'adresse publiée :

- [ ] La partie d'exemple se charge et Stockfish analyse (pas de message d'erreur).
- [ ] Importer un pseudo Chess.com ou Lichess fonctionne.
- [ ] Les pages À propos et Confidentialité affichent votre dépôt, l'hébergeur et le contact (aucun texte entre crochets).
- [ ] Le bouton **Installer** apparaît (ou l'icône d'installation dans la barre d'adresse).
- [ ] Mode hors ligne : ouvrez le site, laissez-le charger, coupez le réseau (F12 → onglet Réseau → « Hors connexion »), rechargez : le site doit s'ouvrir et analyser. **Ce test n'a jamais pu être fait pendant le développement.** S'il échoue, ne l'annoncez pas et dites-le-moi.
- [ ] Sur un téléphone : la page est lisible, l'analyse se termine en mode Express.
- [ ] Contrôle des en-têtes de sécurité : https://securityheaders.com avec votre adresse (viser A ou mieux).

## Étape 6 — Avant d'annoncer

- [ ] Relire `marketing/PLAN.md` et remplacer les jetons `[URL-DU-SITE]` et `[URL-DU-DEPOT]` dans les textes que vous utiliserez.
- [ ] Ajouter 3 captures d'écran au dépôt GitHub (README) ; flouter les pseudos de tiers.
- [ ] Relire les conditions d'utilisation de Chess.com et de Lichess (import de parties).
- [ ] Suivre le calendrier du plan marketing : d'abord quelques retours privés, ensuite les communautés.

## Plus tard (optionnel)

- Nom de domaine perso (environ 10 €/an) : facultatif, `*.pages.dev` est gratuit.
- Statistiques de visites sans cookie (Plausible, Umami) : à déclarer dans la page Confidentialité.
