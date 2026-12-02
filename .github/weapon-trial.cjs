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
        const snapshot = o => o && ({uid:o.uid,x:o.x,y:o.y,angle:o.angle,animation:o.cur_animation?.name,frame:o.cur_frame});
        const tank = type => types[type].instances[0];
        const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
        const trace = { name, key, expectedPlayer:player, started:Date.now(), rounds:[], spawns:[], helperKeys:0,
            nativeMovement:0, presses:0, collected:0, natural:true };
        const seen = new Map();
        let removed, nextUid, route, grid, progress;
        function observeProjectile(o, source) {
            if (nextUid == null || trace.shot || o.type !== types[projectile] ||
                o.uid < nextUid || o.instance_vars[ownerSlot] !== player) return;
            trace.shot = {...snapshot(o), tick:rt.tickcount, source, ownerSlot, owner:o.instance_vars[ownerSlot]};
        }
        function sample() {
            const shooter = tank(tankType);
            if (rt.running_layout?.name !== '2 Player' || !shooter) return;
            if (trace.rounds.at(-1)?.uid !== shooter.uid) {
                trace.rounds.push({...snapshot(shooter),tick:rt.tickcount});
                grid = route = progress = removed = null;
                seen.clear();
            }
            for (const drop of types[46].instances) {
                if (seen.has(drop.uid)) continue;
                const spawn = {...snapshot(drop),tick:rt.tickcount,tank:snapshot(shooter), movement:trace.nativeMovement};
                seen.set(drop.uid,spawn);
                trace.spawns.push({uid:drop.uid,frame:drop.cur_frame,x:drop.x,y:drop.y,tick:rt.tickcount});
            }
            if (removed && !trace.equipped && !rt.getObjectByUID(removed.uid) &&
                shooter.uid === removed.tank.uid && shooter.cur_animation.name === name && shooter.cur_frame === 0) {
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
            if (o.type === types[46] && o.cur_frame === frame) {
                const spawn = seen.get(o.uid), shooter = tank(tankType), other = tank(helperType);
                // Require actual travel after this naturally observed drop appeared.
                if (spawn && shooter?.uid === spawn.tank.uid && rt.testOverlap(shooter,o) &&
                    (!other || !rt.testOverlap(other,o)) && distance(spawn.tank,shooter) > 2 &&
                    trace.nativeMovement > spawn.movement)
                    removed = {uid:o.uid,tick:rt.tickcount,tank:snapshot(shooter),spawn};
            }
            observeProjectile(o,'destroy');
        }
        function keydown(e) {
            if (!e.isTrusted || e.repeat) return;
            const wanted = keys[tankType], code = e.key.toLowerCase();
            if ([wanted.up,wanted.down].some(k => k.toLowerCase() === code)) trace.nativeMovement++;
            if (Object.values(keys[helperType]).some(k => k.toLowerCase() === code)) trace.helperKeys++;
            if (code !== key) return;
            trace.presses++;
            const shooter = tank(tankType);
            if (trace.presses === 1 && trace.equipped?.uid === shooter?.uid && shooter.cur_animation.name === name) {
                nextUid = rt.next_uid;
                trace.press = {tick:rt.tickcount, minimumUid:nextUid,tank:snapshot(shooter)};
            }
        }
        const observer = {tick2:sample};
        rt.tick2Me(observer);
        rt.addDestroyCallback(destroyed);
        window.addEventListener('keydown',keydown,true);

        function maze() {
            if (grid) return grid;
            const map = types[44].instances[0];
            if (!map) return null;
            // Spawn event 6388544763699413 uses TileToPosition + half a tile,
            // so passage centres are one full tile from the top/left origin.
            const cols = Math.round(map.width/map.tilewidth) - 1, rows = Math.round(map.height/map.tileheight) - 1;
            if (cols !== 9 || rows !== 9) throw Error('Unexpected original two-player maze size');
            const nodes = Array.from({length:cols*rows},(_,i) => ({
                x:map.x + (1 + i%cols)*map.tilewidth, y:map.y + (1 + Math.floor(i/cols))*map.tileheight,
                i, neighbors:[]
            }));
            for (const p of nodes) for (const q of [p.i%cols < cols-1 && nodes[p.i+1],nodes[p.i+cols]]) {
                if (q && !rt.testSegmentOverlap(p.x,p.y,q.x,q.y,map)) {
                    p.neighbors.push(q.i); q.neighbors.push(p.i);
                }
            }
            grid = {map,nodes}; return grid;
        }
        function pathTo(actor,actorType,drop,candidates) {
            const {map,nodes} = maze();
            const nearest = o => nodes.reduce((a,b) => distance(a,o) < distance(b,o) ? a : b);
            const start = nearest(actor), goal = nearest(drop);
            const other = tank(actorType === 0 ? 9 : 0);
            const blocked = new Set(candidates.filter(p => p !== drop).map(p => nearest(p).i));
            if (other && distance(actor,other) > 25) blocked.add(nearest(other).i);
            const previous = new Map([[start.i,null]]), queue = [start.i];
            for (let j = 0; j < queue.length && !previous.has(goal.i); j++) {
                for (const i of nodes[queue[j]].neighbors) {
                    if (previous.has(i) || blocked.has(i)) continue;
                    previous.set(i,queue[j]); queue.push(i);
                }
            }
            if (!previous.has(goal.i)) return null;
            const stops = [];
            for (let i = goal.i; i !== null; i = previous.get(i)) stops.unshift(nodes[i]);
            // Start from the nearest passage centre before making any corner.
            if (distance(actor,start) < 4) stops.shift();
            if (!stops.length || distance(stops.at(-1),drop) > 2) stops.push({x:drop.x,y:drop.y});
            // A tank midway between cells can be nearer a centre across a wall.
            if (rt.testSegmentOverlap(actor.x,actor.y,stops[0].x,stops[0].y,map)) return null;
            return {actorType,uid:actor.uid,drop:drop.uid,stops};
        }
        const wait = ms => ({ms});
        function plan() {
            if (trace.equipped) return {equipped:true};
            const shooter = tank(tankType), helper = tank(helperType);
            const drops = types[46].instances;
            if (!shooter || !helper || !maze() || rt.running_layout?.name !== '2 Player') return wait(320);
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
                    return {key:keys[helperType].fire,ms:100,rest:350};
                }
                routeTo = choose(helperType,problemDrops);
                if (!routeTo) return {key:keys[helperType].fire,ms:100,rest:350};
            }
            route = routeTo;
            const actor = tank(actorType), controls = keys[actorType];
            while (route.stops.length > 1 && distance(actor,route.stops[0]) < 4) route.stops.shift();
            const next = route.stops[0], dx = next.x-actor.x, dy = next.y-actor.y;
            const delta = Math.atan2(Math.sin(Math.atan2(dy,dx)-actor.angle),Math.cos(Math.atan2(dy,dx)-actor.angle));
            if (!progress || progress.uid !== actor.uid || distance(progress,actor) > 4) {
                progress = {uid:actor.uid,x:actor.x,y:actor.y,at:Date.now()};
            } else if (Date.now()-progress.at > 3200) {
                // Back out of a corner or of contact with the other tank and choose a new path.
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
                rt.untick2Me(observer); rt.removeDestroyCallback(destroyed);
                window.removeEventListener('keydown',keydown,true);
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
        if (trace.presses !== 1 || trace.collected !== 1 || trace.press.tank.uid !== trace.removed.tank.uid ||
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
