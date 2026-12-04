/** Dictionnaire anglais : assemblé à partir des fichiers de parts/ (un par domaine). */
import { en as html } from "./parts/html.js";
import { en as stats } from "./parts/stats.js";
import { en as analysis } from "./parts/analysis.js";
import { en as profile } from "./parts/profile.js";

export default { ...html, ...stats, ...analysis, ...profile };
