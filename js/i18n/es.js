/** Diccionario español : ensamblado a partir de los archivos de parts/ (uno por dominio). */
import { es as html } from "./parts/html.js";
import { es as stats } from "./parts/stats.js";
import { es as analysis } from "./parts/analysis.js";
import { es as profile } from "./parts/profile.js";

export default { ...html, ...stats, ...analysis, ...profile };
