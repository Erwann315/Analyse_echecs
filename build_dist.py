"""Prépare le dossier `dist/` : uniquement ce qui doit être PUBLIÉ en ligne.

  python build_dist.py --source-url https://github.com/<toi>/<depot> --host "Nom de l'hébergeur" --contact "adresse@exemple.fr"
  python build_dist.py --draft          (essai : écrit dans dist-draft/, jamais à publier)

Garde-fous : le script s'arrête, sans rien laisser dans dist/, si
  - un fichier tiers (vendor/, fonts/, assets/) a changé (empreintes SHA-256, voir check_vendor.py) ;
  - le lien vers le code source, l'hébergeur ou le contact manquent (GPL, LCEN, RGPD) — sauf avec --draft ;
  - un fichier à publier a une extension non prévue (.env, .bak, .py…) ;
  - un fichier de code ou de style charge une adresse extérieure non autorisée.

Jamais publiés : serve.py, tests/, check_vendor.py, build_dist.py, vendor.sha256, .claude/, netlify.toml.
"""
import argparse
import hashlib
import json
import re
import shutil
import sys
from html import escape
from pathlib import Path

import check_vendor

ROOT = Path(__file__).resolve().parent
PLACEHOLDER = "[URL-DU-DEPOT]"
HOST_TOKEN, CONTACT_TOKEN = "[HEBERGEUR]", "[CONTACT]"

PUBLISH_FILES = ["index.html", "_headers", "README.md", "LICENSE", "CREDITS.md", "sw.js", "manifest.webmanifest"]
PUBLISH_DIRS = ["css", "js", "assets", "icons", "vendor", "fonts"]
ALLOWED_EXT = {".html", ".js", ".css", ".woff2", ".svg", ".png", ".txt", ".tsv", ".wasm", ".md", ".json", ".webmanifest", ""}  # "" : LICENSE, _headers

# Fichiers qui peuvent CHARGER quelque chose : on y vérifie toutes les adresses. Les textes de licence (.txt, .md) et
# les bibliothèques de vendor/ (déjà verrouillées par leurs empreintes) citent des liens de documentation : exclus du contrôle.
SCANNED_EXT = {".html", ".js", ".css", ".svg", ""}
ALLOWED_HOSTS = {"api.chess.com", "lichess.org", "github.com", "fonts.google.com", "www.w3.org"}
URL = re.compile(r"https?://([A-Za-z0-9.-]+)", re.I)

# Adresses : ASCII seulement (une lettre cyrillique ou pleine chasse imiterait « github.com »).
RE_URL = re.compile(r"https://[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(/[A-Za-z0-9._~/-]*)?", re.A | re.I)
RE_TEXT = re.compile(r"[\w .,@'()/:+&-]{1,200}", re.A)


def fail(msg: str, tmp: Path | None = None) -> None:
    if tmp and tmp.exists():
        shutil.rmtree(tmp)  # jamais de dist/ à moitié construit qui pourrait être téléversé par erreur
    print(f"ERREUR : {msg}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-url", help="adresse https du dépôt public du code source")
    ap.add_argument("--host", help="nom et adresse de l'hébergeur (mention légale)")
    ap.add_argument("--contact", help="adresse de contact pour les questions de confidentialité")
    ap.add_argument("--draft", action="store_true", help="essai : garde les mentions à renseigner (dossier dist-draft/)")
    args = ap.parse_args()

    final = ROOT / ("dist-draft" if args.draft else "dist")
    tmp = ROOT / (final.name + ".tmp")

    if check_vendor.main() != 0:
        fail("des fichiers tiers ont changé : vérifiez-les avant de publier (python check_vendor.py).")

    url = args.source_url
    if url and not RE_URL.fullmatch(url):
        fail("--source-url doit être une adresse https simple (lettres, chiffres, . - _ / ; pas d'accents).")
    for name, value in (("--host", args.host), ("--contact", args.contact)):
        if value and not RE_TEXT.fullmatch(value):
            fail(f"{name} : 200 caractères maximum, lettres ASCII, chiffres et ponctuation simple seulement.")
    if not (url and args.host and args.contact) and not args.draft:
        fail("donnez --source-url, --host et --contact (GPL, mentions légales, confidentialité), ou --draft pour un essai.")

    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir()
    for name in PUBLISH_FILES:
        shutil.copy2(ROOT / name, tmp / name)
    for name in PUBLISH_DIRS:
        shutil.copytree(ROOT / name, tmp / name, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))

    index = tmp / "index.html"
    html = index.read_text(encoding="utf-8")
    for token, value in ((PLACEHOLDER, url), (HOST_TOKEN, args.host), (CONTACT_TOKEN, args.contact)):
        if value:
            html = html.replace(token, escape(value, quote=True))  # échappé : aucune injection possible dans la page
    index.write_text(html, encoding="utf-8", newline="\n")

    # Liste blanche d'extensions + contrôle des adresses extérieures
    for p in sorted(tmp.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(tmp)
        if p.suffix.lower() not in ALLOWED_EXT or p.name.startswith(".") or "~" in p.name:
            fail(f"fichier non prévu dans la publication : {rel.as_posix()}", tmp)
        if p.suffix.lower() in SCANNED_EXT and rel.parts[0] != "vendor" and p.name != "LICENSE":
            for host in URL.findall(p.read_text(encoding="utf-8", errors="ignore")):
                if host.lower() not in ALLOWED_HOSTS:
                    fail(f"{rel.as_posix()} mentionne une adresse extérieure non autorisée : {host}", tmp)

    # Service worker : liste des fichiers à garder hors ligne + version = empreinte de leur contenu
    # (une version différente = un nouveau cache, donc les visiteurs reçoivent la mise à jour).
    skip = {"sw.js", "_headers", "README.md", "CREDITS.md", "LICENSE"}
    cached = sorted(p.relative_to(tmp).as_posix() for p in tmp.rglob("*")
                    if p.is_file() and p.name not in skip and "licenses" not in p.parts and "LICENSES" not in p.parts)
    digest = hashlib.sha256()
    for name in cached:
        digest.update(name.encode() + (tmp / name).read_bytes())
    (tmp / "sw-config.js").write_text(
        f'self.SW_VERSION = "{digest.hexdigest()[:12]}";\nself.SW_PRECACHE = {json.dumps(cached)};\n', encoding="utf-8", newline="\n")

    if final.exists():
        shutil.rmtree(final)
    tmp.rename(final)

    files = [p for p in final.rglob("*") if p.is_file()]
    print(f"{final.name}/ prêt : {len(files)} fichiers, {sum(p.stat().st_size for p in files) / 1e6:.1f} Mo")
    left = [t for t in (PLACEHOLDER, HOST_TOKEN, CONTACT_TOKEN) if t in (final / "index.html").read_text(encoding="utf-8")]
    if left:
        print(f"ATTENTION (--draft) : {', '.join(left)} n'est pas renseigné. Ne publiez JAMAIS ce dossier.")


if __name__ == "__main__":
    main()
