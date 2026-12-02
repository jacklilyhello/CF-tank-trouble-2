// This function is embedded in the Script Studio program. Its page-side observer
// reads the original maze, pickups and projectile ownership. All play is through
// Chromium's keyboard, including clearing unwanted drops with the other player.
async function exerciseWeapon(page, item, onEquipped, onTrace) {
    const { name, key, frame, projectile, tankType } = item;
    const huntLimitMs = 9 * 60 * 1000;
    await page.evaluate(({name, key, frame, tankType, projectile}) => {
        const rt = window.cr_getC2Runtime(), types = rt.types_by_index;
        const player = tankType === 0 ? 1 : 2, helperType = tankType === 0 ? 9 : 0;
        const ownerSlot = projectile === 54 ? 7 : 1;
        const keys = {0:{up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight',fire:'m'},
            9:{up:'e',down:'d',left:'s',right:'f',fire:'q'}};
        for (const [type, number] of [[0,1],[9,2]]) {
            const original = type === 0 ? [38,40,37,39,77] : [69,68,83,70,81];
            for (const [i,action] of ['Up','Down','Left','Right','Fire'].entries()) {
                if (rt.all_global_vars.find(v => v.name === 'P' + number + action + '_').getValue() !== original[i])
                    throw Error('Natural weapon trial requires original two-player bindings');
            }
        }
        const snapshot = o => o && ({uid:o.uid,puid:o.puid,x:o.x,y:o.y,angle:o.angle,animation:o.cur_animation?.name,frame:o.cur_frame});
        const tank = type => types[type].instances[0];
        const scores = () => ['GreenScore','RedScore'].map(k => rt.all_global_vars.find(v => v.name === k).getValue());
        const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
        const trace = { name, key, expectedPlayer:player, started:Date.now(), rounds:[], spawns:[], helperKeys:0,
            nativeMovement:0, presses:0, collected:0, natural:true };
        const seen = new Map();
        let round, removed, nextUid, route, grid, progress, discharge, stalled;
        function finishRound() {
            if (!round) return;
            round.endTick = rt.tickcount;
            round.endScores = scores();
        }
        function observeProjectile(o, source) {
            if (nextUid == null || trace.shot || o.type !== types[projectile] ||
                o.uid < nextUid || o.instance_vars[ownerSlot] !== player) return;
            trace.shot = {...snapshot(o), tick:rt.tickcount, source, ownerSlot, owner:o.instance_vars[ownerSlot]};
        }
        function sample() {
            const shooter = tank(tankType);
            if (rt.running_layout?.name !== '2 Player' || !shooter) return;
            // Construct reuses the exported UID for layout-placed tanks after
            // every NewRound. The runtime assigns a fresh puid on each creation.
            if (round?.shooter.puid !== shooter.puid) {
                finishRound();
                round = {number:trace.rounds.length+1,tick:rt.tickcount,shooter:snapshot(shooter),
                    helper:snapshot(tank(helperType)),mapPuid:types[44].instances[0]?.puid,
                    startScores:scores(),keys:[],removals:[],recoveries:[]};
                trace.rounds.push(round);
                grid = route = progress = removed = discharge = stalled = null;
                seen.clear();
            }
            for (const drop of types[46].instances) {
                if (seen.has(drop.uid)) continue;
                const spawn = {...snapshot(drop),tick:rt.tickcount,tank:snapshot(shooter), movement:trace.nativeMovement};
                seen.set(drop.uid,spawn);
                trace.spawns.push({round:round.number,uid:drop.uid,frame:drop.cur_frame,x:drop.x,y:drop.y,tick:rt.tickcount});
            }
            if (removed && !trace.equipped && !rt.getObjectByUID(removed.uid) &&
                shooter.puid === removed.tank.puid && shooter.cur_animation.name === name && shooter.cur_frame === 0) {
                trace.pickup = removed.spawn;
                trace.removed = {uid:removed.uid,tick:removed.tick,tank:removed.tank};
                trace.equipped = {...snapshot(shooter),tick:rt.tickcount};
                trace.collected++;
            }
            if (nextUid != null) {
                for (const o of types[projectile].instances) observeProjectile(o,'tick2');
                for (const o of rt.createRow) observeProjectile(o,'tick2-pending');
            }
        }
        function destroyed(o) {
            if (round && [types[46],types[0],types[9]].includes(o.type))
                round.removals.push({tick:rt.tickcount,type:o.type.index,...snapshot(o)});
            if (o.type === types[46] && o.cur_frame === frame) {
                const spawn = seen.get(o.uid), shooter = tank(tankType), other = tank(helperType);
                // Require actual travel after this naturally observed drop appeared.
                if (spawn && shooter?.puid === spawn.tank.puid && rt.testOverlap(shooter,o) &&
                    (!other || !rt.testOverlap(other,o)) && distance(spawn.tank,shooter) > 2 &&
                    trace.nativeMovement > spawn.movement)
                    removed = {uid:o.uid,tick:rt.tickcount,tank:snapshot(shooter),spawn};
            }
            observeProjectile(o,'destroy');
        }
        function keydown(e) {
            if (!e.isTrusted || e.repeat) return;
            const wanted = keys[tankType], code = e.key.toLowerCase();
            if (round) round.keys.push([rt.tickcount,'down',e.code]);
            if ([wanted.up,wanted.down].some(k => k.toLowerCase() === code)) trace.nativeMovement++;
            if (Object.values(keys[helperType]).some(k => k.toLowerCase() === code)) trace.helperKeys++;
            if (code !== key) return;
            trace.presses++;
            const shooter = tank(tankType);
            if (trace.presses === 1 && trace.equipped?.puid === shooter?.puid && shooter.cur_animation.name === name) {
                nextUid = rt.next_uid;
                trace.press = {tick:rt.tickcount, minimumUid:nextUid,tank:snapshot(shooter)};
            }
        }
        function keyup(e) {
            if (round && e.isTrusted) round.keys.push([rt.tickcount,'up',e.code]);
        }
        const observer = {tick2:sample};
        rt.tick2Me(observer);
        rt.addDestroyCallback(destroyed);
        window.addEventListener('keydown',keydown,true);
        window.addEventListener('keyup',keyup,true);

        function maze() {
            const map = types[44].instances[0];
            if (!map) return null;
            // Spawn event 6388544763699413 uses TileToPosition + half a tile,
            // so passage centres are one full tile from the top/left origin.
            const cols = Math.round(map.width/map.tilewidth) - 1, rows = Math.round(map.height/map.tileheight) - 1;
            if (cols !== 9 || rows !== 9) throw Error('Unexpected original two-player maze size');
            // Map generation and a naturally fired WallBreaker can also change
            // wall geometry while the same tilemap instance is alive.
            const tiles = [];
            for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) tiles.push(map.getTileAt(x,y));
            const fingerprint = tiles.join(',');
            if (grid?.puid === map.puid && grid.tiles === fingerprint) return grid;
            route = progress = null;
            const nodes = Array.from({length:cols*rows},(_,i) => ({
                x:map.x + (1 + i%cols)*map.tilewidth, y:map.y + (1 + Math.floor(i/cols))*map.tileheight,
                i, neighbors:[]
            }));
            for (const p of nodes) for (const q of [p.i%cols < cols-1 && nodes[p.i+1],nodes[p.i+cols]]) {
                if (q && !rt.testSegmentOverlap(p.x,p.y,q.x,q.y,map)) {
                    p.neighbors.push(q.i); q.neighbors.push(p.i);
                }
            }
            grid = {map,puid:map.puid,tiles:fingerprint,nodes}; return grid;
        }
        function pathTo(actor,actorType,drop,candidates) {
            const {map,nodes} = maze();
            const nearest = o => nodes.reduce((a,b) => distance(a,o) < distance(b,o) ? a : b);
            const goal = nearest(drop);
            const other = tank(actorType === 0 ? 9 : 0);
            const blocked = new Set(candidates.filter(p => p !== drop).map(p => nearest(p).i));
            // Two original drops can share a cell. It remains possible to drive
            // there; the collision and actual equipped animation determine the result.
            blocked.delete(goal.i);
            if (other && distance(actor,other) > 25) blocked.add(nearest(other).i);
            const previous = new Map([[goal.i,null]]), queue = [goal.i];
            for (let j = 0; j < queue.length; j++) {
                for (const i of nodes[queue[j]].neighbors) {
                    if (previous.has(i) || blocked.has(i)) continue;
                    previous.set(i,queue[j]); queue.push(i);
                }
            }
            // A tank midway between cells may be nearest a centre on the other
            // side of a wall. Enter the BFS tree through a reachable nearby centre.
            const starts = nodes.filter(n => previous.has(n.i) && !blocked.has(n.i) &&
                distance(n,actor) <= map.tilewidth*1.15 &&
                !rt.testSegmentOverlap(actor.x,actor.y,n.x,n.y,map));
            starts.sort((a,b) => distance(a,actor)-distance(b,actor));
            const start = starts.find(n => !(stalled?.puid === actor.puid && stalled.i === n.i &&
                Date.now() < stalled.until)) || starts[0];
            if (!start || (other && blocked.has(goal.i))) return null;
            const stops = [];
            for (let i = start.i; i !== null; i = previous.get(i)) stops.push(nodes[i]);
            if (distance(actor,start) < 4) stops.shift();
            if (!stops.length || distance(stops.at(-1),drop) > 2) stops.push({x:drop.x,y:drop.y});
            return {actorType,uid:actor.uid,drop:drop.uid,stops};
        }
        const wait = ms => ({ms});
        function helperCommand(actor) {
            const controls = keys[helperType], weapon = actor.cur_animation.name;
            if (!discharge || discharge.puid !== actor.puid || discharge.weapon !== weapon)
                discharge = {puid:actor.puid,weapon,attempts:0};
            discharge.attempts++;
            if (weapon === 'WallBreaker') {
                // The original WallBreaker event puts the weapon back when its
                // reticle targets a boundary. Turn to find a destructible tile.
                const sight = types[helperType === 0 ? 292 : 293].instances[0];
                if (!sight || sight.x < 250 || sight.x > 715 || sight.y < 85 || sight.y > 545)
                    return {key:controls.right,ms:125,rest:500};
            }
            // A held GatlingGun fires on the original 0.1s IsKeyCodeDown
            // interval. DeathRay charges, fires, and returns to Default later.
            if (weapon === 'GatlingGun') return {key:controls.fire,ms:1000,rest:250};
            if (weapon === 'DeathRay') return {key:controls.fire,ms:100,rest:1600};
            // When a terrain or pickup obstruction requires a new round, vary
            // the helper's heading so repeated bullets do not retrace one path.
            if (weapon === 'Default' && discharge.attempts % 4 === 0)
                return {key:controls.right,ms:180};
            return {key:controls.fire,ms:100,rest:400};
        }
        function plan() {
            if (trace.equipped) return {equipped:true};
            const shooter = tank(tankType), helper = tank(helperType);
            const drops = types[46].instances;
            if (!shooter || !helper || rt.running_layout?.name !== '2 Player' || !maze()) return wait(320);
            round.lastObserved = {tick:rt.tickcount,shooter:snapshot(shooter),helper:snapshot(helper),
                drops:drops.map(o => ({uid:o.uid,frame:o.cur_frame,x:o.x,y:o.y}))};
            const desired = drops.filter(o => o.cur_frame === frame);
            const needReset = shooter.cur_animation.name !== 'Default';
            const problemDrops = drops.filter(o => o.cur_frame !== frame);
            // A full board stops the original 12-second spawn event. The other
            // player can collect/discharge unwanted weapons without a pre-shot
            // from the player whose first Q/M is under observation.
            let actorType = tankType;
            let routeTo = null;
            function choose(type,targets) {
                const actor = tank(type);
                if (route?.actorType === type && route.uid === actor.uid &&
                    targets.some(o => o.uid === route.drop) && route.stops.length) return route;
                const paths = targets.map(drop => pathTo(actor,type,drop,drops)).filter(Boolean);
                return paths.sort((a,b) => a.stops.length-b.stops.length)[0];
            }
            if (!needReset) routeTo = choose(tankType,desired);
            if (!routeTo) {
                if (!needReset && !desired.length && drops.length < 3) return wait(550);
                actorType = helperType;
                if (needReset || helper.cur_animation.name !== 'Default' || !problemDrops.length) {
                    route = null;
                    return helperCommand(helper);
                }
                routeTo = choose(helperType,problemDrops);
                if (!routeTo) return helperCommand(helper);
            }
            route = routeTo;
            const actor = tank(actorType), controls = keys[actorType];
            while (route.stops.length > 1 && distance(actor,route.stops[0]) < 4) route.stops.shift();
            const next = route.stops[0], dx = next.x-actor.x, dy = next.y-actor.y;
            const delta = Math.atan2(Math.sin(Math.atan2(dy,dx)-actor.angle),Math.cos(Math.atan2(dy,dx)-actor.angle));
            const remaining = Math.hypot(dx,dy);
            if (!progress || progress.puid !== actor.puid || progress.next !== next ||
                remaining < progress.best-3) {
                progress = {puid:actor.puid,next,best:remaining,at:Date.now()};
            } else if (Date.now()-progress.at > 3200) {
                // Back out of a corner or of contact with the other tank and choose a new path.
                round.recoveries.push({tick:rt.tickcount,type:actorType,tank:snapshot(actor),drop:route.drop,
                    waypoint:{x:next.x,y:next.y}});
                stalled = {puid:actor.puid,i:next.i,until:Date.now()+2500};
                route = progress = null;
                return {key:controls.down,ms:200};
            }
            if (Math.abs(delta) > .13)
                return {key:delta > 0 ? controls.right : controls.left,ms:Math.max(20,Math.min(260,Math.abs(delta)*218))};
            // The original forward speed is 125 units/s. Stop before each corner.
            return {key:controls.up,ms:Math.max(25,Math.min(240,(Math.hypot(dx,dy)-1)*7.5))};
        }
        window.naturalWeaponTrial = {
            name, trace, plan, stop() {
                finishRound();
                rt.untick2Me(observer); rt.removeDestroyCallback(destroyed);
                window.removeEventListener('keydown',keydown,true);
                window.removeEventListener('keyup',keyup,true);
            }
        };
        sample();
    }, {name,key,frame,projectile,tankType});

    const until = Date.now() + huntLimitMs;
    try {
        while (Date.now() < until) {
            const command = await page.evaluate(() => window.naturalWeaponTrial.plan());
            if (command.equipped) break;
            if (command.key) {
                await page.keyboard.down(command.key);
                try { await page.waitForTimeout(command.ms); }
                finally { await page.keyboard.up(command.key); }
                if (command.rest) await page.waitForTimeout(command.rest);
            } else await page.waitForTimeout(command.ms);
        }
        if (!await page.evaluate(() => Boolean(window.naturalWeaponTrial.trace.equipped)))
            throw Error('Timed out waiting for a naturally spawned and collected ' + name);
        await onEquipped(name);
        await page.keyboard.press(key,{delay:90});
        await page.waitForFunction(() => Boolean(window.naturalWeaponTrial.trace.shot),undefined,{timeout:4000});
        const trace = await page.evaluate(() => window.naturalWeaponTrial.trace);
        if (trace.presses !== 1 || trace.collected !== 1 || trace.press.tank.puid !== trace.removed.tank.puid ||
            trace.shot.uid < trace.press.minimumUid || trace.shot.owner !== trace.expectedPlayer)
            throw Error('Expected one trusted fire press from the tank that collected the natural pickup');
        return {weapon:name,pickupId:trace.pickup.uid,equipped:true,key,projectileUid:trace.shot.uid,projectile:trace.shot.uid,trace};
    } finally {
        const trace = await page.evaluate(() => {
            const run = window.naturalWeaponTrial;
            run.stop();
            delete window.naturalWeaponTrial;
            return run.trace;
        });
        onTrace(trace);
    }
}
module.exports = { exerciseWeapon };
