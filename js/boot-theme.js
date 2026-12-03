// Script minuscule, chargé de façon bloquante dans <head> : il applique le
// style et le thème mémorisés AVANT le premier affichage (pas de « flash »).
// Fichier externe car la CSP interdit les scripts en ligne.
(function () {
  var root = document.documentElement;
  try {
    var s = JSON.parse(localStorage.getItem("analyse:settings") || "{}");
    // Liste blanche : une valeur inconnue (stockage corrompu) est ignorée.
    var theme = s.theme === "light" || s.theme === "dark" ? s.theme : matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    root.dataset.style = ["laiton", "aurore", "papier", "bordeaux", "ocean"].indexOf(s.style) >= 0 ? s.style : "laiton";
    root.dataset.theme = theme;
  } catch (e) {
    root.dataset.style = "laiton";
    root.dataset.theme = "dark";
  }
})();
