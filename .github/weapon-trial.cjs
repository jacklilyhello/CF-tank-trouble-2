async function exerciseWeapon(page, item, onEquipped, onTrace) {
    const { tankType, frame, projectile, key, name } = item;
    // Keep this observer self-contained for Script Studio. It uses the original layout's
    // startup/death flags and the original Fire event's projectile owner fields.
    await page.evaluate(item => {
        const r = cr_getC2Runtime();
        const player = item.tankType === 0 ? 1 : 2;
        const ownerSlot = item.projectile === 54 ? 7 : 1;
        const snap = o => o && ({ uid: o.uid, x: o.x, y: o.y, angle: o.angle,
            animation: o.cur_animation?.name, frame: o.cur_frame, onScreen: o.type.plugin.cnds.IsOnScreen.call(o) });
        const tanks = () => [0, 9].map(type => r.types_by_index[type].instances[0]);
        const gv = n => r.all_global_vars.find(v => v.name === n)?.getValue();
        const state = () => {
            const t = tanks();
            return { tick: r.tickcount, layout: r.running_layout?.name, firstTick: r.layout_first_tick,
                changing: Boolean(r.changelayout), death: [gv('GreenDeath'), gv('RedDeath')], updateScores: gv('UpdateScores'),
                groups: ['gamep2','generalp2','powerupsp2','firing'].map(n => Boolean(r.groups_by_name[n]?.group_active)),
                keys: [gv('KeyP1'), gv('KeyP2')], tanks: t.map(snap),
                distance: t.every(Boolean) ? Math.hypot(t[0].x-t[1].x, t[0].y-t[1].y) : null };
        };
        const trace = window.weaponTrace = { name: item.name, key: item.key, expectedPlayer: player,
            initial: state(), placements: 0, presses: 0, preparationKeys: [], collectorChanges: [] };
        let pickup, shooter, other, minimumUid;
        let previous = '', stable = 0;
        function observeShot(o, source) {
            if (o.type !== r.types_by_index[item.projectile] || minimumUid === undefined ||
                o.uid < minimumUid || trace.shot || o.instance_vars[ownerSlot] !== player) return;
            trace.shot = { ...snap(o), source, tick: r.tickcount, ownerSlot, owner: o.instance_vars[ownerSlot],
                distanceFromMuzzle: Math.hypot(o.x-trace.press.muzzle.x, o.y-trace.press.muzzle.y),
                angleDelta: Math.atan2(Math.sin(o.angle-trace.press.tank.angle), Math.cos(o.angle-trace.press.tank.angle)) };
        }
        function sampleShots(source) {
            if (minimumUid === undefined) return;
            for (const o of r.types_by_index[item.projectile].instances) observeShot(o, source);
            for (const o of r.createRow) observeShot(o, source);
        }
        function onKey(e) {
            if (!e.isTrusted || e.keyCode !== item.key.toUpperCase().charCodeAt(0)) return;
            trace.presses++;
            const t = r.getObjectByUID(shooter);
            if (!t || trace.presses !== 1) return;
            minimumUid = r.next_uid;
            trace.press = { tick: r.tickcount, minimumUid, tank: snap(t), muzzle: { x: t.getImagePoint(1, true), y: t.getImagePoint(1, false) } };
        }
        function afterKey(e) { if (e.isTrusted) sampleShots('after-keydown'); }
        function collect() {
            const t = tanks(), current = t.map(snap);
            if (!pickup || !t.every(Boolean)) return;
            for (let i = 0; i < 2; i++) {
                if (current[i].animation !== 'Default' && !trace.collectorChanges.some(c => c.uid === current[i].uid && c.animation === current[i].animation)) {
                    trace.collectorChanges.push({ player: i+1, tick: r.tickcount, ...current[i] });
                }
            }
            if (trace.removed && !trace.equipped && !r.getObjectByUID(trace.pickup.uid) &&
                t[player-1].uid === shooter && t[2-player].uid === other && t[player-1].cur_animation.name === item.name &&
                t[player-1].cur_frame === 0 && t[2-player].cur_animation.name === 'Default') trace.equipped = state();
        }
        const observer = { tick2() {
            const current = state();
            if (!pickup) {
                const signature = JSON.stringify(current.tanks);
                stable = signature === previous && !current.firstTick && !current.changing && current.layout === '2 Player' &&
                    current.death.every(v => v === 0) && current.updateScores === 0 &&
                    current.groups.every(Boolean) && current.tanks.every(t => t?.onScreen && t.animation === 'Default') ? stable + 1 : 0;
                previous = signature; trace.stableTicks = stable; trace.latest = current;
            } else collect();
            sampleShots('tick2');
        } };
        function destroyed(o) {
            if (pickup && o.uid === trace.pickup.uid) trace.removed = { tick: r.tickcount, pickup: snap(o), tanks: tanks().map(snap) };
            observeShot(o, 'destroy');
        }
        r.tick2Me(observer);
        r.addDestroyCallback(destroyed);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keydown', afterKey);
        window.placeWeapon = () => {
            if (trace.placements || stable < 3) throw Error('Weapon fixture is not ready');
            const t = tanks(), target = t[player-1];
            if (Math.hypot(t[0].x-t[1].x,t[0].y-t[1].y) < 50) throw Error('Tanks too close for exclusive pickup');
            trace.ready = state();
            shooter = target.uid; other = t[2-player].uid;
            pickup = r.createInstance(r.types_by_index[46], target.layer, target.x, target.y);
            trace.placements++;
            const acts = pickup.type.plugin.acts;
            acts.SetAnimFrame.call(pickup, item.frame); acts.StopAnim.call(pickup);
            trace.pickup = { ...snap(pickup), tick: r.tickcount, overlaps: t.map(o => r.testOverlap(o,pickup)) };
            if (!trace.pickup.overlaps[player-1] || trace.pickup.overlaps[2-player] || pickup.cur_frame !== item.frame)
                throw Error('Pickup must overlap only its intended tank on the required frame');
        };
        window.stopWeapon = () => {
            r.untick2Me(observer); r.removeDestroyCallback(destroyed);
            window.removeEventListener('keydown', onKey, true); window.removeEventListener('keydown', afterKey);
        };
    }, { tankType, frame, projectile, key, name });
    try {
        await page.waitForFunction(() => window.weaponTrace.stableTicks >= 3, undefined, { timeout: 7000 });
        // Both spawns are selected independently from the original 9x9 grid.
        // Separate a shared spawn through P1's original keys, before placing anything.
        // Straight travel can pass an entire maze cell. Continuous steering alone
        // can draw a small circle around the shared spawn without ever separating.
        for (const [direction, turn, duration] of [
            ['ArrowUp', false, 650], ['ArrowDown', false, 900],
            ['ArrowUp', true, 180], ['ArrowUp', false, 750], ['ArrowDown', false, 900],
            ['ArrowDown', true, 180], ['ArrowUp', false, 750], ['ArrowDown', false, 900]
        ]) {
            if (await page.evaluate(() => window.weaponTrace.latest.distance >= 50)) break;
            const keys = turn ? [direction, 'ArrowRight'] : [direction];
            await page.evaluate(keys => window.weaponTrace.preparationKeys.push(keys), keys);
            for (const k of keys) await page.keyboard.down(k);
            try {
                // Reaching a wall ends this movement pulse normally. Studio and CDP
                // use different error wrappers for an expired Playwright wait.
                await page.evaluate(ms => new Promise(resolve => {
                    const end = performance.now() + ms;
                    function next() {
                        if (window.weaponTrace.latest.distance >= 50 || performance.now() >= end) resolve();
                        else requestAnimationFrame(next);
                    }
                    next();
                }), duration);
            } finally { for (const k of keys.reverse()) await page.keyboard.up(k); }
        }
        await page.waitForFunction(() => window.weaponTrace.stableTicks >= 3 && window.weaponTrace.latest.distance >= 50,
            undefined, { timeout: 5000 });
        await page.evaluate(() => window.placeWeapon());
        await page.waitForFunction(() => Boolean(window.weaponTrace.equipped), undefined, { timeout: 5000 });
        await onEquipped(name);
        await page.keyboard.press(key, { delay: 90 });
        await page.waitForFunction(() => Boolean(window.weaponTrace.shot), undefined, { timeout: 3500 });
        const trace = await page.evaluate(() => window.weaponTrace);
        if (trace.presses !== 1 || trace.placements !== 1 || trace.press?.tank?.uid !== trace.ready.tanks[trace.expectedPlayer-1].uid)
            throw Error('Expected one fixture and one trusted press from the equipped tank');
        return { weapon: name, pickupId: trace.pickup.uid, equipped: true, key,
            projectileUid: trace.shot.uid, projectile: trace.shot.uid, trace };
    } finally {
        const trace = await page.evaluate(() => { window.stopWeapon(); return window.weaponTrace; });
        onTrace(trace);
    }
}

module.exports = { exerciseWeapon };
