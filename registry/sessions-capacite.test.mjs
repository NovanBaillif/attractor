// Le contrôle de la place des sessions, éprouvé avec de faux chiffres (08/12/2026) : aucun appel réseau réel.
import test from 'node:test';
import assert from 'node:assert/strict';
import {etatSessions, lireSessions} from './sessions-capacite.mjs';

const faux = (corps, status = 200) => async (url, options) => {
  assert.equal(url, 'https://site.example/api/v2/admin');
  assert.equal(options.headers['X-Attractor-Operator'], 'cle-de-test');
  return {ok: status < 400, status, json: async () => corps};
};

test('seuils : vert sous 8 000, orange de 8 000 à 9 999, rouge à 10 000 et au-delà', () => {
  assert.equal(etatSessions(0).etat, 'ok');
  assert.equal(etatSessions(7999).etat, 'ok');
  assert.equal(etatSessions(8000).etat, 'orange');
  assert.equal(etatSessions(9999).etat, 'orange');
  assert.equal(etatSessions(10000).etat, 'rouge');
  assert.match(etatSessions(10000).detail, /refuse toute nouvelle session/);
  assert.equal(etatSessions(12000).etat, 'rouge');
  assert.equal(etatSessions(NaN).etat, 'orange');
});

test('lecture opérateur simulée : le faux chiffre donne la bonne couleur, seuls sessions et mode sont gardés', async () => {
  const site = 'https://site.example', cle = 'cle-de-test';
  const plein = await lireSessions({site, cle, fetchImpl: faux({sessions: 10000, mode: 'NORMAL', events: [{user_agent: 'privé'}]})});
  assert.equal(plein.etat, 'rouge');
  assert.deepEqual(Object.keys(plein).sort(), ['detail', 'etat', 'mode', 'sessions']);
  assert.equal(JSON.stringify(plein).includes('privé'), false);
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 8500, mode: 'NORMAL'})})).etat, 'orange');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 560, mode: 'NORMAL'})})).etat, 'ok');
});

test('sans clé, refusé ou injoignable : orange, jamais vert', async () => {
  assert.equal((await lireSessions({site: 'https://site.example', cle: null, fetchImpl: () => { throw Error('ne doit pas appeler'); }})).etat, 'orange');
  assert.equal((await lireSessions({site: 'https://site.example', cle: 'cle-de-test', fetchImpl: faux({error: 'Accès opérateur requis.'}, 401)})).etat, 'orange');
  assert.equal((await lireSessions({site: 'https://site.example', cle: 'cle-de-test', fetchImpl: async () => { throw Error('réseau coupé'); }})).etat, 'orange');
});
