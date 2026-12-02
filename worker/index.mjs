import { validSpawn, validTiles, validLaunches, validImpact, validBlockedMuzzle, survivingTanks } from './evidence.mjs';

const action = 'start_match';
const testSitekey = '1x00000000000000000000AA';
const previewHost = /^(?:codex-game-menu-ranking|[0-9a-f]{8})-tank-trouble-2-game\.lilyya\.workers\.dev$/;
const testSecret = /^[123]x0{31}AA$/;
const noWidget = ':no-widget';
const randomId = () => crypto.randomUUID().replaceAll('-', '');
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(value))), b => b.toString(16).padStart(2,'0')).join('');

class RequestError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
function requireValue(condition, status, message, extra) {
  if (!condition) throw new RequestError(status, message, extra);
}
function json(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin', ...headers
  } });
}

function settings(url, env) {
  const preview = previewHost.test(url.hostname);
  requireValue(preview || url.hostname === 'game6.lily.lat', 403, '此地址未启用对局服务。');
  const test = url.searchParams.get('verification') === 'test';
  requireValue(!test || (preview && testSecret.test(env.PREVIEW_TURNSTILE_TEST_SECRET)), 403, '测试验证未启用。');
  const verificationRequired = test || env.TURNSTILE_ENABLED !== 'false';
  const scope = test ? 'preview-test' : preview ? 'preview-live' : 'production';
  // Keep the public board and guest stable when the widget policy changes.
  return {
    sitekey: test ? testSitekey : env.TURNSTILE_SITE_KEY,
    secret: test ? env.PREVIEW_TURNSTILE_TEST_SECRET : env.TURNSTILE_SECRET,
    scope, verificationRequired, challengeScope: verificationRequired ? scope : scope + noWidget,
    host: url.hostname, test, cookie: test ? '__Host-tt-test-guest' : '__Host-tt-guest'
  };
}
function config(s) {
  if (!s.verificationRequired) return { verificationRequired: false, test: false };
  requireValue(s.sitekey && s.secret && (s.test || (!/^[123]x0{20}/.test(s.sitekey) && !testSecret.test(s.secret))),
    503, '开局验证暂不可用。');
  return { verificationRequired: true, sitekey: s.sitekey, test: s.test, action };
}

async function readBody(request, url) {
  requireValue(request.method === 'POST', 405, '请求方式无效。');
  requireValue(request.headers.get('Origin') === url.origin, 403, '需要通过本游戏页面操作。');
  requireValue(request.headers.get('Content-Type')?.split(';')[0] === 'application/json', 415, '请求格式无效。');
  const reader = request.body?.getReader();
  requireValue(reader, 400, '缺少请求内容。');
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8192) { await reader.cancel(); throw new RequestError(413, '请求过大。'); }
    text += decoder.decode(value, { stream: true });
  }
  let body;
  try { body = JSON.parse(text + decoder.decode()); } catch { /* invalid JSON */ }
  requireValue(body && typeof body === 'object' && !Array.isArray(body), 400, '请求内容无效。');
  return body;
}

async function guest(db, request, s, create) {
  const cookie = (request.headers.get('Cookie') || '').split(';')
    .map(part => part.trim()).find(part => part.startsWith(s.cookie + '='))?.split('=')[1];
  if (/^[a-f0-9]{64}$/.test(cookie)) {
    const hash = await digest(cookie);
    const row = await db.prepare('SELECT id, cookie_hash, public_name FROM tt_guests WHERE scope=? AND cookie_hash=?')
      .bind(s.scope, hash).first();
    if (row) return row;
  }
  if (!create) return null;
  const value = randomId() + randomId();
  const hash = await digest(value);
  const name = '游客 ' + randomId().slice(0,16).toUpperCase();
  const row = await db.prepare('INSERT INTO tt_guests(scope,cookie_hash,public_name) VALUES (?,?,?) RETURNING id,cookie_hash,public_name')
    .bind(s.scope,hash,name).first();
  return { ...row, setCookie: s.cookie + '=' + value + '; Max-Age=31536000; Path=/; Secure; HttpOnly; SameSite=Strict' };
}

async function board(db, url, visitor, s) {
  const cursor = url.searchParams.get('cursor');
  requireValue(!cursor || /^\d{1,12}\.\d{1,15}$/.test(cursor), 400, '无效的排行榜页码。');
  const [total, reached] = cursor ? cursor.split('.').map(Number) : [Number.MAX_SAFE_INTEGER, 0];
  const { results } = await db.prepare(`SELECT public_name AS name, total AS score, reached FROM tt_guests
    WHERE scope=? AND total>0 AND (total<? OR (total=? AND reached>?))
    ORDER BY total DESC, reached ASC LIMIT 51`).bind(s.scope,total,total,reached).all();
  const rows = results.slice(0,50), last = rows.at(-1);
  return json({ entries: rows.map(({name,score}) => ({name,score})), me: visitor?.public_name || null,
    nextCursor: results.length > 50 ? last.score + '.' + last.reached : null });
}

async function verify(s, token, challenge) {
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: new URLSearchParams({ secret: s.secret, response: token }),
    signal: AbortSignal.timeout(10000)
  });
  requireValue(response.ok, 503, '验证服务暂不可用，请重试。');
  const result = await response.json();
  // The documented dummy Siteverify response has example.com and no action or cdata.
  // It is accepted exclusively on the separately credentialed preview-test board.
  const issued = Date.parse(result.challenge_ts);
  const expected = s.test
    ? token === 'XXXX.DUMMY.TOKEN.XXXX' && result.hostname === 'example.com' && !result.action && !result.cdata
    : result.hostname === s.host && result.action === action && result.cdata === challenge &&
      Number.isFinite(issued) && issued >= Date.now()-300000 && issued <= Date.now()+5000;
  requireValue(result.success === true && expected, 403, '验证失败、过期或已使用，请重新验证。');
}

async function startMatch(db, b, s, v) {
  config(s);
  const validToken = s.verificationRequired
    ? typeof b.token === 'string' && b.token.length > 0 && b.token.length <= 2048
    : !Object.hasOwn(b,'token');
  requireValue(validToken && typeof b.challenge === 'string' && /^[a-f0-9]{32}$/.test(b.challenge) &&
    Number.isInteger(b.mode) && b.mode >= 1 && b.mode <= 4,
    400, '缺少有效的开局验证。');
  const query = 'FROM tt_challenges WHERE id=? AND scope=? AND host=? AND guest_hash=? AND mode=? AND expires>?';
  const params = [b.challenge,s.challengeScope,s.host,v.cookie_hash,b.mode];
  const challenge = await db.prepare('SELECT id ' + query).bind(...params,Date.now()).first();
  requireValue(challenge, 403, '开局验证已过期，请重试。');
  if (s.verificationRequired) await verify(s,b.token,b.challenge);
  const token = randomId() + randomId(), hash = await digest(token);
  // A dummy token repeats, so its proof is bound to the unique test challenge.
  // Verified proofs remain plain SHA-256 hashes, including pre-switch matches.
  // Mark widget-free proofs so switching verification back on invalidates them.
  const proof = s.verificationRequired ? await digest(s.test ? 'test:' + b.challenge : b.token) : noWidget + b.challenge;
  const expires = Date.now() + 2 * 3600000;
  const results = await db.batch([
    db.prepare(`INSERT INTO tt_matches(id,guest,host,mode,challenge,proof,expires)
      SELECT ?,?,host,mode,id,?,? ` + query + ' ON CONFLICT DO NOTHING')
      .bind(hash,v.id,proof,expires,...params,Date.now()),
    db.prepare('DELETE FROM tt_challenges WHERE id=?').bind(b.challenge)
  ]);
  requireValue(results[0].meta.changes === 1, 409, '开局验证已使用或已过期，请重试。');
  return json({ token, expires, mode: b.mode });
}

async function matchFor(db, request, s, v) {
  const auth = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '');
  requireValue(auth, 401, '需要有效的对局凭据。');
  const row = await db.prepare('SELECT id, mode, proof FROM tt_matches WHERE id=? AND guest=? AND host=? AND ended=0 AND expires>?')
    .bind(await digest(auth[1]),v.id,s.host,Date.now()).first();
  requireValue(row && !(s.verificationRequired && row.proof.startsWith(noWidget)), 401, '对局已结束或过期，请返回菜单重新开始。');
  return row;
}
async function openRound(db, match, b) {
  requireValue(Number.isSafeInteger(b.ordinal) && b.ordinal > 0 && validSpawn(b.spawn), 400, '回合初始位置无效。');
  requireValue(b.tiles === undefined || validTiles(b.tiles),400,'初始迷宫数据无效。');
  const tanks = b.spawn.map(({type,uid,x,y}) => ({type,uid,x,y}));
  const spawn = JSON.stringify(b.tiles ? {tanks,tiles:b.tiles} : tanks);
  await db.prepare(`INSERT INTO tt_rounds(id,match,ordinal,spawn,started)
    SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM tt_matches WHERE id=? AND ended=0 AND expires>?)
    AND ?=1+COALESCE((SELECT MAX(ordinal) FROM tt_rounds WHERE match=? AND settled=1),0)
    ON CONFLICT(match, ordinal) DO NOTHING`).bind(randomId(),match.id,b.ordinal,spawn,Date.now(),
      match.id,Date.now(),b.ordinal,match.id).run();
  const row = await db.prepare('SELECT id,spawn FROM tt_rounds WHERE match=? AND ordinal=?').bind(match.id,b.ordinal).first();
  requireValue(row && row.spawn === spawn,409,'回合顺序或初始位置不匹配。');
  return json({ round: row.id });
}

async function playRound(db, request, env, url, b, s, v) {
  const match = await matchFor(db,request,s,v);
  if (url.pathname === '/api/matches/end') {
    await db.prepare('UPDATE tt_matches SET ended=1 WHERE id=?').bind(match.id).run();
    return json({ ended: true });
  }
  requireValue(match.mode === 1,403,'只有单人模式参与排行榜。');
  if (url.pathname === '/api/rounds') return openRound(db,match,b);
  requireValue(typeof b.round === 'string' && /^[a-f0-9]{32}$/.test(b.round),400,'回合凭据无效。');
  const row = await db.prepare('SELECT * FROM tt_rounds WHERE id=? AND match=?').bind(b.round,match.id).first();
  requireValue(row,404,'找不到此回合。');
  const active = 'id=? AND settled=0 AND EXISTS (SELECT 1 FROM tt_matches WHERE id=? AND ended=0 AND expires>?)';
  if (url.pathname === '/api/rounds/shots') {
    const shots = b.shots;
    requireValue(!row.settled && Array.isArray(shots) && shots.length > 0 && shots.length <= 20 &&
      shots.every(shot => Number.isSafeInteger(shot?.uid) && Number.isSafeInteger(shot?.source?.uid)),
      400,'发射记录无效。');
    const references = JSON.stringify(shots.flatMap(s => [s.uid,s.source.uid]));
    const prior = await db.prepare('SELECT * FROM tt_projectiles WHERE round_id=? AND uid IN (SELECT value FROM json_each(?))')
      .bind(row.id,references).all();
    const now = Date.now(), known = new Map(prior.results.map(p => [p.uid,p]));
    requireValue(await validLaunches(env.ASSETS,url.origin,row,shots,known,now),422,'发射位置或来源无效。');
    await db.prepare(`INSERT INTO tt_projectiles(round_id,uid,type,x,y,seen)
      SELECT ?,value->>'$.uid',value->>'$.type',value->>'$.x',value->>'$.y',? FROM json_each(?)
      WHERE EXISTS (SELECT 1 FROM tt_rounds WHERE id=? AND settled=0)
      ON CONFLICT(round_id,uid) DO NOTHING`).bind(row.id,now,JSON.stringify(shots),row.id).run();
    return json({ observed: true });
  }
  if (url.pathname === '/api/rounds/hit') {
    const launch = Number.isSafeInteger(b.shot?.uid)
      ? await db.prepare('SELECT * FROM tt_projectiles WHERE round_id=? AND uid=?').bind(row.id,b.shot.uid).first()
      : null;
    const valid = !row.settled && (b.probe
      ? await validBlockedMuzzle(env.ASSETS,url.origin,row,b.target,b.probe,b.shot,launch,Date.now())
      : await validImpact(env.ASSETS,url.origin,row,b.target,b.shot,launch,Date.now()));
    requireValue(valid,422,'碰撞记录无效。');
    const column = b.target.type === 0 ? 'green_hit' : 'red_hit';
    await db.prepare('UPDATE tt_rounds SET '+column+'=COALESCE('+column+',?) WHERE '+active)
      .bind(Date.now(),row.id,match.id,Date.now()).run();
    return json({ observed: true });
  }
  if (row.settled) return json({ credited: false, settled: true });
  const firstHit = Math.min(row.red_hit ?? Infinity, row.green_hit ?? Infinity);
  requireValue(Number.isFinite(firstHit) && survivingTanks(row,b.survivors),422,'回合碰撞与场上坦克不符。');
  // The original waits three game seconds after the first death before NewRound.
  const wait = firstHit + 3000 - Date.now();
  requireValue(wait <= 0,425,'正在等待回合结算。',{ retryAfterMs: wait });
  // Compare both observed hit columns in the write itself: a concurrent second
  // death invalidates a now-stale survivor list. D1 runs tt_credit atomically.
  const result = await db.prepare('UPDATE tt_rounds SET settled=1 WHERE '+active+' AND green_hit IS ? AND red_hit IS ?')
    .bind(row.id,match.id,Date.now(),row.green_hit,row.red_hit).run();
  if (result.meta.changes === 0) {
    const latest = await db.prepare('SELECT settled FROM tt_rounds WHERE id=?').bind(row.id).first();
    requireValue(latest?.settled,409,'回合状态已变化。');
    return json({ credited: false, settled: true });
  }
  return json({ credited: row.green_hit == null && row.red_hit != null, settled: true });
}

const protectedPaths = new Set(['/api/matches/end','/api/rounds','/api/rounds/shots','/api/rounds/hit','/api/rounds/settle']);
async function route(request, env, ctx) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  const s = settings(url,env), db = env.DB;
  if (url.pathname === '/api/config' && request.method === 'GET') return json(config(s));
  requireValue(db,503,'排行榜数据库暂不可用。');
  if (url.pathname === '/api/leaderboard' && request.method === 'GET')
    return board(db,url,await guest(db,request,s,false),s);
  const opening = url.pathname === '/api/challenges';
  requireValue(opening || url.pathname === '/api/matches' || protectedPaths.has(url.pathname),404,'无此接口。');
  const b = await readBody(request,url);
  if (opening) {
    config(s);
    requireValue(Number.isInteger(b.mode) && b.mode >= 1 && b.mode <= 4,400,'游戏人数无效。');
  }
  const v = await guest(db,request,s,opening);
  requireValue(v,401,'需要当前游客会话，请重新验证。');
  if (opening) {
    const challenge = randomId(), expires = Date.now()+300000;
    await db.prepare('INSERT INTO tt_challenges(id,guest_hash,scope,host,mode,expires) VALUES (?,?,?,?,?,?)')
      .bind(challenge,v.cookie_hash,s.challengeScope,s.host,b.mode,expires).run();
    if (Math.random() < 0.05) ctx.waitUntil(db.batch([
      db.prepare('DELETE FROM tt_challenges WHERE id IN (SELECT id FROM tt_challenges WHERE scope IN (?,?) AND host=? AND expires<? LIMIT 100)')
        .bind(s.scope,s.scope + noWidget,s.host,Date.now()),
      db.prepare(`DELETE FROM tt_matches WHERE id IN (SELECT m.id FROM tt_matches m JOIN tt_guests g ON g.id=m.guest
        WHERE g.scope=? AND m.host=? AND m.expires<? LIMIT 25)`).bind(s.scope,s.host,Date.now())
    ]));
    return json({ ...config(s),challenge,expires },200,v.setCookie ? {'Set-Cookie':v.setCookie} : {});
  }
  if (url.pathname === '/api/matches') return startMatch(db,b,s,v);
  return playRound(db,request,env,url,b,s,v);
}

export default {
  async fetch(request,env,ctx) {
    try { return await route(request,env,ctx); }
    catch (error) {
      if (error instanceof RequestError) return json({ error: error.message, ...error.extra },error.status);
      return json({ error: '游戏服务暂不可用，请稍后重试。' },503);
    }
  }
};
