// Le contrôle de la place des sessions, éprouvé avec de faux chiffres (08/12/2026) : aucun appel réseau réel.
import test from 'node:test';
import assert from 'node:assert/strict';
import {etatSessions, lireSessions} from './sessions-capacite.mjs';

const faux = (corps, status = 200) => async (url, options) => {
  assert.equal(url, 'https://site.example/api/v2/admin');
  assert.equal(options.headers['X-Attractor-Operator'], 'cle-de-test');
  return {ok: status < 400, status, json: async () => corps};
};

test('seuils sur le plafond en vigueur : avant le 08/01 (20 000), orange à 16 000, rouge à 20 000', () => {
  assert.equal(etatSessions(0, 20000).etat, 'ok');
  assert.equal(etatSessions(15999, 20000).etat, 'ok');
  assert.equal(etatSessions(16000, 20000).etat, 'orange');
  assert.equal(etatSessions(19999, 20000).etat, 'orange');
  assert.equal(etatSessions(20000, 20000).etat, 'rouge');
  assert.match(etatSessions(20000, 20000).detail, /sur 20000 : le registre refuse toute nouvelle session/);
});

test('seuils sur le plafond en vigueur : après le 08/01 (10 000), orange à 8 000, rouge à 10 000', () => {
  assert.equal(etatSessions(7999, 10000).etat, 'ok');
  assert.equal(etatSessions(8000, 10000).etat, 'orange');
  assert.equal(etatSessions(9999, 10000).etat, 'orange');
  assert.equal(etatSessions(10000, 10000).etat, 'rouge');
  assert.equal(etatSessions(12000, 10000).etat, 'rouge');
  assert.equal(etatSessions(NaN, 10000).etat, 'orange');
  assert.equal(etatSessions(10, null).etat, 'orange');
});

test('lecture opérateur simulée : le faux chiffre donne la bonne couleur, seuls sessions et mode sont gardés', async () => {
  const site = 'https://site.example', cle = 'cle-de-test';
  const plein = await lireSessions({site, cle, fetchImpl: faux({sessions: 20000, plafond_sessions: 20000, mode: 'NORMAL', events: [{user_agent: 'privé'}]})});
  assert.equal(plein.etat, 'rouge');
  assert.deepEqual(Object.keys(plein).sort(), ['detail', 'etat', 'mode', 'plafond_sessions', 'sessions']);
  assert.equal(JSON.stringify(plein).includes('privé'), false);
  // Avant le 08/01, 12 000 est loin du plafond ; après, le même compte est rouge.
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 12000, plafond_sessions: 20000, mode: 'NORMAL'})})).etat, 'ok');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 17000, plafond_sessions: 20000, mode: 'NORMAL'})})).etat, 'orange');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 12000, plafond_sessions: 10000, mode: 'NORMAL'})})).etat, 'rouge');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 8500, plafond_sessions: 10000, mode: 'NORMAL'})})).etat, 'orange');
  // Base d'avant la migration : pas de plafond renvoyé, c'est celui de l'ancienne fonction (10 000).
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 10000, mode: 'NORMAL'})})).etat, 'rouge');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 8500, mode: 'NORMAL'})})).etat, 'orange');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 560, mode: 'NORMAL'})})).etat, 'ok');
  assert.equal((await lireSessions({site, cle, fetchImpl: faux({sessions: 560, plafond_sessions: 'x', mode: 'NORMAL'})})).etat, 'orange');
});

test('sans clé, refusé ou injoignable : orange, jamais vert', async () => {
  assert.equal((await lireSessions({site: 'https://site.example', cle: 'cle-de-test', fetchImpl: faux({error: 'Accès opérateur requis.'}, 401)})).etat, 'orange');
  assert.equal((await lireSessions({site: 'https://site.example', cle: 'cle-de-test', fetchImpl: async () => { throw Error('réseau coupé'); }})).etat, 'orange');
});

// Relecture du 08/12, point 5 : sans clé (contrôle du matin dans le cloud), le champ public du point de santé.
const sante = (corps, status = 200, vus = []) => async (url, options) => {
  vus.push({url, options});
  return {ok: status < 400, status, json: async () => corps};
};

test('sans clé : le champ public donne vert, orange puis rouge, sans clé envoyée ni compteur', async () => {
  const vus = [];
  const lire = corps => lireSessions({site: 'https://site.example', cle: null, fetchImpl: sante(corps, 200, vus)});
  const ok = await lire({mode: 'NORMAL', persistence: true, protocol: '0.2', capacite_sessions: 'ok'});
  assert.equal(ok.etat, 'ok'); assert.equal(ok.mode, 'NORMAL'); assert.match(ok.detail, /point de santé public/);
  assert.equal((await lire({mode: 'NORMAL', capacite_sessions: 'chargée'})).etat, 'orange');
  const plein = await lire({mode: 'NORMAL', capacite_sessions: 'pleine'});
  assert.equal(plein.etat, 'rouge'); assert.match(plein.detail, /refuse toute nouvelle session/);
  assert.ok(vus.every(v => v.url === 'https://site.example/api/v2/health'), 'seul le point de santé public est lu');
  assert.ok(vus.every(v => !JSON.stringify(v.options.headers ?? {}).toLowerCase().includes('operator')), 'aucune clé envoyée');
  assert.ok(vus.every(v => v.options.signal instanceof AbortSignal));
});

test('sans clé : champ absent, inconnu, réponse refusée ou réseau coupé : orange, jamais vert', async () => {
  const lire = (fetchImpl) => lireSessions({site: 'https://site.example', cle: null, fetchImpl});
  assert.equal((await lire(sante({mode: 'NORMAL', persistence: true, protocol: '0.2'}))).etat, 'orange');
  assert.equal((await lire(sante({mode: 'NORMAL', capacite_sessions: 'presque'}))).etat, 'orange');
  assert.equal((await lire(sante({error: 'panne'}, 503))).etat, 'orange');
  assert.equal((await lire(async () => { throw Error('réseau coupé'); })).etat, 'orange');
});

test('avec la clé : la lecture opérateur reste prioritaire, le point de santé n est pas lu', async () => {
  const vus = [];
  const l = await lireSessions({site: 'https://site.example', cle: 'cle-de-test', fetchImpl: async (url, options) => { vus.push(url); return faux({sessions: 9100, mode: 'NORMAL'})(url, options); }});
  assert.equal(l.etat, 'orange'); assert.equal(l.sessions, 9100);
  assert.deepEqual(vus, ['https://site.example/api/v2/admin']);
});
