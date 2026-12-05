import { meetingFor } from './game';
import { canInspect, distance, errandDestination, knows, story } from './story';
import { sprinklerNames, type Actor, type Job, type Point, type SprinklerKind, type State, type Zone } from './state';

export const zoneNames = { farm: '祖宅小院', market: '柳汊镇街', marsh: '芦湾浅滩', house: '祖宅正屋', storage: '祖宅杂物间' };
export const zoneAssets = { farm: 'homestead', market: 'village', marsh: 'reedbank', house: 'farmhouse_room', storage: 'storage' };

// Stardew-style crisp 42x42 square pixel grid (13 cols x 4 rows = 52 tiles)
export const FARM_COLS = 13;
export const FARM_ROWS = 4;
export const FARM_TILE = 42;
export const FARM_ORIGIN_X = 207;
export const FARM_ORIGIN_Y = 262;

type Rect = [number, number, number, number];
export type Spot = { id: string; point: Point; label: string; rect?: Rect };
const spot = (id: string, label: string, x: number, y: number, rect?: Rect): Spot => ({ id, label, point: [x, y], rect });

const spots: Record<Zone, Spot[]> = {
  farm: [
    spot('home', '进祖宅', 235, 210, [142, 106, 126, 94]),
    spot('well', '井边汲水', 515, 224, [483, 168, 62, 58]),
    spot('wood', '拾木料', 826, 222, [772, 102, 118, 98]),
    spot('east', '去镇街', 911, 265),
  ],
  market: [
    spot('west', '回小院', 50, 270),
    spot('east', '去芦湾', 911, 274),
    spot('dock', '旧渡口', 778, 379, [725, 382, 116, 66]),
    spot('board', '街坊托单', 325, 282, [206, 232, 138, 54]),
  ],
  marsh: [
    spot('west', '回镇街', 50, 270),
    spot('greens_a', '采马兰头', 282, 262),
    spot('greens_b', '采马兰头', 542, 305),
    spot('angler', '钓台', 696, 347, [655, 307, 93, 101]),
  ],
  house: [
    spot('outside', '出门', 478, 428),
    spot('storage_door', '进杂物间', 484, 222),
    spot('mother_phone', '给妈妈打电话', 550, 271),
    spot('bed', '歇息', 287, 244, [246, 185, 82, 80]),
    spot('stove', '起灶煮汤', 665, 229, [613, 174, 104, 76]),
    spot('pantry', '灶边竹篮', 736, 321, [716, 228, 44, 130]),
  ],
  storage: [spot('storage_exit', '回正屋', 476, 442)],
};

const walkways: Record<Zone, Rect[]> = {
  farm: [[29, 219, 901, 214], [190, 194, 128, 58], [475, 199, 87, 53]],
  market: [[40, 242, 884, 139], [155, 199, 115, 60], [473, 183, 138, 81], [752, 201, 147, 64]],
  marsh: [[38, 232, 595, 94], [214, 202, 316, 70], [510, 262, 218, 74], [651, 288, 85, 72], [85, 308, 533, 41]],
  house: [[219, 218, 528, 189], [447, 392, 63, 53]],
  storage: [[195, 211, 565, 216], [445, 417, 62, 37]],
};

const fixtures: Record<Zone, Rect[]> = {
  farm: [[493, 186, 40, 28]],
  market: [[211, 265, 79, 19], [311, 271, 29, 12], [831, 255, 47, 14], [586, 235, 28, 12]],
  marsh: [[322, 205, 28, 16]],
  house: [[349, 215, 58, 28], [216, 337, 68, 49], [284, 353, 31, 26], [246, 222, 82, 43], [613, 211, 104, 39], [716, 285, 44, 73]],
  storage: [[191, 200, 84, 28]],
};

export const contains = ([x, y, w, h]: Rect, p: Point) => p[0] >= x && p[0] < x + w && p[1] >= y && p[1] < y + h;

export const tileCenter = (site: number): Point => [
  FARM_ORIGIN_X + (site % FARM_COLS) * FARM_TILE + FARM_TILE / 2,
  FARM_ORIGIN_Y + Math.floor(site / FARM_COLS) * FARM_TILE + FARM_TILE / 2,
];

export const tileCoords = (site: number): [number, number] => [site % FARM_COLS, Math.floor(site / FARM_COLS)];

export function siteAtCoords(col: number, row: number): number {
  return col >= 0 && col < FARM_COLS && row >= 0 && row < FARM_ROWS ? row * FARM_COLS + col : -1;
}

export function tileAt(p: Point): number {
  const x = Math.floor((p[0] - FARM_ORIGIN_X) / FARM_TILE);
  const y = Math.floor((p[1] - FARM_ORIGIN_Y) / FARM_TILE);
  return siteAtCoords(x, y);
}

export function neighborSites(site: number, kind: SprinklerKind): number[] {
  const [col, row] = tileCoords(site);
  const offsets = kind === 'basic'
    ? [[0, -1], [0, 1], [-1, 0], [1, 0]]
    : [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  const list: number[] = [];
  for (const [dx, dy] of offsets) {
    const id = siteAtCoords(col + dx, row + dy);
    if (id >= 0) list.push(id);
  }
  return list;
}

/**
 * Compute Stardew-style target tile list for a tool charge tier:
 * tier 0 -> 1x1 single square
 * tier 1 -> 1x3 line stretching along the player's facing/aim direction
 * tier 2 -> 3x3 square centered on the tile (or 1 tile forward along direction)
 */
export function chargeSites(anchorSite: number, dir: Point, tier: number): number[] {
  if (anchorSite < 0 || anchorSite >= FARM_COLS * FARM_ROWS) return [];
  if (tier <= 0) return [anchorSite];
  const [col, row] = tileCoords(anchorSite);
  const [dx, dy] = Math.abs(dir[0]) >= Math.abs(dir[1])
    ? [dir[0] < 0 ? -1 : 1, 0]
    : [0, dir[1] < 0 ? -1 : 1];

  const list: number[] = [];
  if (tier === 1) {
    for (let step = 0; step < 3; step++) {
      const id = siteAtCoords(col + dx * step, row + dy * step);
      if (id >= 0) list.push(id);
    }
    return list;
  }
  // tier >= 2 -> 3x3 square centered smoothly at anchor + 1 step forward (clamped to grid)
  const centerCol = Math.max(1, Math.min(FARM_COLS - 2, col + dx));
  const centerRow = Math.max(1, Math.min(FARM_ROWS - 2, row + dy));
  for (let ry = -1; ry <= 1; ry++) {
    for (let rx = -1; rx <= 1; rx++) {
      const id = siteAtCoords(centerCol + rx, centerRow + ry);
      if (id >= 0) list.push(id);
    }
  }
  return list;
}

export function mapSpots(s: State): Spot[] {
  const result = spots[s.zone].filter((x) => x.id !== 'mother_phone' || knows(s, 'player', 'note'));
  for (const [id, source] of Object.entries(story.sources)) {
    if (source.zone === s.zone && canInspect(s, 'player', source) && !(source.kind === 'clear' && s.chapter.cleared.includes(id))) {
      result.push({ id: 'story_' + id, point: source.point, label: source.name });
    }
  }
  if (s.zone === 'farm') {
    if (s.legacy_box) result.push(spot('chest:-1', '出货箱', 325, 220));
    for (const id of s.chests) result.push(spot('chest:' + id, '田头出货箱', ...tileCenter(id)));
    for (const sp of s.sprinklers) result.push(spot('sprinkler:' + sp.site, sprinklerNames[sp.kind], ...tileCenter(sp.site)));
  }
  if (s.zone === 'marsh' && s.tool === 'rod') result.push(spot('bank', '岸边钓鱼', 351, 347, [85, 336, 533, 125]));
  return result;
}

export function mapWalkable(s: State) {
  const obstacles = [...fixtures[s.zone]];
  if (s.zone === 'farm') {
    for (const site of s.chests) {
      const [x, y] = tileCenter(site);
      obstacles.push([x - 14, y - 7, 28, 12]);
    }
    for (const sp of s.sprinklers) {
      const [x, y] = tileCenter(sp.site);
      obstacles.push([x - 9, y - 6, 18, 10]);
    }
    if (s.legacy_box) obstacles.push([311, 213, 28, 10]);
  }
  return (p: Point) => walkways[s.zone].some((r) => contains(r, p)) && !obstacles.some((r) => contains(r, p));
}

export function clearLine(a: Point, b: Point, walkable: (p: Point) => boolean) {
  const steps = Math.max(1, Math.ceil(distance(a, b) / 3));
  for (let i = 0; i <= steps; i++) {
    if (!walkable([a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps])) return false;
  }
  return true;
}

export function route(from: Point, target: Point, walkable: (p: Point) => boolean): Point[] {
  if (clearLine(from, target, walkable)) return [target];
  const cols = 96, rows = 54, count = cols * rows;
  const point = (id: number): Point => [(id % cols) * 10 + 5, Math.floor(id / cols) * 10 + 5];
  const nearest = (p: Point, visible = false) => {
    let best = -1, bestDistance = Infinity;
    for (let i = 0; i < count; i++) {
      const q = point(i), d = distance(p, q);
      if (d < bestDistance && walkable(q) && (!visible || clearLine(p, q, walkable))) { best = i; bestDistance = d; }
    }
    return best;
  };
  const first = nearest(from, true), last = nearest(target);
  if (first < 0 || last < 0) return [];
  const via = new Int32Array(count).fill(-1), queue = [first];
  via[first] = first;
  for (let i = 0; i < queue.length && via[last] === -1; i++) {
    const id = queue[i], p = point(id), col = id % cols, row = Math.floor(id / cols);
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (col + x < 0 || col + x >= cols || row + y < 0 || row + y >= rows) continue;
      const next = id + y * cols + x;
      if (via[next] === -1 && clearLine(p, point(next), walkable)) { via[next] = id; queue.push(next); }
    }
  }
  if (via[last] === -1) return [];
  const path: Point[] = [];
  for (let id = last; id !== first; id = via[id]) path.push(point(id));
  path.push(point(first));
  path.reverse();
  if (clearLine(path.at(-1)!, target, walkable)) path.push(target);
  const result: Point[] = [];
  let current = from;
  while (path.length) {
    let index = path.length - 1;
    while (index >= 0 && !clearLine(current, path[index], walkable)) index--;
    if (index < 0) break;
    current = path[index];
    result.push(current);
    path.splice(0, index + 1);
  }
  return result;
}

export function approach(s: State, from: Point, to: Point) {
  const walkable = mapWalkable(s);
  if (walkable(to)) return to;
  const candidate: Point[] = [];
  for (const r of [12, 20, 30, 40, 48]) {
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8;
      const p: Point = [to[0] + r * Math.cos(angle), to[1] + r * Math.sin(angle)];
      if (walkable(p)) candidate.push(p);
    }
  }
  return candidate.sort((a, b) => distance(to, a) + distance(a, from) * 0.15 - distance(to, b) - distance(b, from) * 0.15)[0] ?? from;
}

export const transitions: Record<string, [Zone, Point]> = {
  'farm:home': ['house', [490, 378]],
  'house:outside': ['farm', [235, 224]],
  'house:storage_door': ['storage', [477, 389]],
  'storage:storage_exit': ['house', [484, 250]],
  'farm:east': ['market', [90, 274]],
  'market:west': ['farm', [871, 269]],
  'market:east': ['marsh', [90, 274]],
  'marsh:west': ['market', [871, 278]],
};

export const npcJobs = {
  carpenter: { plane: '在木工棚刨木料', inspect: '到渡口查看船板' },
  fisher: { rope: '在渡口整理缆绳', market: '到菜市附近歇脚' },
  daughter: { play: '沿河玩耍', visit_shop: '到菜铺附近看看' },
  shop: { stock: '在菜铺整理货篮', rest: '收摊后歇一会儿' },
};
export const defaultJobs: Record<Actor, Job[]> = {
  carpenter: [{ minute: 420, skill: 'plane' }, { minute: 720, skill: 'inspect' }, { minute: 960, skill: 'plane' }],
  fisher: [{ minute: 420, skill: 'rope' }, { minute: 720, skill: 'market' }, { minute: 960, skill: 'rope' }],
  daughter: [{ minute: 420, skill: 'play' }, { minute: 720, skill: 'visit_shop' }, { minute: 960, skill: 'play' }],
  shop: [{ minute: 420, skill: 'stock' }, { minute: 1080, skill: 'rest' }],
};
export const playerJobs = {
  fill: { label: '到院井给水壶加满水', zone: 'farm' },
  water: { label: '给一块未湿的在种菜畦浇水', zone: 'farm' },
  harvest: { label: '收获一块成熟菜畦', zone: 'farm' },
  wood: { label: '在木棚拾一趟木料', zone: 'farm' },
  forage: { label: '在芦湾采一丛马兰头', zone: 'marsh' },
  ship: { label: '把背篓全部货物装进出货箱', zone: 'farm' },
} as const;

export function todaysPlan(s: State) {
  if (!('day' in s.daily_plan) || s.daily_plan.day !== s.day) s.daily_plan = { day: s.day, residents: {}, player: [] };
  return s.daily_plan;
}
export function activeJob(s: State, id: Actor) {
  const plan = todaysPlan(s).residents[id] ?? defaultJobs[id];
  return plan.filter((job) => job.minute <= s.minutes).at(-1)?.skill ?? defaultJobs[id][0].skill;
}

const working: Record<string, Point> = {
  visit_shop: [526, 247],
  inspect: [811, 347],
  plane: [813, 251],
  rope: [753, 360],
  market: [638, 313],
  stock: [567, 232],
  rest: [562, 240],
};
export const meetingPoints: Record<string, Point> = { dock: [724, 353], square: [387, 306], shed: [841, 242] };
const playing: Point[] = [[789, 337], [729, 321], [696, 341], [706, 366]];

export function destination(s: State, id: Actor): Point {
  const visit = meetingFor(s, id);
  if (visit) {
    const p = meetingPoints[visit.venue];
    return visit.host === id ? p : [p[0] + 42, p[1] + 7];
  }
  const errand = errandDestination(s, id);
  if (errand) return errand;
  const skill = activeJob(s, id);
  return skill === 'play' ? playing[Math.floor(s.minutes / 10) % 4] : working[skill] ?? working.rest;
}
