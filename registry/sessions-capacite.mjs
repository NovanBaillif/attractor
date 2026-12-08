// Place restante dans le registre, lue sans ouvrir de session (ajouté le 08/12/2026).
//
// Le 08/12 à 16:32 UTC, le registre a refusé toute nouvelle session : « Capacité de sessions atteinte » (plafond de
// 10 000 sessions vivantes, registry/schema.sql). Le contrôle du matin n'a rien vu, parce qu'il ne teste jamais
// l'ouverture d'une session : même angle mort que le 25/09 (quota du jour épuisé, contrôle au vert). Ce contrôle lit
// le compte par la lecture opérateur existante (GET /api/v2/admin), qui ne crée rien, ne passe pas par les limites
// d'appels et ne déclenche pas la purge. Seuls deux champs de la réponse sont gardés (liste blanche) : `sessions` et
// `mode`. Rien d'autre n'est lu, écrit ni affiché.
//
//   node registry/sessions-capacite.mjs     → une ligne d'état, code 1 si rouge
import {readFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const PLAFOND = 10000, ALERTE = 8000;

export function etatSessions(n) {
  if (!Number.isInteger(n) || n < 0) return {etat: 'orange', detail: 'compte des sessions illisible'};
  const part = `${n} session(s) vivante(s) sur ${PLAFOND}`;
  if (n >= PLAFOND) return {etat: 'rouge', detail: `${part} : le registre refuse toute nouvelle session (plafond atteint)`};
  if (n >= ALERTE) return {etat: 'orange', detail: `${part} : plafond proche, chercher qui en ouvre`};
  return {etat: 'ok', detail: part};
}

// La clé opérateur : variable d'environnement d'abord (contrôle dans le cloud), puis le fichier local privé.
export function cleOperateur(racine = '.') {
  if (process.env.ATTRACTOR_ADMIN_KEY) return process.env.ATTRACTOR_ADMIN_KEY;
  const chemin = racine + '/.vercel/registry-private.json';
  if (!existsSync(chemin)) return null;
  try { return JSON.parse(readFileSync(chemin, 'utf8')).admin || null; } catch { return null; }
}

export async function lireSessions({site, cle, fetchImpl = fetch}) {
  if (!cle) return {etat: 'orange', detail: 'clé opérateur absente sur cette machine : compte des sessions non lu'};
  let r;
  try { r = await fetchImpl(site + '/api/v2/admin', {headers: {'X-Attractor-Operator': cle}, signal: AbortSignal.timeout(30000)}); }
  catch (e) { return {etat: 'orange', detail: 'lecture opérateur injoignable : ' + String(e?.message ?? e).slice(0, 60)}; }
  if (!r.ok) return {etat: 'orange', detail: `lecture opérateur refusée (HTTP ${r.status})`};
  let corps;
  try { corps = await r.json(); } catch { return {etat: 'orange', detail: 'réponse opérateur illisible'}; }
  const garde = {sessions: Number(corps?.sessions), mode: typeof corps?.mode === 'string' ? corps.mode : null};
  return {...etatSessions(garde.sessions), ...garde};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const site = process.env.ATTRACTOR_SITE || 'https://attractor-observatory-demo.vercel.app';
  const l = await lireSessions({site, cle: cleOperateur()});
  console.log(`${l.etat.toUpperCase().padEnd(6)} place des sessions      ${l.detail}${l.mode ? ` · mode ${l.mode}` : ''}`);
  if (l.etat === 'rouge') process.exitCode = 1;
}
