import { z } from 'zod';
import content from '../content/family_chapter.json';

export const zones = ['farm', 'market', 'marsh', 'house', 'storage'] as const;
export type Zone = typeof zones[number];
export type Point = [number, number];

export const itemNames = {
  bean: '蚕豆',
  turnip: '萝卜',
  wood: '木料',
  lotus: '菱角',
  taro: '芋头',
  fish: '河鲫',
  herb: '马兰头',
};
export const items = Object.keys(itemNames) as Item[];
export type Item = keyof typeof itemNames;

export const crops = {
  bean: { seasons: [0, 2], growth: 2, regrow: 2, yield: 3 },
  turnip: { seasons: [0, 1, 2, 3], growth: 2, regrow: 0, yield: 3 },
  lotus: { seasons: [1], growth: 3, regrow: 2, yield: 3 },
  taro: { seasons: [2], growth: 4, regrow: 0, yield: 3 },
};
export const cropList = Object.keys(crops) as Crop[];
export type Crop = keyof typeof crops;

export const fertilizers = ['ash', 'silt'] as const;
export type Fertilizer = typeof fertilizers[number];
export type PlotFertilizer = 'none' | Fertilizer;
export const fertilizerNames: Record<Fertilizer, string> = {
  ash: '草木灰肥',
  silt: '保水塘泥',
};

export const sprinklerKinds = ['basic', 'wide'] as const;
export type SprinklerKind = typeof sprinklerKinds[number];
export const sprinklerNames: Record<SprinklerKind, string> = {
  basic: '竹筒洒水器',
  wide: '木轮洒水器',
};

export type Quality = 'normal' | 'silver' | 'gold';
export const qualityNames: Record<Quality, string> = {
  normal: '普通',
  silver: '银星',
  gold: '金星',
};

export const actors = ['carpenter', 'shop', 'fisher', 'daughter'] as const;
export type Actor = typeof actors[number];
export const people = { carpenter: '陆木匠', shop: '阿禾', fisher: '周叔', daughter: '阿菱', mother: '妈妈', player: '你' };
export const venues = { dock: '柳下渡口', square: '街口菜市', shed: '木工棚' };

const n = z.number().int().nonnegative();
const day = n.min(1);
const clock = n.max(1320);
const tile = n.max(51);
const actor = z.enum(actors);
const item = z.enum(['bean', 'turnip', 'wood', 'lotus', 'taro', 'fish', 'herb']);
const crop = z.enum(['bean', 'turnip', 'lotus', 'taro']);
const tools = z.enum(['hand', 'hoe', 'seed', 'can', 'rod']);
const point = z.tuple([z.number(), z.number()]);

const bag = z.object({
  bean: n.default(0),
  turnip: n.default(0),
  wood: n.default(0),
  lotus: n.default(0),
  taro: n.default(0),
  fish: n.default(0),
  herb: n.default(0),
});
const starBag = z.object({
  silver: bag.default({ bean: 0, turnip: 0, wood: 0, lotus: 0, taro: 0, fish: 0, herb: 0 }),
  gold: bag.default({ bean: 0, turnip: 0, wood: 0, lotus: 0, taro: 0, fish: 0, herb: 0 }),
});
const fertilizerBag = z.object({ ash: n.default(0), silt: n.default(0) });

export const shippingRule = z.object({
  selector: z.union([item, z.literal('vegetable')]),
  action: z.enum(['keep', 'sell', 'workshop', 'remove']),
  count: n.max(999).default(0),
});
const bill = z.object({
  day: day.optional(),
  coins: n,
  star_bonus: n.default(0),
  plugin_bonus: n.default(0),
  kept: bag,
  sent: bag,
  sold: bag,
});

export const playerSkills = ['fill', 'water', 'harvest', 'wood', 'forage', 'ship'] as const;
export const jobsSchema = z.array(z.object({ minute: n.min(420).max(1199), skill: z.string(), state: z.literal('完成').optional() })).max(6);
const visit = z.object({
  host: actor,
  title: z.string(),
  kind: z.enum(['meal', 'visit']),
  venue: z.enum(['dock', 'square', 'shed']),
  day,
  minute: clock,
  companions: z.array(actor).optional(),
  family: z.boolean().optional(),
  state: z.enum(['待答', '已约', '候你', '过期', '错过', '婉拒', '赴约']),
  reminded: z.boolean().optional(),
});
export const errandPlan = z.object({
  steps: z.array(z.object({ skill: z.enum(['go_to', 'inspect', 'report']), target: z.string() })).length(3),
  on_unavailable: z.enum(['wait', 'stop']),
  start_minute: clock.optional(),
});
const errand = z.object({
  host: actor,
  target: z.string(),
  plan: errandPlan,
  step: n.max(3),
  status: z.enum(['scheduled', 'working', 'waiting', 'done', 'covered', 'blocked']),
  day,
  minute: clock,
  arrival: n.optional(),
  agreement_quote: z.string().optional(),
  agreed_day: day.optional(),
});
const turn = z.object({
  player: z.string(),
  reply: z.string(),
  day: day.optional(),
  minute: clock.optional(),
  registered_visit: z.boolean().optional(),
  registered_errand: z.boolean().optional(),
  registered_plugin: z.boolean().optional(),
  errand_plan: errandPlan.optional(),
  errand_target: z.string().optional(),
  agreement_quote: z.string().optional(),
  draft_day: day.optional(),
  accept_wood: z.boolean().optional(),
});

const safeKeyPattern = /^[a-z][a-z0-9_]{0,23}$/;
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
const safeVarKey = z.string().regex(safeKeyPattern).refine((k) => !forbiddenKeys.has(k), '非法变量名');
const safePluginId = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/).refine((k) => !forbiddenKeys.has(k), '非法插件标识');

export const pluginEvents = [
  'on_dawn',
  'on_night',
  'on_harvest',
  'on_plant',
  'on_water',
  'on_gift',
  'on_buy_seed',
  'on_buy_fertilizer',
  'on_fish',
  'on_forage',
  'on_cook',
] as const;
export type PluginEvent = typeof pluginEvents[number];

export const pluginModifierKinds = [
  'seed_price_delta',
  'fertilizer_price_delta',
  'sell_price_multiplier',
  'sell_price_bonus',
  'harvest_yield_bonus',
  'quality_chance_bonus',
  'energy_cost_delta',
  'tool_upgrade_discount',
] as const;
export type PluginModifierKind = typeof pluginModifierKinds[number];

export const pluginConditionSchema = z.object({
  raining: z.boolean().optional(),
  season: z.number().int().min(0).max(3).optional(),
  every_n_days: z.number().int().min(1).max(14).optional(),
  min_day: day.optional(),
  actor: actor.optional(),
  item: item.optional(),
  quality: z.enum(['normal', 'silver', 'gold']).optional(),
  has_item: z.object({ item, count: z.number().int().min(1).max(20) }).optional(),
  min_coins: z.number().int().min(1).max(999).optional(),
  min_friendship: z.object({ actor, level: z.number().int().min(0).max(20) }).optional(),
  has_mature_crops: z.boolean().optional(),
  has_dry_plots: z.boolean().optional(),
  var_eq: z.object({ key: safeVarKey, value: z.union([z.number().int(), z.boolean()]) }).optional(),
  var_gte: z.object({ key: safeVarKey, value: z.number().int() }).optional(),
  var_lt: z.object({ key: safeVarKey, value: z.number().int() }).optional(),
}).strict();

export const pluginModifierSchema = z.object({
  kind: z.enum(pluginModifierKinds),
  target: z.union([item, z.enum(fertilizers), z.enum(['hoe', 'can']), z.literal('all')]).default('all'),
  value: z.number().finite().min(-15).max(15),
  when: pluginConditionSchema.optional(),
  note: z.string().trim().max(80).default(''),
}).strict();

export const pluginEffectSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('grant_item'), item, count: z.number().int().min(1).max(10), quality: z.enum(['normal', 'silver', 'gold']).optional() }).strict(),
  z.object({ type: z.literal('consume_item'), item, count: z.number().int().min(1).max(10) }).strict(),
  z.object({ type: z.literal('grant_seed'), crop, count: z.number().int().min(1).max(10) }).strict(),
  z.object({ type: z.literal('grant_fertilizer'), fertilizer: z.enum(fertilizers), count: z.number().int().min(1).max(6) }).strict(),
  z.object({ type: z.literal('grant_coins'), amount: z.number().int().min(1).max(30) }).strict(),
  z.object({ type: z.literal('spend_coins'), amount: z.number().int().min(1).max(30) }).strict(),
  z.object({ type: z.literal('adjust_energy'), delta: z.number().int().min(-10).max(20) }).strict(),
  z.object({ type: z.literal('adjust_friendship'), actor, delta: z.number().int().min(1).max(3) }).strict(),
  z.object({ type: z.literal('auto_water_plots'), limit: z.number().int().min(1).max(52).default(52) }).strict(),
  z.object({ type: z.literal('auto_harvest_to_box'), crop: z.union([crop, z.literal('all')]).default('all'), limit: z.number().int().min(1).max(52).default(52) }).strict(),
  z.object({ type: z.literal('set_var'), key: safeVarKey, value: z.union([z.number().int().min(-9999).max(9999), z.boolean()]) }).strict(),
  z.object({ type: z.literal('inc_var'), key: safeVarKey, by: z.number().int().min(-10).max(10).default(1) }).strict(),
  z.object({ type: z.literal('complete_plugin') }).strict(),
  z.object({ type: z.literal('log_note'), text: z.string().trim().min(1).max(120) }).strict(),
]);

export const pluginHookSchema = z.object({
  id: safePluginId,
  on: z.enum(pluginEvents),
  once_per_day: z.boolean().default(true),
  last_day: n.default(0),
  when: pluginConditionSchema.optional(),
  do: z.array(pluginEffectSchema).min(1).max(6),
}).strict();

export const pluginActionSchema = z.object({
  id: safePluginId,
  label: z.string().trim().min(1).max(28),
  description: z.string().trim().max(120).default(''),
  where: z.enum(['npc_menu', 'ledger']).default('npc_menu'),
  cooldown_days: z.number().int().min(0).max(14).default(1),
  last_day: n.default(0),
  when: pluginConditionSchema.optional(),
  do: z.array(pluginEffectSchema).min(1).max(6),
}).strict();

export const pluginSchema = z.object({
  spec_version: z.literal(1),
  id: safePluginId,
  title: z.string().trim().min(1).max(32),
  summary: z.string().trim().min(1).max(160),
  author_npc: z.union([actor, z.literal('custom')]),
  agreement_quote: z.string().trim().max(240).default(''),
  created_day: day.default(1),
  expires_day: day.optional(),
  max_triggers: z.number().int().min(1).max(99).optional(),
  enabled: z.boolean().default(true),
  status: z.enum(['active', 'paused', 'completed', 'expired']).default('active'),
  trigger_count: n.default(0),
  last_triggered_day: n.default(0),
  vars: z.record(safeVarKey, z.union([z.number().int().min(-9999).max(9999), z.boolean()])).default({})
    .refine((v) => Object.keys(v).length <= 8, '插件变量最多 8 个'),
  modifiers: z.array(pluginModifierSchema).max(4).default([]),
  hooks: z.array(pluginHookSchema).max(4).default([]),
  actions: z.array(pluginActionSchema).max(3).default([]),
}).strict();
const chapter = z.object({
  cleared: z.array(z.string()).default([]),
  knowledge: z.record(z.string(), z.record(z.string(), z.object({ day, minute: clock, from: z.string() }))).default({}),
  testimonies: z.record(z.string(), z.record(z.string(), z.object({ day, minute: clock }))).default({}),
  errand: z.union([errand, z.strictObject({})]).default({}),
});

const plotSchema = z.object({
  site: tile,
  item: z.union([crop, z.literal('')]),
  age: n,
  wet: z.boolean(),
  fertilizer: z.enum(['none', 'ash', 'silt']).default('none'),
  regrowing: z.boolean().default(false),
  tended: n.default(0),
});

const sprinklerSchema = z.object({
  site: tile,
  kind: z.enum(sprinklerKinds),
});

export const stateSchema = z.object({
  version: z.literal(3),
  legacy_box: z.boolean().default(false),
  day,
  minutes: clock,
  coins: n,
  bag,
  box: bag,
  pantry: bag,
  star_bag: starBag.default({
    silver: { bean: 0, turnip: 0, wood: 0, lotus: 0, taro: 0, fish: 0, herb: 0 },
    gold: { bean: 0, turnip: 0, wood: 0, lotus: 0, taro: 0, fish: 0, herb: 0 },
  }),
  star_box: starBag.default({
    silver: { bean: 0, turnip: 0, wood: 0, lotus: 0, taro: 0, fish: 0, herb: 0 },
    gold: { bean: 0, turnip: 0, wood: 0, lotus: 0, taro: 0, fish: 0, herb: 0 },
  }),
  seeds: z.object({ bean: n, turnip: n, lotus: n.default(0), taro: n.default(0) }),
  crop,
  fertilizers: fertilizerBag.default({ ash: 0, silt: 0 }),
  fertilizer_selected: z.enum(fertilizers).default('ash'),
  seed_mode: z.enum(['seed', 'fertilizer']).default('seed'),
  plots: z.array(plotSchema).max(52),
  chests: z.array(tile).max(52),
  sprinklers: z.array(sprinklerSchema).max(52).default([]),
  rules: z.record(z.string(), shippingRule),
  wood_day: n,
  boat: n.max(8),
  boat_agreed: z.boolean(),
  sold_veg: n,
  ferry: z.boolean(),
  log: z.array(z.string()),
  talk: z.record(z.string(), z.array(turn)),
  energy: n.max(40).default(40),
  water: n.max(18).default(6),
  hoe_level: n.max(2).default(0),
  can_level: n.max(2).default(0),
  farming_xp: n.default(0),
  foraged: z.array(z.string()).default([]),
  gifts: z.record(z.string(), n).default({}),
  friendship: z.record(z.string(), n).default({}),
  zone: z.enum(zones).default('farm'),
  location: z.union([point, z.tuple([])]).default([]),
  tool: tools.default('hand'),
  cleared: z.array(tile).default([]),
  delivery_day: n.default(0),
  calendar_offset: n.default(0),
  last_shipment: z.union([bill, z.strictObject({})]).default({}),
  visits: z.array(visit).default([]),
  daily_plan: z.union([
    z.object({ day, residents: z.record(z.string(), jobsSchema), player: jobsSchema, residents_requested: z.boolean().optional() }),
    z.strictObject({}),
  ]).default({}),
  chapter: chapter.default({ cleared: [], knowledge: {}, testimonies: {}, errand: {} }),
  plugins: z.array(pluginSchema).max(16).default([]),
}).refine(
  (s) => new Set([...s.plots.map((p) => p.site), ...s.chests, ...s.sprinklers.map((sp) => sp.site)]).size
    === s.plots.length + s.chests.length + s.sprinklers.length,
  '地块重复',
);

export type State = z.infer<typeof stateSchema>;
export type Plot = z.infer<typeof plotSchema>;
export type Sprinkler = z.infer<typeof sprinklerSchema>;
export type Tool = z.infer<typeof tools>;
export type Bag = z.infer<typeof bag>;
export type StarBag = z.infer<typeof starBag>;
export type Visit = z.infer<typeof visit>;
export type Rule = z.infer<typeof shippingRule>;
export type Errand = z.infer<typeof errand>;
export type Turn = z.infer<typeof turn>;
export type Job = z.infer<typeof jobsSchema>[number];
export type PluginCondition = z.infer<typeof pluginConditionSchema>;
export type PluginModifier = z.infer<typeof pluginModifierSchema>;
export type PluginEffect = z.infer<typeof pluginEffectSchema>;
export type PluginHook = z.infer<typeof pluginHookSchema>;
export type PluginAction = z.infer<typeof pluginActionSchema>;
export type GamePlugin = z.infer<typeof pluginSchema>;

export const emptyBag = (): Bag => bag.parse({});
export const emptyStarBag = (): StarBag => starBag.parse({});

export function newGame(): State {
  return stateSchema.parse({
    version: 3,
    day: 1,
    minutes: 420,
    coins: 6,
    bag: { wood: 2 },
    box: {},
    pantry: {},
    seeds: { bean: 3, turnip: 2 },
    crop: 'turnip',
    fertilizers: { ash: 2, silt: 1 },
    plots: [],
    chests: [],
    sprinklers: [],
    rules: {},
    wood_day: 0,
    boat: 0,
    boat_agreed: false,
    sold_veg: 0,
    ferry: false,
    log: [],
    talk: {},
    calendar_offset: content.calendar_offset,
    zone: 'house',
    location: [478, 369],
    plugins: [],
  });
}

const idMap = (id: number) => id >= 18 ? 7 + (id - 18) % 5 + Math.floor((id - 18) / 5) * 13 : 1 + id % 6 + Math.floor(id / 6) * 13;
const legacySites = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]);

export function readSave(text: string): State {
  const raw = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('存档格式无法读取。');
  if (raw.version === 1) {
    if (!Array.isArray(raw.plots) || raw.plots.length !== 6) throw new Error('旧存档的田块不完整。');
    raw.plots = raw.plots.map((p: object, i: number) => ({ ...p, site: [1, 2, 3, 7, 8, 9][i] }));
    raw.chests = [];
    raw.version = 2;
  }
  if (raw.version === 2) {
    const migrate = (id: number) => {
      if (!legacySites.has(id)) throw new Error('旧存档含有未知地块。');
      return idMap(id);
    };
    raw.plots = raw.plots.map((p: { site: number }) => ({ ...p, site: migrate(p.site) }));
    raw.chests = raw.chests.map(migrate);
    raw.cleared = (raw.cleared ?? []).map(migrate);
    raw.legacy_box = true;
    raw.version = 3;
  }
  return stateSchema.parse(raw);
}

const slot = 'whisperbrook.farm.v3';
type SaveStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function restore(storage: SaveStorage): { state: State; notice: string } {
  for (const key of [slot, slot + '.backup']) {
    try {
      const raw = storage.getItem(key);
      if (raw) return { state: readSave(raw), notice: key === slot ? '' : '已从备份恢复进度。' };
    } catch {
      /* Older or damaged data can still have a good backup. */
    }
  }
  return { state: newGame(), notice: '' };
}

export function save(storage: SaveStorage, s: State) {
  const previous = storage.getItem(slot);
  if (previous) {
    let valid = false;
    try { readSave(previous); valid = true; } catch { /* Preserve the known-good backup. */ }
    if (valid) storage.setItem(slot + '.backup', previous);
  }
  storage.setItem(slot, JSON.stringify(s));
}
