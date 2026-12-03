"""Serveur de développement local pour Analysé.

Usage :  python serve.py  [port] [--root dossier]      (par défaut 8080, dossier du projet)
Puis ouvrir http://localhost:8080

Pourquoi un script plutôt que `python -m http.server` ?
  1. En-têtes de sécurité (CSP, COOP/COEP, nosniff…) identiques à ceux
     qu'on mettra en production sur le CDN.
  2. COOP/COEP rendent la page « cross-origin isolated » : cela permettra
     plus tard d'activer Stockfish multi-thread (SharedArrayBuffer).
  3. Types MIME forcés : sous Windows, le registre peut annoncer un mauvais
     type pour .js, et le .wasm doit être servi en application/wasm.
"""
from __future__ import annotations

import os
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent

# Politique de sécurité du contenu : seuls nos propres scripts s'exécutent,
# et la page ne peut contacter que Chess.com et Lichess.
CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self' https://api.chess.com https://lichess.org",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
])


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
        ".tsv": "text/tab-separated-values; charset=utf-8",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
    }

    # Ne pas révéler la version de Python (information utile à un attaquant).
    server_version = "Analyse"
    sys_version = ""

    # LISTE BLANCHE : seuls ces éléments de la racine sont servis (tout le reste → 404).
    # Plus sûr qu'une liste noire, contournable par la casse, un point final ou un flux NTFS (« :$DATA »).
    ALLOWED = {"index.html", "README.md", "LICENSE", "CREDITS.md", "sw.js", "sw-config.js", "manifest.webmanifest", "js", "css", "assets", "icons", "vendor", "fonts", "tests"}  # « tests » : serveur de développement seulement
    HOSTS = {"localhost", "127.0.0.1"}

    def _is_blocked(self) -> bool:
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        parts = [p for p in unquote(path).replace("\\", "/").split("/") if p]
        if not parts:
            return False  # la racine « / » sert index.html
        bad = any(p.startswith(".") or ":" in p or p != p.rstrip(". ") for p in parts)
        return bad or parts[0] not in self.ALLOWED

    # Une connexion qui n'envoie rien est fermée après 10 s (sinon 150 connexions muettes épuisent le serveur).
    timeout = 10

    def send_head(self):
        # Octet nul (« %00 ») : refusé net, il fait échouer l'accès aux fichiers sans réponse propre.
        if "\x00" in unquote(self.path):
            self.send_error(400, "Requête invalide")
            return None
        # Un seul en-tête Host : deux valeurs contradictoires servent à tromper les proxys.
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1:
            self.send_error(400, "Requête invalide")
            return None
        # En-tête Host contrôlé : empêche un site malveillant de lire ce serveur via « DNS rebinding ».
        if hosts[0].rsplit(":", 1)[0] not in self.HOSTS:
            self.send_error(421, "Hôte non autorisé")
            return None
        if self._is_blocked():
            self.send_error(404, "Introuvable")
            return None
        return super().send_head()

    def list_directory(self, path):
        # Pas de listing des dossiers : il dévoilerait toute l'arborescence.
        self.send_error(404, "Introuvable")
        return None

    def end_headers(self) -> None:
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")  # doublon de frame-ancestors pour les vieux navigateurs
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=(), payment=(), display-capture=(), serial=(), bluetooth=(), hid=(), midi=(), accelerometer=(), gyroscope=(), clipboard-read=()")
        # En dev : pas de cache, pour voir chaque modification immédiatement.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:  # journal plus sobre
        sys.stderr.write(f"[analyse] {self.address_string()} {fmt % args}\n")


def main() -> None:
    # La console Windows (cp1252) ne sait pas afficher « → » : on force l'UTF-8.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    port = int(args[0] if args else os.environ.get("PORT", 8080))
    # --root dist : sert le dossier de publication (pour tester le site tel qu'il sera en ligne, service worker compris)
    root = ROOT / sys.argv[sys.argv.index("--root") + 1] if "--root" in sys.argv else ROOT
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(root)))
    print(f"Analysé → http://localhost:{port}  (Ctrl+C pour arrêter)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
