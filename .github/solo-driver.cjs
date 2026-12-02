// Shared by the hosted and Script Studio trials. This pilot reads the game's
// visible objects and maze. Only the cloud browser's normal keys affect play.
async function playForSoloPoint(page, bindings, press, credited) {
    function decide() {
        const runtime = window.cr_getC2Runtime();
        const types = runtime.types_by_index;
        const human = types[0].instances[0], computer = types[9].instances[0];
        const map = types[44].instances[0];
        if (!human || !map) return {wait:100};
        const wall = (a, b) => runtime.testSegmentOverlap(a.x,a.y,b.x,b.y,map);
        const distance = (a, b) => Math.hypot(a.x-b.x,a.y-b.y);
        const forward = (actor, length) => ({
            x: actor.x + length * Math.cos(actor.angle),
            y: actor.y + length * Math.sin(actor.angle)
        });
        const turn = point => {
            const delta = Math.atan2(point.y-human.y,point.x-human.x) - human.angle;
            return Math.atan2(Math.sin(delta),Math.cos(delta));
        };
        // Compare standing still, advancing and retreating under the currently
        // visible bullets. Stop forecasting a bullet when it reaches a wall.
        function clearance(direction) {
            let closest = 150;
            for (const bullet of types[49].instances) {
                const motion = bullet.behavior_insts?.find(b => Number.isFinite(b.dx) && Number.isFinite(b.dy));
                const vx = motion?.dx ?? Math.cos(bullet.angle)*230;
                const vy = motion?.dy ?? Math.sin(bullet.angle)*230;
                for (let step=1; step<=6; step++) {
                    const t = step/10, actor = forward(human, direction*115*t);
                    const point = {x:bullet.x+vx*t, y:bullet.y+vy*t};
                    if (wall(bullet, point)) break;
                    closest = Math.min(closest, distance(wall(human, actor) ? human : actor, point)+2*t);
                }
            }
            return closest;
        }
        const still = clearance(0), ahead = clearance(1), behind = clearance(-1);
        if (still < 28 && Math.max(ahead,behind) > still+2)
            return {keys:[ahead > behind ? 'up' : 'down'], ms:79};
        if (!computer) return {keys:['down','right'], ms:112};

        let target = null, cost = Infinity;
        if (!wall(human,computer)) {
            target = computer;
            cost = distance(human,computer);
        } else {
            // For a bank shot, aim at the opponent's reflection. Both actual
            // legs must clear other walls and meet away from segment corners.
            function tryBank(axis, line, lo, hi) {
                const other = axis === 'x' ? 'y' : 'x';
                const side = Math.sign(human[axis]-line);
                if (!side || Math.sign(computer[axis]-line) !== side) return;
                const face = line + side*3;
                const reflected = {x:computer.x, y:computer.y};
                reflected[axis] = 2*face-computer[axis];
                const fraction = (face-human[axis])/(reflected[axis]-human[axis]);
                if (!(fraction > 0 && fraction < 1)) return;
                const bounce = {
                    x:human.x + (reflected.x-human.x)*fraction,
                    y:human.y + (reflected.y-human.y)*fraction
                };
                if (bounce[other] < lo+5 || bounce[other] > hi-5 || distance(human,bounce)<30) return;
                const approach = end => {
                    const d = distance(bounce,end);
                    return {x:bounce.x+8*(end.x-bounce.x)/d, y:bounce.y+8*(end.y-bounce.y)/d};
                };
                const length = distance(human,reflected) + 20*Math.abs(turn(reflected));
                if (length >= cost || length > 600 || wall(human,approach(human)) || wall(computer,approach(computer))) return;
                target = reflected;
                cost = length;
            }
            const w = map.tilewidth, h = map.tileheight;
            const columns = Math.round(map.width/w)-1, rows = Math.round(map.height/h)-1;
            const center = (x,y) => ({x:map.x+(x+1)*w, y:map.y+(y+1)*h});
            for (let y=0; y<rows; y++) for (let x=0; x<columns; x++) {
                const p = center(x,y);
                if (x === columns-1 || wall(p,center(x+1,y))) tryBank('x',p.x+w/2,p.y-h/2,p.y+h/2);
                if (y === rows-1 || wall(p,center(x,y+1))) tryBank('y',p.y+h/2,p.x-w/2,p.x+w/2);
                if (!x) tryBank('x',p.x-w/2,p.y-h/2,p.y+h/2);
                if (!y) tryBank('y',p.y-h/2,p.x-w/2,p.x+w/2);
            }
        }
        if (target) {
            const angle = turn(target);
            const tolerance = Math.max(.085,Math.min(.28,13/Math.max(28,cost)));
            if (Math.abs(angle)<tolerance && !wall(human,forward(human,33)))
                return {keys:['fire',behind>28 ? 'down' : 'up'], ms:75};
            return {keys:[angle>0 ? 'right' : 'left'], ms:Math.max(16,Math.min(155,Math.abs(angle)*170))};
        }
        if (wall(human,forward(human,34))) {
            const clockwise = (Math.floor(performance.now()/800)%4)<2;
            return {keys:['down',clockwise ? 'right':'left'], ms:94};
        }
        const angle = turn(computer);
        return {keys:Math.abs(angle)>.25 ? ['up',angle>0 ? 'right':'left'] : ['up'], ms:94};
    }
    for (let step=0; step<650; step++) {
        if (await credited()) break;
        const command = await page.evaluate(decide);
        if (!command.keys) {
            await page.waitForTimeout(command.wait);
            continue;
        }
        await press(command.keys.map(action => bindings[action]),command.ms);
        await page.waitForTimeout(15);
    }
}
module.exports = { playForSoloPoint };
