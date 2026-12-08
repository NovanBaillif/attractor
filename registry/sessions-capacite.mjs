// Place restante dans le registre, lue sans ouvrir de session (ajouté le 08/12/2026).
//
// Le 08/12 à 16:32 UTC, le registre a refusé toute nouvelle session : « Capacité de sessions atteinte » (plafond de
// 10 000 sessions vivantes, registry/schema.sql). Le contrôle du matin n'a rien vu, parce qu'il ne teste jamais
// l'ouverture d'une session : même angle mort que le 25/09 (quota du jour épuisé, contrôle au vert). Ce contrôle lit
// le compte par la lecture opérateur existante (GET /api/v2/admin), qui ne crée rien, ne passe pas par les limites
// d'appels et ne déclenche pas la purge. Seuls trois champs de la réponse sont gardés (liste blanche) : `sessions`,
// `plafond_sessions` (le plafond en vigueur, écrit dans la base seulement : registry/plafond-sessions.mjs) et `mode`.
// Rien d'autre n'est lu, écrit ni affiché. Orange dès 80 % du plafond en vigueur, rouge au plafond.
//
// Sans la clé (contrôle du matin dans le cloud : décision du 08/12, la clé opérateur ne va pas dans GitHub), le
// contrôle lit le point de santé public (GET /api/v2/health) et n'en garde que `capacite_sessions` (« ok »,
// « chargée » dès 80 %, « pleine ») et `mode`. Ce champ ne donne aucun compteur exact, n'ouvre aucune session et ne
// passe dans aucun quota (registry/capacite-publique.test.mjs).
//
//   node registry/sessions-capacite.mjs     → une ligne d'état, code 1 si rouge
import {readFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {etatCapacite, plafondEnVigueur} from './plafond-sessions.mjs';

const COULEUR = {'ok': 'ok', 'chargée': 'orange', 'pleine': 'rouge'};

// n : sessions vivantes ; plafond : celui que la base donne (registry/plafond-sessions.mjs, plafondEnVigueur).
export function etatSessions(n, plafond) {
  if (!Number.isInteger(n) || n < 0) return {etat: 'orange', detail: 'compte des sessions illisible'};
  if (!Number.isInteger(plafond) || plafond <= 0) return {etat: 'orange', detail: 'plafond en vigueur illisible'};
  const part = `${n} session(s) vivante(s) sur ${plafond}`, etat = COULEUR[etatCapacite(n, plafond)];
  if (etat === 'rouge') return {etat, detail: `${part} : le registre refuse toute nouvelle session (plafond atteint)`};
  if (etat === 'orange') return {etat, detail: `${part} : plafond proche, chercher qui en ouvre`};
  return {etat: 'ok', detail: part};
}

// La clé opérateur : variable d'environnement d'abord (contrôle dans le cloud), puis le fichier local privé.
export function cleOperateur(racine = '.') {
  if (process.env.ATTRACTOR_ADMIN_KEY) return process.env.ATTRACTOR_ADMIN_KEY;
  const chemin = racine + '/.vercel/registry-private.json';
  if (!existsSync(chemin)) return null;
  try { return JSON.parse(readFileSync(chemin, 'utf8')).admin || null; } catch { return null; }
}

const ETATS_PUBLICS = {
  'ok': {etat: 'ok', detail: 'moins de 80 % du plafond (point de santé public)'},
  'chargée': {etat: 'orange', detail: '80 % du plafond en vigueur atteint (point de santé public) : chercher qui en ouvre'},
  'pleine': {etat: 'rouge', detail: 'plafond atteint (point de santé public) : le registre refuse toute nouvelle session'},
};

// Sans clé : seul l'état public de capacité, jamais un compteur.
export async function lireCapacitePublique({site, fetchImpl = fetch}) {
  let r;
  try { r = await fetchImpl(site + '/api/v2/health', {signal: AbortSignal.timeout(30000)}); }
  catch (e) { return {etat: 'orange', detail: 'point de santé injoignable : ' + String(e?.message ?? e).slice(0, 60)}; }
  if (!r.ok) return {etat: 'orange', detail: `point de santé refusé (HTTP ${r.status})`};
  let corps;
  try { corps = await r.json(); } catch { return {etat: 'orange', detail: 'point de santé illisible'}; }
  const mode = typeof corps?.mode === 'string' ? corps.mode : null;
  const connu = ETATS_PUBLICS[corps?.capacite_sessions];
  return {...(connu ?? {etat: 'orange', detail: 'capacité des sessions absente du point de santé public'}), mode};
}

export async function lireSessions({site, cle, fetchImpl = fetch}) {
  if (!cle) return lireCapacitePublique({site, fetchImpl});
  let r;
  try { r = await fetchImpl(site + '/api/v2/admin', {headers: {'X-Attractor-Operator': cle}, signal: AbortSignal.timeout(30000)}); }
  catch (e) { return {etat: 'orange', detail: 'lecture opérateur injoignable : ' + String(e?.message ?? e).slice(0, 60)}; }
  if (!r.ok) return {etat: 'orange', detail: `lecture opérateur refusée (HTTP ${r.status})`};
  let corps;
  try { corps = await r.json(); } catch { return {etat: 'orange', detail: 'réponse opérateur illisible'}; }
  const garde = {sessions: Number(corps?.sessions), plafond_sessions: plafondEnVigueur(corps), mode: typeof corps?.mode === 'string' ? corps.mode : null};
  return {...etatSessions(garde.sessions, garde.plafond_sessions), ...garde};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const site = process.env.ATTRACTOR_SITE || 'https://attractor-observatory-demo.vercel.app';
  const l = await lireSessions({site, cle: cleOperateur()});
  console.log(`${l.etat.toUpperCase().padEnd(6)} place des sessions      ${l.detail}${l.mode ? ` · mode ${l.mode}` : ''}`);
  if (l.etat === 'rouge') process.exitCode = 1;
}
