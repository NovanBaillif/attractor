// Relecture du 08/12/2026, point 4 : les appels de deploy.mjs vers Vercel ont un délai limite et trois essais.
// Faux réseau seulement : aucun appel réel, aucune clé.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appelVercel} from './deploy-reseau.mjs';

const URL_ESSAI = 'https://api.vercel.com/v2/files?teamId=essai';
const reponse = status => ({ok: status < 400, status});
const sansPause = {pause: async () => {}};

test('erreur réseau puis délai dépassé : troisième essai réussi, attente croissante, un délai à chaque essai', async () => {
  const signaux = [], attentes = [];
  let n = 0;
  const r = await appelVercel(URL_ESSAI, {method: 'POST'}, {pause: async ms => { attentes.push(ms); }, fetchImpl: async (url, options) => {
    signaux.push(options.signal);
    n++;
    if (n === 1) throw TypeError('fetch failed');
    if (n === 2) throw new DOMException('délai', 'TimeoutError');
    return reponse(200);
  }});
  assert.equal(r.status, 200);
  assert.equal(n, 3);
  assert.deepEqual(attentes, [3000, 6000]);
  assert.ok(signaux.every(s => s instanceof AbortSignal), 'chaque essai porte un délai limite');
});

test('trois échecs réseau : erreur claire, sans en-tête ni clé dans le message', async () => {
  let n = 0;
  await assert.rejects(
    appelVercel(URL_ESSAI, {headers: {Authorization: 'Bearer secret-de-test'}}, {...sansPause, fetchImpl: async () => { n++; throw TypeError('fetch failed'); }}),
    e => /erreur réseau après 3 essais/.test(e.message) && !e.message.includes('secret-de-test'));
  assert.equal(n, 3);
});

test('délai réel dépassé : le fetch pendu est coupé', async () => {
  const pendu = (url, options) => new Promise((_, refuse) => options.signal.addEventListener('abort', () => refuse(options.signal.reason)));
  await assert.rejects(appelVercel(URL_ESSAI, {}, {...sansPause, delai: 20, fetchImpl: pendu}), /délai de 0.02 s dépassé après 3 essais/);
});

test('réponse passagère (503, 429) réessayée ; refus net (403) rendu tout de suite', async () => {
  let n = 0;
  const r = await appelVercel(URL_ESSAI, {}, {...sansPause, fetchImpl: async () => reponse(++n === 1 ? 503 : n === 2 ? 429 : 200)});
  assert.equal(r.status, 200); assert.equal(n, 3);
  n = 0;
  const refus = await appelVercel(URL_ESSAI, {}, {...sansPause, fetchImpl: async () => { n++; return reponse(403); }});
  assert.equal(refus.status, 403); assert.equal(n, 1);
});

test('deploy.mjs passe tous ses appels par appelVercel et garde le verrou de production intact', () => {
  const source = readFileSync(new URL('./deploy.mjs', import.meta.url), 'utf8');
  assert.equal((source.match(/\bfetch\(/g) || []).length, 0, 'aucun fetch direct');
  assert.ok((source.match(/appelVercel\(/g) || []).length >= 2);
  assert.ok(source.includes("target:process.env.ATTRACTOR_DEPLOY_PRODUCTION==='yes'?'production':undefined"));
});
