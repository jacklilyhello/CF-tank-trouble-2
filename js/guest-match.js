(() => {
  'use strict';
  const testing = new URLSearchParams(location.search).get('verification') === 'test';
  let pending, active, boundRuntime;

  async function api(path, { body, token, signal, cursor, keepalive } = {}) {
    const url = new URL('/api/' + path, location.origin);
    if (testing) url.searchParams.set('verification','test');
    if (cursor) url.searchParams.set('cursor',cursor);
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { method: body ? 'POST' : 'GET', headers,
      credentials: 'same-origin', cache: 'no-store', body: body && JSON.stringify(body), signal, keepalive });
    let result;
    try { result = await response.json(); } catch { result = {}; }
    if (!response.ok) throw Object.assign(new Error(result.error || '游戏服务暂不可用，请重试。'),
      { status: response.status, retryAfterMs: result.retryAfterMs });
    return result;
  }

  function notify(error) {
    window.dispatchEvent(new CustomEvent('tank-ranking-error', { detail: { message: error.message } }));
  }

  // Keep observations ordered even when the next round starts while D1 is
  // processing the previous one. Each operation is safe to retry after a lost reply.
  function enqueue(match, task) {
    match.queue = match.queue.then(async () => {
      if (match.failed) return;
      for (let attempt = 0;; attempt++) {
        try { await task(); return; }
        catch (error) {
          if (attempt >= 3 || (error.status && error.status !== 425 && error.status < 500)) {
            match.failed = true; notify(error); return;
          }
          await new Promise(resolve => setTimeout(resolve, error.retryAfterMs || (attempt+1)*400));
        }
      }
    });
  }

  function observe(action, before, callback) {
    const original = action.run;
    action.run = function() {
      const observeNow = () => {
        if (!active || active.mode !== 1 || boundRuntime.running_layout?.name !== '1 Player') return;
        try { callback(active); } catch { notify(new Error('本回合的排行榜记录暂不可用。')); }
      };
      if (before) observeNow();
      const result = original.apply(this,arguments);
      if (!before) observeNow();
      return result;
    };
  }

  function snapshot(inst,type) {
    return { uid:inst.uid,type,x:inst.x,y:inst.y,w:inst.width,h:inst.height,a:inst.angle,
      anim:inst.cur_animation.name,frame:inst.cur_frame };
  }

  function flushShots(match, round) {
    while (round.launches.length) {
      const shots = round.launches.splice(0,20);
      enqueue(match,() => api('rounds/shots',{token:match.token,body:{round:round.id,shots}}));
    }
  }

  function launcher(types, kind, shot, round) {
    // Fragment constructors run inside the mine/bomb's OnDestroyed selection.
    if (kind === 56) {
      const parents = [48,55].flatMap(type => types[type].getCurrentSol().getObjects()
        .map(p => ({inst:p,type,d:Math.hypot(p.x-shot.x,p.y-shot.y)})));
      const parent = parents.sort((a,b) => a.d-b.d)[0];
      if (parent) return snapshot(parent.inst,parent.type);
      return null;
    }
    const candidates = [0,9].flatMap(type => types[type].instances.map(t => ({
      inst:t,type,d:Math.hypot(t.getImagePoint(1,true)-shot.x,t.getImagePoint(1,false)-shot.y)
    })));
    // Draw extends/reflections of a death ray in approximately 50-pixel segments.
    if (kind === 202 && round.lastBeam) {
      const beam = round.lastBeam;
      candidates.push({inst:beam,type:202,d:Math.hypot(beam.x-shot.x,beam.y-shot.y)});
    }
    const source = candidates.sort((a,b) => a.d-b.d)[0];
    return source ? snapshot(source.inst,source.type) : null;
  }

  function wireRuntime(rt) {
    if (rt === boundRuntime) return;
    const types = rt.types_by_index, blocks = Object.values(rt.blocksBySid);
    // Last action of the solo layout's On start: both actual spawns have been chosen.
    observe(rt.actsBySid['2530921677471977'],false, match => {
      const spawn = [0,9].map(type => {
        const {uid,x,y} = types[type].instances[0];
        return {type,uid,x,y};
      });
      const ordinal = ++match.ordinal;
      const round = match.round = { ordinal, hit:new Set(),launches:[],lastBeam:null };
      // The layout event chooses spawns first; its event sheet then fills tilemap
      // 44 in the same tick. Snapshot that grid before any queued network work.
      const tiles = Promise.resolve().then(() => {
        const map = types[44].instances[0];
        return Array.from({length:100},(_,i) => map.getTileAt(i%10,Math.floor(i/10)));
      });
      enqueue(match,async () => {
        const data = await api('rounds',{ token:match.token,body:{ ordinal,spawn,tiles:await tiles } });
        round.id = data.round;
      });
    });

    // Construct clears its numeric object-reference table after loading. The
    // compiled actions still reference the live system action used to spawn a shot.
    for (const action of Object.values(rt.actsBySid)) {
      if (!['1 Player Sheet','Common'].includes(action.sheet.name) || action.func !== rt.system.acts.CreateObject) continue;
      const kind = types.indexOf(action.parameters[0]?.object);
      if (![48,49,50,54,55,56,58,202].includes(kind)) continue;
      observe(action,false,match => {
        const round = match.round;
        if (!round || round.finished) return;
        const shot = types[kind].getCurrentSol().getObjects()[0];
        const source = shot && launcher(types,kind,shot,round);
        if (!source) return;
        if (kind === 202) round.lastBeam = shot;
        const schedule = !round.launches.length;
        round.launches.push({uid:shot.uid,type:kind,x:shot.x,y:shot.y,source});
        if (schedule) queueMicrotask(() => flushShots(match,round));
      });
    }

    // Hook the picked objects of the original 12 projectile collision events
    // and two DeathRay overlap events just before the selected tank is destroyed.
    for (const block of blocks) {
      if (block.sheet.name !== '1 Player Sheet') continue;
      const shot = types.indexOf(block.conditions[0]?.type);
      if (![49,50,54,55,56,58,202].includes(shot)) continue;
      const destroy = block.actions.find(a => [types[0],types[9]].includes(a.type) && a.func === a.type.plugin.acts.Destroy);
      if (!destroy) continue;
      const target = types.indexOf(destroy.type);
      observe(block.actions[0],true,match => {
        const round = match.round;
        if (!round || round.hit.has(target)) return;
        const victim = types[target].getCurrentSol().getObjects()[0];
        const projectiles = types[shot].getCurrentSol().getObjects();
        const projectile = projectiles.find(p => rt.testOverlap(victim,p)) || projectiles[0];
        if (!victim || !projectile) return;
        flushShots(match,round);
        round.hit.add(target);
        const impact = {target:snapshot(victim,target),shot:snapshot(projectile,shot)};
        enqueue(match,() => api('rounds/hit',{ token:match.token,body:{ round:round.id,...impact } }));
      });
    }

    // Common's Fire subevents also kill a tank when its gun is already inside a
    // maze wall. These use t13/t14 as short pinned probes, not a projectile hit.
    for (const block of blocks) {
      const probeType = types.indexOf(block.conditions[0]?.type);
      if (block.sheet.name !== 'Common' || ![13,14].includes(probeType) ||
          block.conditions[0].parameters[0]?.object !== types[44]) continue;
      const targetType = probeType === 13 ? 0 : 9;
      if (!block.actions.some(a => a.type === types[targetType] && a.func === a.type.plugin.acts.Destroy)) continue;
      const ammunition = block.conditions[1]?.parameters[0]?.object;
      observe(block.actions[0],true,match => {
        const round = match.round;
        if (!round || round.hit.has(targetType)) return;
        const tank = types[targetType].getCurrentSol().getObjects()[0];
        const x = tank.getImagePoint(1,true), y = tank.getImagePoint(1,false);
        const probes = types[probeType].getCurrentSol().getObjects().slice();
        probes.sort((a,b) => Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y));
        if (!probes.length) return;
        const impact = { target:snapshot(tank,targetType),probe:snapshot(probes[0],probeType) };
        if (ammunition) {
          const shot = ammunition.getCurrentSol().getObjects()[0];
          if (!shot) return;
          impact.shot = snapshot(shot,types.indexOf(ammunition));
        }
        flushShots(match,round);
        round.hit.add(targetType);
        enqueue(match,() => api('rounds/hit',{token:match.token,body:{round:round.id,...impact}}));
      });
    }

    // All three solo NewRound(...) call sites run after UpdateScores. The actual
    // GreenScore increment lives inside Common's NewRound(1), action 3699093513706514.
    // Send the surviving instance IDs; the Worker calculates the point from hits.
    for (const sid of ['3207130175657931','2851184381696474','2317101218670487']) {
      observe(rt.actsBySid[sid],false,match => {
        const round = match.round;
        if (!round || round.finished) return;
        round.finished = true;
        const survivors = [0,9].flatMap(t => types[t].instances.map(i => i.uid));
        enqueue(match,() => api('rounds/settle',{ token:match.token,body:{ round:round.id,survivors } }));
      });
    }
    boundRuntime = rt;
  }

  async function config(mode, signal) {
    const request = {};
    pending = request;
    const data = await api('challenges',{ body:{ mode },signal });
    if (pending !== request || signal?.aborted) throw new DOMException('已取消','AbortError');
    if (typeof data.verificationRequired !== 'boolean' || !data.challenge ||
        (testing && !data.verificationRequired)) throw new Error('游戏服务暂不可用，请重试。');
    Object.assign(request,{ mode,challenge:data.challenge,verificationRequired:data.verificationRequired });
    return data;
  }

  async function start(mode,token,signal) {
    const request = pending;
    if (signal?.aborted) throw new DOMException('已取消','AbortError');
    if (request?.mode !== mode || !request.challenge) throw new Error('请重新开始对局。');
    const body = { mode,challenge:request.challenge };
    if (request.verificationRequired) {
      if (!token) throw new Error('请重新开始验证。');
      body.token = token;
    }
    // Once sent, read the reply even if the player goes Back. A cancelled
    // start can then close the newly issued match with its server credential.
    const data = await api('matches',{ body });
    if (!data.token || data.mode !== mode) throw new Error('开局失败，请重试。');
    if (pending !== request || signal?.aborted) {
      void api('matches/end',{ body:{},token:data.token,keepalive:true }).catch(() => {});
      throw new DOMException('已取消','AbortError');
    }
    const rt = window.cr_getC2Runtime();
    wireRuntime(rt);
    active = { mode,token:data.token,queue:Promise.resolve(),ordinal:0,round:null,failed:false };
    pending = null;
  }

  function end() {
    pending = null;
    const match = active;
    active = null;
    // Already finalized original rounds finish their acknowledgements. An
    // unfinalized round never enqueues a settlement and ends without a point.
    if (match) void match.queue.then(() => api('matches/end',{
      body:{},token:match.token,keepalive:true
    })).catch(() => {});
  }
  window.addEventListener('pagehide',end);
  window.TankMatch = Object.freeze({ config,start,end,leaderboard: cursor => api('leaderboard',{cursor}) });
})();
