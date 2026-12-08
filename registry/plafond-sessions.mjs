// Le plafond des sessions vivantes n'est écrit qu'à un endroit : la fonction public.attractor_rpc (registry/schema.sql,
// variable plafond_sessions). Décision du 08/12/2026 : 20 000 jusqu'au 08/01/2027 00:00 UTC, puis 10 000, sans nouveau
// déploiement. L'opération 'admin' donne le plafond en vigueur avec le compte ; le point de santé public et l'alarme
// (registry/sessions-capacite.mjs) le lisent là, et n'en gardent aucune copie.
//
// Seule exception : une base dont la fonction date d'avant cette migration ne renvoie pas le plafond. Elle refuse
// alors à 10 000, en dur dans l'ancienne fonction ; on le lit donc comme tel jusqu'au passage de la migration
// (node registry/quota-db.mjs apply). Ce n'est pas un second réglage : la ligne pourra partir une fois la base à jour.
export const PLAFOND_ANCIENNE_FONCTION = 10000;
export const PART_CHARGEE = 0.8;

// Le plafond donné par la base, ou celui de l'ancienne fonction s'il manque ; null si la réponse est illisible.
export function plafondEnVigueur(reponseAdmin) {
  const p = reponseAdmin?.plafond_sessions;
  if (p == null) return PLAFOND_ANCIENNE_FONCTION;
  const n = Number(p);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// « ok », « chargée » (80 % du plafond en vigueur ou plus) ou « pleine » ; null si le compte ou le plafond manque.
export function etatCapacite(n, plafond) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
  if (!Number.isInteger(plafond) || plafond <= 0) return null;
  return n >= plafond ? 'pleine' : n >= plafond * PART_CHARGEE ? 'chargée' : 'ok';
}
