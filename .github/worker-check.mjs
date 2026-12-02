// Exercise the same Worker routes, SQL transactions, constraints, and triggers as
// the deployed API. Siteverify responses and the clock are controlled in this CI
// process. The preview workflow separately uses Cloudflare's actual Siteverify.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.mjs';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
for (const migration of ['0001_guest_rankings','0002_projectile_launches'])
  sqlite.exec(fs.readFileSync(new URL('../migrations/'+migration+'.sql',import.meta.url),'utf8'));
class Statement {
  constructor(sql,params=[]) { this.sql=sql; this.params=params; }
  bind(...params) { return new Statement(this.sql,params); }
  first() { return sqlite.prepare(this.sql).get(...this.params) ?? null; }
  all() { return {results:sqlite.prepare(this.sql).all(...this.params)}; }
  run() { return {meta:sqlite.prepare(this.sql).run(...this.params)}; }
}
const DB = {
  prepare(sql) { return new Statement(sql); },
  batch(statements) {
    sqlite.exec('BEGIN');
    try { const results=statements.map(s=>s.run()); sqlite.exec('COMMIT'); return results; }
    catch(error) { sqlite.exec('ROLLBACK'); throw error; }
  }
};
const game = fs.readFileSync(new URL('../data.js',import.meta.url),'utf8');
const env = { DB, ASSETS:{ fetch:()=>new Response(game) }, TURNSTILE_SITE_KEY:'unit-site',
  TURNSTILE_SECRET:'unit-secret', PREVIEW_TURNSTILE_TEST_SECRET:'1x'+'0'.repeat(31)+'AA' };
const origin='https://codex-game-menu-ranking-tank-trouble-2-game.lilyya.workers.dev';
const production='https://game6.lily.lat';
const dummy='XXXX.DUMMY.TOKEN.XXXX';
let now=Date.now(), result;
Date.now=()=>now;
globalThis.fetch=async (_url,opts) => {
  assert.equal(_url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  const fields=opts.body;
  return Response.json(fields.get('secret')===env.PREVIEW_TURNSTILE_TEST_SECRET
    ? {success:fields.get('response')===dummy,hostname:'example.com'} : result);
};
const ctx={waitUntil(){}};
function browser(host=origin,test=false) {
  let cookie='', auth='';
  return {
    async call(path,body) {
      const url=new URL('/api/'+path,host);
      if(test) url.searchParams.set('verification','test');
      const headers={Cookie:cookie,Origin:host};
      if (auth) headers.Authorization='Bearer '+auth;
      if (body) headers['Content-Type']='application/json';
      const resp=await worker.fetch(new Request(url,{
        method:body?'POST':'GET',headers,body:body && JSON.stringify(body)
      }),env,ctx);
      if(resp.headers.has('Set-Cookie')) cookie=resp.headers.get('Set-Cookie').split(';')[0];
      return {status:resp.status,body:await resp.json()};
    },
    use(token) {auth=token;}
  };
}
async function challenge(client,mode=1) {
  const r=await client.call('challenges',{mode});
  assert.equal(r.status,200,r.body.error);
  return r.body.challenge;
}
const real=browser();
const c=await challenge(real);
const good={success:true,action:'start_match',cdata:c,hostname:new URL(origin).hostname,
  challenge_ts:new Date(now).toISOString()};
for(const overrides of [{success:false},{hostname:'example.com'},{action:'wrong'},{cdata:'wrong'},
  {challenge_ts:new Date(now-305000).toISOString()}]) {
  result={...good,...overrides};
  const r=await real.call('matches',{mode:1,challenge:c,token:'unit-widget-response'});
  assert.equal(r.status,403); assert.equal(r.body.token,undefined);
}
result=good;
assert.equal((await real.call('matches',{mode:2,challenge:c,token:'unit-widget-response'})).status,403);
const accepted=await real.call('matches',{mode:1,challenge:c,token:'unit-widget-response'});
assert.equal(accepted.status,200);
const c2=await challenge(real);
result={...good,cdata:c2};
assert.equal((await real.call('matches',{mode:1,challenge:c2,token:'unit-widget-response'})).status,409);
assert.equal((await browser(production,true).call('config')).status,403);
const expired=await challenge(real);
now+=300001;
assert.equal((await real.call('matches',{mode:1,challenge:expired,token:'unit-other-response'})).status,403);

async function openTest(client,mode=1) {
  const c=await challenge(client,mode);
  const r=await client.call('matches',{mode,token:dummy,challenge:c});
  assert.equal(r.status,200,r.body.error); client.use(r.body.token);
  return r.body.token;
}
const a=browser(origin,true), b=browser(origin,true), m=browser(origin,true);
const secret=await openTest(a);
await openTest(b); await openTest(m,2);
const spawn=[{type:0,uid:34,x:254.5,y:88},{type:9,uid:60,x:311.5,y:88}];
const tank=(source)=>({...source,w:31,h:20,a:0,anim:'Default',frame:0});
const shot={type:49,uid:82,x:311.5,y:88,w:7,h:7,a:0,anim:'Default',frame:0};
const muzzleOffset=(1-0.4095238149166107)*31;
assert.equal((await m.call('rounds',{ordinal:1,spawn})).status,403);
const other=browser(origin,true);
await challenge(other); other.use(secret);
assert.equal((await other.call('rounds',{ordinal:1,spawn})).status,401);
async function point(client,ordinal,reverse=false) {
  const r=await client.call('rounds',{ordinal,spawn});
  assert.equal(r.status,200,r.body.error);
  const {round}=r.body;
  const human=spawn[0], computer=spawn[1];
  const target=tank(reverse?human:computer);
  const primary=reverse?computer:human;
  const hit={round,target,shot:{...shot,x:target.x,y:target.y}};
  assert.equal((await client.call('rounds/hit',hit)).status,422);
  const launch={uid:shot.uid,type:shot.type,x:primary.x+muzzleOffset,y:primary.y,source:tank(primary)};
  assert.equal((await client.call('rounds/shots',{round,shots:[{...launch,x:primary.x+200}]})).status,422);
  const launchResult=await client.call('rounds/shots',{round,shots:[launch]});
  assert.equal(launchResult.status,200,launchResult.body.error);
  assert.equal((await client.call('rounds/hit',{...hit,shot:{...hit.shot,x:hit.shot.x+60}})).status,422);
  assert.equal((await client.call('rounds/hit',{...hit,shot:{...hit.shot,w:50}})).status,422);
  assert.equal((await client.call('rounds/hit',hit)).status,200);
  const settle={round,survivors:[primary.uid]};
  assert.equal((await client.call('rounds/settle',settle)).status,425);
  now+=3100;
  assert.equal((await client.call('rounds/settle',{round,survivors:[target.uid]})).status,422);
  const attempts=await Promise.all(Array.from({length:4},()=>client.call('rounds/settle',settle)));
  for(const response of attempts) assert.equal(response.status,200,response.body.error);
  assert.equal(attempts.filter(x=>x.body.credited).length,reverse?0:1);
}
await point(a,1);
await point(b,1);
await point(a,2,true);
const board=(await a.call('leaderboard')).body;
assert.deepEqual(board.entries.map(e=>e.score),[1,1]);
assert.equal(board.entries[0].name,board.me);
assert.deepEqual((await b.call('leaderboard')).body.entries,board.entries);
assert.deepEqual((await browser(production).call('leaderboard')).body.entries,[]);
assert.deepEqual((await real.call('leaderboard')).body.entries,[]);
const round=await a.call('rounds',{ordinal:3,spawn});
assert.equal(round.status,200);
assert.equal((await a.call('matches/end',{})).status,200);
assert.equal((await a.call('rounds/settle',{round:round.body.round,survivors:[34]})).status,401);
// Common's muzzle probe can destroy either shooter before a normal projectile
// collision occurs. Tile 5 at (1,1) has a vertical strip centered on world x=283.
async function blockedMuzzle(victim) {
  const client=browser(origin,true);
  await openTest(client);
  const tiles=Array(100).fill(-1);
  tiles[11]=5;
  const opened=await client.call('rounds',{ordinal:1,spawn,tiles});
  assert.equal(opened.status,200,opened.body.error);
  const {round}=opened.body;
  const target={...tank(spawn[victim]),x:283-muzzleOffset,y:110};
  const probe={type:victim===0?13:14,uid:77,x:283,y:110,w:victim===0?7:6,h:6,a:0,anim:'Default',frame:0};
  const projectile={...shot,x:283,y:110};
  const impact={round,target,probe,shot:projectile};
  assert.equal((await client.call('rounds/hit',impact)).status,422,'A wall hit still needs its original shot');
  const launch={uid:shot.uid,type:shot.type,x:283,y:110,source:target};
  assert.equal((await client.call('rounds/shots',{round,shots:[launch]})).status,200);
  assert.equal((await client.call('rounds/hit',{...impact,probe:{...probe,x:293}})).status,422,'Probe in empty space');
  assert.equal((await client.call('rounds/hit',{...impact,probe:{...probe,y:135}})).status,422,'Probe on wall but far from muzzle');
  assert.equal((await client.call('rounds/hit',{...impact,shot:{...projectile,x:288}})).status,422,'Shot misses muzzle point');
  const hit=await client.call('rounds/hit',impact);
  assert.equal(hit.status,200,hit.body.error);
  now+=3100;
  const settled=await client.call('rounds/settle',{round,survivors:[spawn[1-victim].uid]});
  assert.deepEqual(settled.body,{settled:true,credited:victim===1});
}
await blockedMuzzle(0);
await blockedMuzzle(1);
now+=2*3600000;
assert.equal((await b.call('rounds',{ordinal:2,spawn})).status,401);
console.log('Worker routes and SQLite transactions verified with simulated Siteverify responses.');
