// Relecture du 08/12/2026, point 4 : les appels de deploy.mjs vers Vercel ont un délai limite et trois essais.
// Faux réseau seulement : aucun appel réel, aucune clé.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appelVercel,appelPour,creerDeploiement} from './deploy-reseau.mjs';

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

test('deploy.mjs passe tous ses appels par appelVercel ou appelPour et garde le verrou de production intact', () => {
  const source = readFileSync(new URL('./deploy.mjs', import.meta.url), 'utf8');
  assert.equal((source.match(/\bfetch\(/g) || []).length, 0, 'aucun fetch direct');
  assert.ok((source.match(/appelVercel\(/g) || []).length >= 1, 'envoi des fichiers');
  assert.equal((source.match(/appelPour\(method,path\)\(/g) || []).length, 1, 'les appels de vercel() passent par appelPour');
  assert.ok(source.includes("target:process.env.ATTRACTOR_DEPLOY_PRODUCTION==='yes'?'production':undefined"));
});

// Relecture du 08/12, point 2 : créer un déploiement n'est jamais réessayé (Vercel l'a peut-être déjà créé).
test('création du déploiement : délai dépassé, erreur réseau ou 5xx, un seul essai et un message qui renvoie à la liste', async () => {
  const URL_CREATION = 'https://api.vercel.com/v13/deployments?teamId=essai';
  const creer = appelPour('POST', '/v13/deployments?teamId=essai');
  assert.equal(creer, creerDeploiement);
  for (const panne of [
    async () => { throw new DOMException('délai', 'TimeoutError'); },
    async () => { throw TypeError('fetch failed'); },
    async () => reponse(502),
    async () => reponse(500),
  ]) {
    let n = 0;
    await assert.rejects(creer(URL_CREATION, {method: 'POST', headers: {Authorization: 'Bearer secret-de-test'}}, {fetchImpl: async (...a) => { n++; return panne(...a); }}),
      e => /pas de nouvel essai/.test(e.message) && /vérifier la liste des déploiements/.test(e.message) && !e.message.includes('secret-de-test'));
    assert.equal(n, 1, 'un seul essai');
  }
  // Délai réel : le fetch pendu est coupé, toujours sans second essai.
  let n = 0;
  const pendu = (url, options) => { n++; return new Promise((_, refuse) => options.signal.addEventListener('abort', () => refuse(options.signal.reason))); };
  await assert.rejects(creer(URL_CREATION, {method: 'POST'}, {delai: 20, fetchImpl: pendu}), /délai de 0.02 s dépassé, pas de nouvel essai/);
  assert.equal(n, 1);
  // Réponse nette (200 ou 400) : rendue telle quelle à l'appelant.
  assert.equal((await creer(URL_CREATION, {}, {fetchImpl: async () => reponse(200)})).status, 200);
  assert.equal((await creer(URL_CREATION, {}, {fetchImpl: async () => reponse(400)})).status, 400);
});

test('les autres appels gardent leurs essais répétés : lecture d un déploiement, envoi des fichiers', async () => {
  for (const [method, path] of [['GET', '/v13/deployments/dpl_essai?teamId=essai'], ['POST', '/v2/files?teamId=essai'], ['POST', '/v10/projects/p/env?teamId=essai']]) {
    const appel = appelPour(method, path);
    assert.equal(appel, appelVercel, method + ' ' + path);
    let n = 0;
    const r = await appel('https://api.vercel.com' + path, {method}, {...sansPause, fetchImpl: async () => { n++; if (n < 3) throw TypeError('fetch failed'); return reponse(200); }});
    assert.equal(r.status, 200); assert.equal(n, 3, 'trois essais');
  }
});
