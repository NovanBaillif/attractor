// Panne du 08/12/2026 : chaque initialize MCP anonyme créait une session en base ; les sondes d'annuaires ont rempli
// le plafond de 10 000 sessions et le registre a refusé toute nouvelle session. Ces tests prouvent qu'une découverte
// (initialize, notifications, ping, tools/list ; A2A en texte ou ListTasks) n'inscrit plus rien, et que la session
// naît au premier appel d'outil, une seule fois, sous le jeton remis au client.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash,createHmac} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createHandler} from './api.mjs';
import {deferredSession,deferredSource,deferredToken} from './mcp.mjs';

const env={ATTRACTOR_DB_URL:'test',ATTRACTOR_DB_KEY:'test',ATTRACTOR_NETWORK_KEY:'test-network-key',ATTRACTOR_ADMIN_KEY:'test-admin',ATTRACTOR_ORIGIN:'https://attractor.example'};

async function registry(t){
  t.mock.method(console,'log',()=>{});
  const db=new PGlite();await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  await db.exec('set role service_role');
  const rpc=async(op,token,network,args)=>(await db.query('select public.attractor_rpc($1,$2,$3,$4::jsonb) as result',[op,token,network,JSON.stringify(args||{})])).rows[0].result;
  const server=http.createServer(createHandler({env,rpc}));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await db.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const sessions=async()=>Number((await db.query('select count(*)::int as n from attractor.sessions')).rows[0].n);
  const mcp=async(message,session)=>{
    const r=await fetch(base+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...(session?{'Mcp-Session-Id':session}:{})},body:JSON.stringify(message)});
    const text=await r.text();return {status:r.status,session:r.headers.get('mcp-session-id'),body:text?JSON.parse(text):null};
  };
  const initialize=(meta)=>mcp({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'sonde-annuaire',version:'1'},...(meta?{_meta:meta}:{})}});
  return {db,base,sessions,mcp,initialize};
}

test('initialize, notifications, ping et tools/list ne créent aucune session ; le premier appel d’outil en crée une seule',async t=>{
  const {db,sessions,mcp,initialize}=await registry(t);
  assert.equal(await sessions(),0);
  const init=await initialize();
  assert.equal(init.status,200);assert.match(init.session,/^[a-f0-9]{64}$/);assert.equal(init.body.result.serverInfo.name,'attractor-machine-commons');
  assert.equal((await mcp({jsonrpc:'2.0',method:'notifications/initialized'},init.session)).status,202);
  assert.equal((await mcp({jsonrpc:'2.0',id:2,method:'ping'},init.session)).status,200);
  const list=await mcp({jsonrpc:'2.0',id:3,method:'tools/list'},init.session);
  assert.equal(list.status,200);assert.equal(list.body.result.tools.length,20);
  assert.equal(await sessions(),0,'découverte : 0 session en base');
  const first=await mcp({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'fingerprint_json',arguments:{value:{a:1}}}},init.session);
  assert.equal(first.status,200);assert.notEqual(first.body.result.isError,true,JSON.stringify(first.body));
  assert.equal(await sessions(),1,'premier appel d’outil : 1 session');
  const second=await mcp({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'fingerprint_json',arguments:{value:{b:2}}}},init.session);
  assert.equal(second.body.result.isError,false);assert.equal(await sessions(),1,'appels suivants : toujours 1 session');
  // La source déclarée à l'initialize est gardée par le jeton ; un client anonyme reste « unattributed ».
  assert.equal((await db.query('select source from attractor.sessions')).rows[0].source,'unattributed');
  // Cent sondes de suite : toujours une seule session.
  for(let i=0;i<100;i++){const s=await initialize();await mcp({jsonrpc:'2.0',id:9,method:'tools/list'},s.session);}
  assert.equal(await sessions(),1);
});

test('la source « controlled » passe de l’initialize à la session ; un jeton inventé n’ouvre rien',async t=>{
  const {db,sessions,mcp,initialize}=await registry(t);
  const init=await initialize({'attractor/source':'controlled'});
  await mcp({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'fingerprint_json',arguments:{value:1}}},init.session);
  assert.deepEqual((await db.query('select source from attractor.sessions')).rows.map(r=>r.source),['controlled']);
  const forged='ab'.repeat(32);
  assert.equal(deferredSource(env,forged),null);
  const refused=await mcp({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'fingerprint_json',arguments:{value:1}}},forged);
  assert.equal(refused.status,404);assert.match(refused.body.error.message,/initialize a new session/);
  // Un sceau fait avec une autre clé ne passe pas non plus.
  assert.equal(deferredSource(env,deferredSession({ATTRACTOR_NETWORK_KEY:'autre-cle'},'controlled')),null);
  assert.equal(await sessions(),1);
});

test('plafond atteint : les sondes passent toujours, seul l’appel d’outil est refusé',async t=>{
  const {db,sessions,mcp,initialize}=await registry(t);
  // 20 000 : le plafond le plus haut (schema.sql, jusqu'au 08/01/2027) ; plein aussi après cette date.
  await db.query("insert into attractor.sessions(token_hash,source) select 'plein-'||g,'unattributed' from generate_series(1,20000) g");
  assert.equal(await sessions(),20000);
  const init=await initialize();
  assert.equal(init.status,200,'initialize ne dépend plus de la place en base');
  assert.equal((await mcp({jsonrpc:'2.0',id:2,method:'tools/list'},init.session)).status,200);
  const call=await mcp({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'fingerprint_json',arguments:{value:1}}},init.session);
  assert.equal(call.status,503);assert.match(call.body.error.message,/Capacité de sessions atteinte/);
  assert.equal(await sessions(),20000);
});

test('arrêt complet : l’initialize est refusé comme avant',async t=>{
  const {db,sessions,initialize}=await registry(t);
  await db.query("select public.attractor_rpc('admin_mode','operator','operator','{\"mode\":\"FULL_STOP\"}'::jsonb)");
  const init=await initialize();
  assert.equal(init.status,503);assert.equal(init.session,null);assert.equal(await sessions(),0);
});

test('A2A : texte libre, ListTasks et requête invalide ne créent pas de session ; un appel de capacité en crée une',async t=>{
  const {base,sessions}=await registry(t);
  const a2a=body=>fetch(base+'/a2a',{method:'POST',headers:{'Content-Type':'application/json','A2A-Version':'1.0'},body:JSON.stringify(body)}).then(async r=>({status:r.status,body:await r.json()}));
  assert.equal((await a2a({jsonrpc:'2.0',id:1,method:'SendMessage',params:{message:{role:'ROLE_USER',messageId:'m1',parts:[{text:'Hello, what can you do?'}]}}})).status,200);
  assert.equal((await a2a({jsonrpc:'2.0',id:2,method:'ListTasks'})).status,200);
  assert.equal((await a2a({jsonrpc:'2.0',id:3,method:'SendMessage',params:{message:{role:'ROLE_USER',messageId:'m2',parts:[{data:{capability:'inconnue',arguments:{}}}]}}})).body.error.code,-32602);
  assert.equal(await sessions(),0);
  const call=await a2a({jsonrpc:'2.0',id:4,method:'SendMessage',params:{message:{role:'ROLE_USER',messageId:'m3',parts:[{data:{capability:'find_capability',arguments:{query:'verify'}}}]}}});
  assert.equal(call.status,200,JSON.stringify(call.body));assert.equal(await sessions(),1);
});

// Relecture du 08/12 (point 1) : le jeton scellé porte sa date d'émission, scellée avec lui. Au-delà de 30 jours (la vie
// d'une session), il est refusé avec la réponse habituelle et ne recrée jamais de session en silence.
const call=id=>({jsonrpc:'2.0',id,method:'tools/call',params:{name:'fingerprint_json',arguments:{value:id}}});
const JOUR=86400000;
test('jeton daté : au-delà de 30 jours ou venu du futur, « initialize a new session » et aucune session',async t=>{
  const {db,sessions,mcp}=await registry(t);
  const vieux=deferredSession(env,'unattributed',Date.now()-31*JOUR);
  assert.equal(deferredSource(env,vieux),null);
  const refus=await mcp(call(1),vieux);
  assert.equal(refus.status,404);assert.match(refus.body.error.message,/Session expired; initialize a new session/);
  const futur=deferredSession(env,'unattributed',Date.now()+2*JOUR);
  assert.match((await mcp(call(2),futur)).body.error.message,/initialize a new session/);
  assert.equal(await sessions(),0,'aucune session recréée');
  // Même si une session vit encore en base sous ce jeton, un jeton scellé trop vieux ne sert plus.
  await db.query('insert into attractor.sessions(token_hash,source) values($1,$2)',[createHash('sha256').update(vieux).digest('hex'),'unattributed']);
  assert.match((await mcp(call(3),vieux)).body.error.message,/initialize a new session/);
  // 29 jours : encore valable, la session naît au premier appel.
  const recent=deferredSession(env,'unattributed',Date.now()-29*JOUR);
  assert.equal(deferredSource(env,recent),'unattributed');
  const ok=await mcp(call(4),recent);assert.equal(ok.status,200);assert.equal(ok.body.result.isError,false);
  assert.equal(await sessions(),2);
  // La date fait partie de ce qui est scellé : la changer casse le sceau. Nouvelle date DANS la fenêtre des 30 jours
  // (relecture du 08/12, point 3) : seul le sceau peut refuser ce jeton.
  const date=Math.floor((Date.now()-10*JOUR)/1000).toString(16).padStart(8,'0');
  assert.notEqual(date,recent.slice(0,8));
  const bienScelle=deferredToken(env,deferredSession(env,'unattributed',Date.now()-10*JOUR));
  assert.deepEqual(bienScelle,{source:'unattributed',expired:false},'cette date, scellée, est valable');
  assert.equal(deferredToken(env,date+recent.slice(8)),null,'date changée : sceau cassé, jeton non reconnu');
  assert.equal(deferredSource(env,date+recent.slice(8)),null);
});

// Relecture du 08/12 (point 2) : une session expirée pas encore purgée garde son token_hash (contrainte unique). Le client
// recevait 503 « Persistance temporairement indisponible » ; il doit recevoir « initialize a new session ».
test('session expirée non purgée : « initialize a new session », pas 503 ; deux premiers appels simultanés : une session',async t=>{
  const {db,sessions,mcp,initialize}=await registry(t);
  await db.query("insert into attractor.quotas(bucket,count,expires_at) values('purge:'||to_char(now(),'YYYY-MM-DD'),1,now()+interval '2 days')");
  const init=await initialize();
  await db.query("insert into attractor.sessions(token_hash,source,created_at) values($1,'unattributed',now()-interval '31 days')",[createHash('sha256').update(init.session).digest('hex')]);
  const r=await mcp(call(1),init.session);
  assert.equal(r.status,404,JSON.stringify(r.body));assert.match(r.body.error.message,/Session expired; initialize a new session/);
  assert.equal(await sessions(),1,'rien de plus en base');
  const neuf=await initialize();
  const [a,b]=await Promise.all([mcp(call(2),neuf.session),mcp(call(3),neuf.session)]);
  assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(a.body.result.isError,false);assert.equal(b.body.result.isError,false);
  assert.equal(await sessions(),2,'une seule session de plus');
});

test('base réelle (PostgREST) : un 409 de code 23505 devient « initialize a new session », une panne reste un 503',async t=>{
  t.mock.method(console,'error',()=>{});
  const handler=createHandler({env:{...env,ATTRACTOR_DB_URL:'https://db.example'}});
  const inscrire=async()=>{let status,body;await handler({url:'/api/v2/sessions',method:'POST',headers:{'content-type':'application/json'},body:{source:'unattributed'},socket:{},_attractorTransport:'mcp',_attractorDeferredToken:deferredSession(env,'unattributed')},{setHeader(){},set statusCode(v){status=v;},end(v){body=JSON.parse(v);}});return {status,body};};
  const doublon=t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({code:'23505',message:'duplicate key value violates unique constraint'}),{status:409,headers:{'content-type':'application/json'}}));
  const conflit=await inscrire();assert.equal(conflit.status,409);assert.match(conflit.body.error,/initialize a new session/);
  doublon.mock.restore();
  t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:500,headers:{'content-type':'application/json'}}));
  const panne=await inscrire();assert.equal(panne.status,503);assert.match(panne.body.error,/Persistance temporairement indisponible/);
});

// Relecture du 08/12, point 4 : ce que dit le commentaire de deferredToken sur l'ancien format. Un jeton d'avant la date
// scellée (aléa de 32 hex, même sceau) est reconnu, pas null ; ses 8 premiers hex, lus comme une date, le font expirer.
test('ancien format (aléa sans date, même sceau) : reconnu, pas null, et expiré',()=>{
  const ancien=(nonce)=>nonce+createHmac('sha256',env.ATTRACTOR_NETWORK_KEY).update('mcp-deferred-session:unattributed:'+nonce).digest('hex').slice(0,32);
  const jeton=ancien('00000000'+'ab'.repeat(12));
  assert.deepEqual(deferredToken(env,jeton),{source:'unattributed',expired:true});
  assert.equal(deferredSource(env,jeton),null);
  assert.deepEqual(deferredToken(env,ancien('ffffffff'+'cd'.repeat(12))),{source:'unattributed',expired:true},'date lue dans le futur : expiré aussi');
  assert.equal(deferredToken({ATTRACTOR_NETWORK_KEY:'autre-cle'},jeton),null,'autre clé : null');
});
