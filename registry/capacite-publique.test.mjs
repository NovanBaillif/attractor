// Relecture du 08/12/2026, point 5 : le contrôle du matin, dans le cloud, n'a pas la clé opérateur (décision : elle
// n'ira pas dans GitHub). Le point de santé public donne donc un seul champ, `capacite_sessions` : « ok », « chargée »
// (80 % du plafond ou plus) ou « pleine ». Aucun compteur exact, aucune donnée de session ; il n'ouvre aucune session
// et ne passe dans aucun quota. Base Postgres en mémoire (PGlite).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createHandler,etatCapacite} from './api.mjs';
import {plafondEnVigueur} from './plafond-sessions.mjs';

const env={ATTRACTOR_DB_URL:'test',ATTRACTOR_DB_KEY:'test',ATTRACTOR_NETWORK_KEY:'test-network-key',ATTRACTOR_ADMIN_KEY:'test-admin',ATTRACTOR_ORIGIN:'https://attractor.example'};

// Le plafond est écrit dans la fonction de la base seulement (schema.sql) : 20 000 jusqu'au 08/01/2027 00:00 UTC,
// puis 10 000. PGlite lit l'heure de Node : on la fixe de chaque côté de la date.
const AVANT='2027-01-07T23:59:59Z',APRES='2027-01-08T00:00:00Z';
async function registre(t,options={},heure=null){
  if(heure)t.mock.timers.enable({apis:['Date'],now:new Date(heure).getTime()});
  t.mock.method(console,'log',()=>{});
  const db=new PGlite();await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  await db.exec('set role service_role');
  const ops=[];
  const rpc=async(op,token,network,args)=>{ops.push(op);return (await db.query('select public.attractor_rpc($1,$2,$3,$4::jsonb) as result',[op,token,network,JSON.stringify(args||{})])).rows[0].result;};
  const server=http.createServer(createHandler({env,rpc,capaciteCacheMs:0,...options}));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await db.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const sante=async()=>{const r=await fetch(base+'/api/v2/health');return {status:r.status,body:await r.json()};};
  const compte=async table=>Number((await db.query(`select count(*)::int as n from attractor.${table}`)).rows[0].n);
  const remplir=n=>db.query("insert into attractor.sessions(token_hash,source) select 'rempli-'||gen_random_uuid(),'unattributed' from generate_series(1,$1::int) g",[n]);
  const ouvrir=async()=>(await db.query("select public.attractor_rpc('session',$1,'reseau-test','{}'::jsonb) as r",['jeton-'+Math.random()])).rows[0].r;
  const admin=async()=>(await db.query("select public.attractor_rpc('admin','','','{}'::jsonb) as r")).rows[0].r;
  return {db,sante,compte,remplir,ouvrir,admin,ops};
}

test('seuils : « chargée » à 80 % du plafond en vigueur, « pleine » au plafond ; illisible : pas de champ',()=>{
  assert.equal(etatCapacite(15999,20000),'ok');assert.equal(etatCapacite(16000,20000),'chargée');
  assert.equal(etatCapacite(19999,20000),'chargée');assert.equal(etatCapacite(20000,20000),'pleine');
  assert.equal(etatCapacite(7999,10000),'ok');assert.equal(etatCapacite(8000,10000),'chargée');
  assert.equal(etatCapacite(9999,10000),'chargée');assert.equal(etatCapacite(10000,10000),'pleine');
  assert.equal(etatCapacite(NaN,10000),null);assert.equal(etatCapacite(undefined,10000),null);assert.equal(etatCapacite(5,null),null);
  // Base d'avant la migration : pas de plafond dans la réponse, c'est celui, fixe, de l'ancienne fonction.
  assert.equal(plafondEnVigueur({sessions:3}),10000);assert.equal(plafondEnVigueur({plafond_sessions:20000}),20000);
  assert.equal(plafondEnVigueur({plafond_sessions:'n'}),null);
});

test('avant le 08/01/2027 : 19 999 sessions, une de plus passe ; 20 000, la suivante donne 503',async t=>{
  const {sante,remplir,ouvrir,admin,compte}=await registre(t,{},AVANT);
  assert.equal((await admin()).plafond_sessions,20000);
  await remplir(15999);assert.equal((await sante()).body.capacite_sessions,'ok');
  await remplir(1);assert.equal((await sante()).body.capacite_sessions,'chargée');
  await remplir(3999);assert.equal(await compte('sessions'),19999);
  const passe=await ouvrir();assert.equal(passe.error,undefined,JSON.stringify(passe));assert.ok(passe.session_id);
  assert.equal(await compte('sessions'),20000);
  const refus=await ouvrir();assert.equal(refus.status,503);assert.match(refus.error,/Capacité de sessions atteinte/);
  assert.equal(await compte('sessions'),20000);
  const plein=await sante();assert.equal(plein.body.capacite_sessions,'pleine');
  assert.deepEqual(Object.keys(plein.body).sort(),['capacite_sessions','mode','persistence','protocol']);
  assert.equal(JSON.stringify(plein.body).includes('20000'),false,'aucun compteur exact');
});

test('dès le 08/01/2027 00:00 UTC, sans nouveau déploiement : 9 999 passe, 10 000 donne 503',async t=>{
  const {sante,remplir,ouvrir,admin,compte}=await registre(t,{},APRES);
  assert.equal((await admin()).plafond_sessions,10000);
  await remplir(7999);assert.equal((await sante()).body.capacite_sessions,'ok');
  await remplir(1);assert.equal((await sante()).body.capacite_sessions,'chargée');
  await remplir(1999);assert.ok((await ouvrir()).session_id,'9 999 : une de plus passe');
  const refus=await ouvrir();assert.equal(refus.status,503);assert.match(refus.error,/Capacité de sessions atteinte/);
  assert.equal(await compte('sessions'),10000);assert.equal((await sante()).body.capacite_sessions,'pleine');
});

test('la même base passe d’un plafond à l’autre à l’heure dite, sans rien changer',async t=>{
  const {sante,remplir,ouvrir,admin}=await registre(t,{},AVANT);
  await remplir(12000);
  assert.equal((await sante()).body.capacite_sessions,'ok');assert.ok((await ouvrir()).session_id);
  t.mock.timers.setTime(new Date(APRES).getTime());
  assert.equal((await admin()).plafond_sessions,10000);
  assert.equal((await sante()).body.capacite_sessions,'pleine');assert.equal((await ouvrir()).status,503);
});

test('le champ n’ouvre aucune session et ne passe dans aucun quota, même quota du site épuisé ou arrêt complet',async t=>{
  const {db,sante,compte}=await registre(t);
  for(let i=0;i<150;i++)assert.equal((await sante()).status,200);
  assert.equal(await compte('sessions'),0);assert.equal(await compte('quotas'),0);assert.equal(await compte('events'),0);
  await db.query("insert into attractor.quotas(bucket,count,expires_at) values('global:'||to_char(now(),'YYYY-MM-DD'),10001,now()+interval '2 days')");
  assert.equal((await sante()).body.capacite_sessions,'ok');
  await db.query("select public.attractor_rpc('admin_mode','operator','operator','{\"mode\":\"FULL_STOP\"}'::jsonb)");
  const arret=await sante();assert.equal(arret.status,200);assert.equal(arret.body.mode,'FULL_STOP');assert.equal(arret.body.capacite_sessions,'ok');
  assert.equal(await compte('sessions'),0);
});

// Relecture du 08/12, point 1 : le point de santé ne lance plus l'opération 'admin' (agrégats sur 100 000 événements,
// 100 derniers événements, sous le verrou de settings). L'opération 'health' fait un seul count(*), avant le verrou.
test('point de santé léger : la seule opération « health », sans « admin », sans verrou ni écriture, compteur jamais publié',async t=>{
  const {db,sante,remplir,compte,ops}=await registre(t,{},AVANT);
  await remplir(17000);
  const r=await sante();
  assert.equal(r.body.capacite_sessions,'chargée');
  assert.deepEqual(ops,['health'],'aucune lecture « admin »');
  assert.deepEqual(Object.keys(r.body).sort(),['capacite_sessions','mode','persistence','protocol']);
  // L'opération en base : pas de verrou « for update » avant de répondre, ni quota, ni événement, ni purge.
  await db.exec('begin');
  await db.query("select public.attractor_rpc('health','','','{}'::jsonb)");
  const verrous=(await db.query("select count(*)::int n from pg_locks l join pg_class c on c.oid=l.relation where c.relname='settings' and l.mode='RowShareLock'")).rows[0].n;
  await db.exec('commit');
  assert.equal(verrous,0,'aucun verrou de ligne sur settings');
  assert.equal(await compte('quotas'),0);assert.equal(await compte('events'),0);
});

test('lecture mise en cache : au plus une lecture du compte par période, même sous une rafale',async t=>{
  let lectures=0;
  const rpc=async op=>{if(op==='health')return {mode:'NORMAL',persistence:true,protocol:'0.2'};if(op==='admin'){lectures++;return {sessions:9000,mode:'NORMAL',events:[{user_agent:'privé'}]};}throw Error('inattendu '+op);};
  const handler=createHandler({env,rpc});
  const appel=async()=>{let status,body;await handler({url:'/api/v2/health',method:'GET',headers:{},socket:{}},{setHeader(){},set statusCode(v){status=v;},end(v){body=JSON.parse(v);}});return {status,body};};
  const rafale=await Promise.all(Array.from({length:20},appel));
  // Pas de plafond dans la réponse (base d'avant la migration) : celui de l'ancienne fonction, 10 000.
  assert.ok(rafale.every(r=>r.status===200&&r.body.capacite_sessions==='chargée'));
  assert.ok(rafale.every(r=>!JSON.stringify(r.body).includes('privé')));
  assert.equal(lectures,1);
});

test('compte illisible : le point de santé répond quand même, sans le champ',async t=>{
  t.mock.method(console,'error',()=>{});
  const rpc=async op=>{if(op==='health')return {mode:'NORMAL',persistence:true,protocol:'0.2'};throw Error('panne');};
  const handler=createHandler({env,rpc,capaciteCacheMs:0});
  let status,body;await handler({url:'/api/v2/health',method:'GET',headers:{},socket:{}},{setHeader(){},set statusCode(v){status=v;},end(v){body=JSON.parse(v);}});
  assert.equal(status,200);assert.equal(body.mode,'NORMAL');assert.equal(Object.hasOwn(body,'capacite_sessions'),false);
});
