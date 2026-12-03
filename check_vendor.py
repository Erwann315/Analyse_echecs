"""Intégrité des fichiers tiers (vendor/, fonts/, assets/).

Les modules ES et les Workers n'ont pas de SRI : un fichier modifié (compromission de la chaîne
d'approvisionnement) s'exécuterait sans alerte. Ce script compare l'empreinte SHA-256 de chaque
fichier à celle de vendor.sha256.

  python check_vendor.py --init   enregistre les empreintes (APRÈS les avoir comparées
                                   à celles des versions officielles sur npm / GitHub)
  python check_vendor.py          vérifie ; code de sortie 1 si un fichier a changé

Limite honnête : vendor.sha256 est dans le même dossier que ce qu'il protège. Il protège contre l'accident
et la modification distraite, pas contre quelqu'un qui peut modifier les deux fichiers à la fois.
"""
import hashlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOCK = ROOT / "vendor.sha256"
WATCHED = ("vendor", "fonts", "assets", "icons")


def digests() -> dict[str, str]:
    return {
        p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for d in WATCHED
        for p in sorted((ROOT / d).rglob("*"))
        if p.is_file()
    }


def main() -> int:
    current = digests()
    if "--init" in sys.argv:
        LOCK.write_text("".join(f"{h}  {name}\n" for name, h in current.items()), encoding="utf-8")
        print(f"{len(current)} empreintes enregistrées dans {LOCK.name}")
        return 0
    if not LOCK.exists():
        print(f"ERREUR : {LOCK.name} est absent. Lancez d'abord : python check_vendor.py --init", file=sys.stderr)
        return 1
    expected = {}
    for line in LOCK.read_text(encoding="utf-8").splitlines():
        if line.strip():
            digest, name = line.split("  ", 1)
            expected[name.strip()] = digest
    problems = [n for n in sorted(set(expected) | set(current)) if expected.get(n) != current.get(n)]
    for n in problems:
        print("MODIFIÉ / AJOUTÉ / MANQUANT :", n)
    print(f"OK : {len(current)} fichiers tiers intacts." if not problems else f"{len(problems)} écart(s) : des fichiers tiers ont changé !")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
