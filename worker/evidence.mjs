// Original 1 Player Sheet. The two tanks spawn on the tilemap at x=197.5,
// y=31, with independently chosen cell indices 0..8 and a one-tile offset.
const tankTypes = [0, 9];
const shotTypes = new Set([49, 50, 54, 55, 56, 58, 202]);

function coordinate(value, first) {
  const cell = (value - first) / 57;
  return Number.isInteger(cell) && cell >= 0 && cell <= 8;
}

export function validSpawn(spawn) {
  return Array.isArray(spawn) && spawn.length === 2 && spawn[0]?.uid !== spawn[1]?.uid &&
    spawn.every((t, i) => t?.type === tankTypes[i] && Number.isSafeInteger(t.uid) && t.uid >= 0 &&
      coordinate(t.x, 254.5) && coordinate(t.y, 88));
}

export function validTiles(tiles) {
  return Array.isArray(tiles) && tiles.length === 100 && tiles.every(id =>
    Number.isInteger(id) && id >= -2147483648 && id <= 4294967295 && (id === -1 || (id & 0x1fffffff) < 15));
}
function initialTanks(round) {
  const stored = JSON.parse(round.spawn);
  return stored.tanks ?? stored;
}

let frames;
async function hitboxes(assets, origin) {
  if (frames) return frames;
  // Read the identical, versioned sprite geometry used by this release.
  const response = await assets.fetch(new URL('/data.js', origin));
  if (!response.ok) throw Error('Missing project');
  const { project } = await response.json();
  const data = new Map();
  data.set('tiles', project[3][44].at(-1));
  for (const type of [...tankTypes, 13, 14, 48, ...shotTypes]) {
    const prototype = project[5].flatMap(layout => layout[6]).flatMap(layer => layer[14])
      .find(instance => instance[1] === type)[0];
    const first = project[3][type][7][0][7][0];
    for (const animation of project[3][type][7]) {
      animation[7].forEach((frame, i) => {
        const [hx, hy] = frame.slice(7, 9);
        const quad = [-hx, -hy, 1-hx, -hy, 1-hx, 1-hy, -hx, 1-hy];
        const muzzle = frame[9][0];
        data.set([type, animation[0], i].join('/'), {
          points: frame[10].length ? frame[10] : quad,
          width: prototype[3] * frame[4] / first[4], height: prototype[4] * frame[5] / first[5],
          muzzle: muzzle ? [muzzle[1]-hx,muzzle[2]-hy] : [0,0]
        });
      });
    }
  }
  frames = data;
  return data;
}

function polygon(body, data) {
  if (!body || ![body.x, body.y, body.w, body.h, body.a].every(Number.isFinite) ||
      Math.abs(body.x) > 2500 || Math.abs(body.y) > 2500 || body.w <= 0 || body.h <= 0 ||
      body.w > (body.type === 202 ? 1600 : 64) || body.h > 64 ||
      typeof body.anim !== 'string' || !Number.isInteger(body.frame)) return null;
  const frame = data.get([body.type, body.anim, body.frame].join('/'));
  if (!frame || Math.abs(frame.height - body.h) > 0.05 ||
      (body.type === 202 ? body.w > frame.width + 0.05 : Math.abs(frame.width - body.w) > 0.05)) return null;
  const points = frame.points;
  const sin = Math.sin(body.a), cos = Math.cos(body.a);
  const vertices = [];
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i] * body.w, y = points[i + 1] * body.h;
    vertices.push([body.x + x*cos - y*sin, body.y + x*sin + y*cos]);
  }
  return vertices;
}

// The tank hulls and projectile collision masks in this release are convex.
function intersect(a, b) {
  for (const hull of [a, b]) {
    for (let i = 0; i < hull.length; i++) {
      const [x,y] = hull[i], [x2,y2] = hull[(i + 1) % hull.length];
      const project = ([px,py]) => (y2-y)*px - (x2-x)*py;
      const p = a.map(project), q = b.map(project);
      if (Math.max(...p) < Math.min(...q) || Math.max(...q) < Math.min(...p)) return false;
    }
  }
  return true;
}

const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);
const reachable = (from,to,started,now,speed) => distance(from,to) <= speed * ((now-started)/1000 + 1.5) + 12;

// Commit original CreateObject launches separately from collision observations.
// Primary projectiles must originate at a previously spawned tank's image point.
// Fragments come from a registered mine/bomb, reflected beams from the preceding segment.
export async function validLaunches(assets, origin, round, launches, known, now) {
  const data = await hitboxes(assets,origin);
  const spawns = initialTanks(round);
  for (const launch of launches) {
    const {uid,type,x,y,source} = launch || {};
    if (!Number.isSafeInteger(uid) || uid < 0 || spawns.some(t => t.uid === uid) ||
        (!shotTypes.has(type) && type !== 48) || !Number.isFinite(x) || !Number.isFinite(y) ||
        Math.abs(x) > 2500 || Math.abs(y) > 2500 || !source) return false;
    if (known.has(uid)) {
      const prior = known.get(uid);
      if (prior.type !== type || prior.x !== x || prior.y !== y) return false;
      continue;
    }
    if (tankTypes.includes(source.type)) {
      const tank = spawns.find(t => t.uid === source.uid && t.type === source.type);
      if (!tank || !polygon(source,data) || !reachable(tank,source,round.started,now,200) || type === 56) return false;
      const {muzzle} = data.get([source.type,source.anim,source.frame].join('/'));
      const dx = muzzle[0]*source.w, dy = muzzle[1]*source.h;
      const point = {x:source.x+dx*Math.cos(source.a)-dy*Math.sin(source.a),
        y:source.y+dx*Math.sin(source.a)+dy*Math.cos(source.a)};
      if (distance(launch,point) > (type === 202 ? 55 : 0.1)) return false;
    } else {
      const parent = known.get(source.uid);
      if (!parent || parent.type !== source.type || !polygon(source,data)) return false;
      if (type === 56 && (parent.type === 48 || parent.type === 55)) {
        if (distance(launch,source) > 7.2 || !reachable(parent,source,parent.seen,now,parent.type === 48 ? 0 : 700)) return false;
      } else if (type === 202 && parent.type === 202) {
        if (distance(parent,source) > 0.1 || distance(launch,source) > 55) return false;
      } else return false;
    }
    known.set(uid,{uid,type,x,y,seen:now});
  }
  return true;
}

export async function validImpact(assets, origin, round, target, shot, launch, now) {
  if (!target || !shot || !tankTypes.includes(target.type) || !shotTypes.has(shot.type) ||
      !launch || launch.uid !== shot.uid || launch.type !== shot.type ||
      !reachable(launch,shot,launch.seen,now,shot.type === 202 ? 0 : 700)) return false;
  const spawn = initialTanks(round);
  const start = spawn.find(t => t.type === target.type && t.uid === target.uid);
  if (!start || spawn.some(t => t.uid === shot.uid)) return false;
  // Bound displacement from the previously committed spawn by time available
  // to the original car/pathfinding behaviors, allowing for network jitter.
  if (Math.hypot(target.x - start.x, target.y - start.y) > 200 * ((now-round.started)/1000 + 2) + 60) return false;
  const data = await hitboxes(assets, origin);
  const hull = polygon(target, data), projectile = polygon(shot, data);
  return Boolean(hull && projectile && intersect(hull, projectile));
}

function inside(point, poly) {
  const [x,y] = point;
  let odd = false;
  for (let i = 0, j = poly.length-1; i < poly.length; j=i++) {
    const [ax,ay] = poly[i], [bx,by] = poly[j];
    const cross = (x-ax)*(by-ay) - (y-ay)*(bx-ax);
    if (Math.abs(cross) < 1e-8 && x >= Math.min(ax,bx)-1e-8 && x <= Math.max(ax,bx)+1e-8 &&
        y >= Math.min(ay,by)-1e-8 && y <= Math.max(ay,by)+1e-8) return true;
    if ((ay > y) !== (by > y) && x < ax + (y-ay)*(bx-ax)/(by-ay)) odd = !odd;
  }
  return odd;
}

// Tiles include concave L and T junctions. Check their actual polygon edges.
function touchesTile(probe, tile) {
  if (inside(probe[0],tile) || inside(tile[0],probe)) return true;
  const side = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  for (let i=0;i<probe.length;i++) {
    const a=probe[i], b=probe[(i+1)%probe.length];
    for (let j=0;j<tile.length;j++) {
      const c=tile[j], d=tile[(j+1)%tile.length];
      if ([0,1].every(k => Math.max(a[k],b[k]) >= Math.min(c[k],d[k]) &&
          Math.min(a[k],b[k]) <= Math.max(c[k],d[k])) &&
          side(a,b,c)*side(a,b,d) <= 0 && side(c,d,a)*side(c,d,b) <= 0) return true;
    }
  }
  return false;
}

// Common's Fire dispatcher destroys a tank when its pinned gun probe overlaps
// tilemap 44. Most weapons also require a registered shot at image point 1.
// The blocked Tribullet branch emits no projectile at all.
export async function validBlockedMuzzle(assets, origin, round, target, probe, shot, launch, now) {
  const {tiles} = JSON.parse(round.spawn);
  if (!tiles || !target || !probe || !tankTypes.includes(target.type) ||
      probe.type !== (target.type === 0 ? 13 : 14)) return false;
  const spawn = initialTanks(round).find(t => t.uid === target.uid && t.type === target.type);
  const data = await hitboxes(assets,origin), gun = polygon(probe,data);
  if (!spawn || !gun || !polygon(target,data) || !reachable(spawn,target,round.started,now,200)) return false;
  const {muzzle} = data.get([target.type,target.anim,target.frame].join('/'));
  const dx = muzzle[0]*target.w, dy = muzzle[1]*target.h;
  const point = {x:target.x+dx*Math.cos(target.a)-dy*Math.sin(target.a),
    y:target.y+dx*Math.sin(target.a)+dy*Math.cos(target.a)};
  if (distance(point,probe) > 15) return false;
  if (shot) {
    const projectile = polygon(shot,data);
    if (!launch || launch.uid !== shot.uid || launch.type !== shot.type ||
        ![49,50,54,55,58].includes(shot.type) || !projectile ||
        !reachable(launch,shot,launch.seen,now,700) || !inside([point.x,point.y],projectile)) return false;
  } else if (target.anim !== 'Tribullet') return false;
  return tiles.some((id, index) => {
    if (id === -1) return false;
    const left = 197.5 + 57*(index % 10), top = 31 + 57*Math.floor(index/10);
    if (probe.x < left-10 || probe.x > left+67 || probe.y < top-10 || probe.y > top+67) return false;
    const coords = data.get('tiles')[id & 0x1fffffff], tile = [];
    for (let i=0;i<coords.length;i+=2) {
      let x=coords[i], y=coords[i+1];
      if (id & 0x20000000) [x,y]=[y,x];
      if (id & 0x80000000) x=1-x;
      if (id & 0x40000000) y=1-y;
      tile.push([left+57*x, top+57*y]);
    }
    return touchesTile(gun,tile);
  });
}

export function survivingTanks(round, survivors) {
  const start = initialTanks(round);
  const alive = start.filter(t => (t.type === 0 ? round.green_hit : round.red_hit) == null);
  return Array.isArray(survivors) && survivors.length === alive.length &&
    alive.every(t => survivors.includes(t.uid));
}
