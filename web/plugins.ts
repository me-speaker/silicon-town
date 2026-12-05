import {
  crops,
  fertilizerNames,
  itemNames,
  people,
  pluginSchema,
  qualityNames,
  stateSchema,
  type Actor,
  type Crop,
  type Fertilizer,
  type GamePlugin,
  type Item,
  type Plot,
  type PluginAction,
  type PluginCondition,
  type PluginEffect,
  type PluginEvent,
  type PluginModifier,
  type PluginModifierKind,
  type Quality,
  type State,
} from './state';

export interface PluginEventContext {
  actor?: Actor;
  item?: Item;
  quality?: Quality;
  count?: number;
}

export interface PluginVerifyResult {
  ok: boolean;
  plugin?: GamePlugin;
  diagnostics: string[];
  simulatedEvents: string[];
  summaryLines: string[];
}

export const PLUGIN_LIMIT = 16;

const MODIFIER_BOUNDS: Record<PluginModifierKind, [number, number]> = {
  seed_price_delta: [-2, 2],
  fertilizer_price_delta: [-2, 2],
  sell_price_multiplier: [-0.3, 0.5],
  sell_price_bonus: [-2, 4],
  harvest_yield_bonus: [0, 3],
  quality_chance_bonus: [0, 0.35],
  energy_cost_delta: [-2, 1],
  tool_upgrade_discount: [0, 12],
};

const SEASON_NAMES = ['春', '夏', '秋', '冬'] as const;

const EVENT_LABELS: Record<PluginEvent, string> = {
  on_dawn: '每日清晨',
  on_night: '每晚结算前',
  on_harvest: '收获作物时',
  on_plant: '播下种子时',
  on_water: '浇水润土时',
  on_gift: '赠送礼物时',
  on_buy_seed: '购买种子时',
  on_buy_fertilizer: '购买肥料时',
  on_fish: '河边垂钓时',
  on_forage: '外出采集时',
  on_cook: '灶台煮汤时',
};

const seasonOf = (s: State) => Math.floor((s.day + s.calendar_offset - 1) / 14) % 4;
const rainingOn = (day: number) => day % 4 === 3;

function growthTarget(p: Plot): number {
  if (!p.item) return 0;
  const spec = crops[p.item];
  const base = p.regrowing && spec.regrow > 0 ? spec.regrow : spec.growth;
  return p.fertilizer === 'silt' && base >= 3 ? base - 1 : base;
}

const plotMature = (p: Plot) => Boolean(p.item) && p.age >= growthTarget(p);

function appendLog(s: State, line: string) {
  s.log.push(`第${s.day}日　${line}`);
  s.log = s.log.slice(-60);
}

function hasUnsafeKey(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasUnsafeKey);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    if (hasUnsafeKey((value as Record<string, unknown>)[key])) return true;
  }
  return false;
}

function clampStarBag(s: State, item: Item) {
  const rem = s.bag[item];
  if (s.star_bag.gold[item] > rem) s.star_bag.gold[item] = rem;
  const maxSilver = Math.max(0, rem - s.star_bag.gold[item]);
  if (s.star_bag.silver[item] > maxSilver) s.star_bag.silver[item] = maxSilver;
}

export function activePlugins(s: State): GamePlugin[] {
  return s.plugins.filter(
    (p) => p.enabled && p.status === 'active' && (!p.expires_day || s.day <= p.expires_day),
  );
}

export function evaluateCondition(
  s: State,
  plugin: GamePlugin,
  cond?: PluginCondition,
  ctx: PluginEventContext = {},
): boolean {
  if (!cond) return true;
  if (cond.raining !== undefined && rainingOn(s.day) !== cond.raining) return false;
  if (cond.season !== undefined && seasonOf(s) !== cond.season) return false;
  if (cond.min_day !== undefined && s.day < cond.min_day) return false;
  if (cond.every_n_days !== undefined) {
    const elapsed = Math.max(0, s.day - plugin.created_day);
    if (elapsed % cond.every_n_days !== 0) return false;
  }
  if (cond.actor !== undefined && ctx.actor !== cond.actor) return false;
  if (cond.item !== undefined && ctx.item !== cond.item) return false;
  if (cond.quality !== undefined && ctx.quality !== cond.quality) return false;
  if (cond.has_item && s.bag[cond.has_item.item] < cond.has_item.count) return false;
  if (cond.min_coins !== undefined && s.coins < cond.min_coins) return false;
  if (cond.min_friendship && (s.friendship[cond.min_friendship.actor] ?? 0) < cond.min_friendship.level) {
    return false;
  }
  if (cond.has_mature_crops !== undefined) {
    const anyMature = s.plots.some(plotMature);
    if (anyMature !== cond.has_mature_crops) return false;
  }
  if (cond.has_dry_plots !== undefined) {
    const anyDry = s.plots.some((p) => !p.wet && !rainingOn(s.day));
    if (anyDry !== cond.has_dry_plots) return false;
  }
  if (cond.var_eq && plugin.vars[cond.var_eq.key] !== cond.var_eq.value) return false;
  if (cond.var_gte) {
    const v = plugin.vars[cond.var_gte.key];
    if (typeof v !== 'number' || v < cond.var_gte.value) return false;
  }
  if (cond.var_lt) {
    const v = plugin.vars[cond.var_lt.key];
    const num = typeof v === 'number' ? v : 0;
    if (num >= cond.var_lt.value) return false;
  }
  return true;
}

function checkEffectsAffordable(s: State, effects: PluginEffect[]): string | null {
  const neededItems: Partial<Record<Item, number>> = {};
  let neededCoins = 0;
  for (const eff of effects) {
    if (eff.type === 'consume_item') {
      neededItems[eff.item] = (neededItems[eff.item] ?? 0) + eff.count;
    } else if (eff.type === 'spend_coins') {
      neededCoins += eff.amount;
    }
  }
  for (const [k, cnt] of Object.entries(neededItems) as [Item, number][]) {
    if (s.bag[k] < cnt) return `背篓里需要至少 ${cnt} 份${itemNames[k]}。`;
  }
  if (neededCoins > 0 && s.coins < neededCoins) {
    return `身上铜钱不足（需要 ${neededCoins} 文）。`;
  }
  return null;
}

function applyEffects(s: State, plugin: GamePlugin, effects: PluginEffect[]): string[] {
  const notes: string[] = [];
  for (const eff of effects) {
    switch (eff.type) {
      case 'grant_item': {
        s.bag[eff.item] += eff.count;
        if (eff.quality === 'silver') s.star_bag.silver[eff.item] += eff.count;
        else if (eff.quality === 'gold') s.star_bag.gold[eff.item] += eff.count;
        const q = eff.quality && eff.quality !== 'normal' ? `${qualityNames[eff.quality]}★` : '';
        notes.push(`获得 ${eff.count} 份${q}${itemNames[eff.item]}`);
        break;
      }
      case 'consume_item': {
        s.bag[eff.item] = Math.max(0, s.bag[eff.item] - eff.count);
        clampStarBag(s, eff.item);
        notes.push(`交付 ${eff.count} 份${itemNames[eff.item]}`);
        break;
      }
      case 'grant_seed': {
        s.seeds[eff.crop] += eff.count;
        notes.push(`获赠 ${eff.count} 粒${itemNames[eff.crop]}种子`);
        break;
      }
      case 'grant_fertilizer': {
        s.fertilizers[eff.fertilizer] += eff.count;
        notes.push(`获赠 ${eff.count} 份${fertilizerNames[eff.fertilizer]}`);
        break;
      }
      case 'grant_coins': {
        s.coins += eff.amount;
        notes.push(`收入 ${eff.amount} 文`);
        break;
      }
      case 'spend_coins': {
        s.coins = Math.max(0, s.coins - eff.amount);
        notes.push(`支出 ${eff.amount} 文`);
        break;
      }
      case 'adjust_energy': {
        s.energy = Math.max(0, Math.min(40, s.energy + eff.delta));
        notes.push(eff.delta >= 0 ? `体力 +${eff.delta}` : `体力 ${eff.delta}`);
        break;
      }
      case 'adjust_friendship': {
        s.friendship[eff.actor] = (s.friendship[eff.actor] ?? 0) + eff.delta;
        notes.push(`与${people[eff.actor]}好感 +${eff.delta}`);
        break;
      }
      case 'auto_water_plots': {
        let count = 0;
        for (const p of s.plots) {
          if (count >= eff.limit) break;
          if (!p.wet) {
            p.wet = true;
            count++;
          }
        }
        if (count > 0) notes.push(`自动润透 ${count} 块菜畦`);
        break;
      }
      case 'auto_harvest_to_box': {
        let harvestedPlots = 0;
        let totalItems = 0;
        for (const p of s.plots) {
          if (harvestedPlots >= eff.limit) break;
          if (!plotMature(p)) continue;
          const cropId = p.item as Crop;
          if (eff.crop !== 'all' && cropId !== eff.crop) continue;
          const spec = crops[cropId];
          s.box[cropId] += spec.yield;
          s.farming_xp += 1;
          totalItems += spec.yield;
          harvestedPlots++;
          if (spec.regrow > 0) {
            p.regrowing = true;
            p.age = 0;
            p.wet = rainingOn(s.day);
          } else {
            p.item = '';
            p.age = 0;
            p.wet = false;
            p.fertilizer = 'none';
            p.regrowing = false;
            p.tended = 0;
          }
        }
        if (harvestedPlots > 0) notes.push(`代收 ${harvestedPlots} 畦共 ${totalItems} 份作物入出货箱`);
        break;
      }
      case 'set_var': {
        if (Object.keys(plugin.vars).length < 8 || Object.hasOwn(plugin.vars, eff.key)) {
          plugin.vars[eff.key] = eff.value;
        }
        break;
      }
      case 'inc_var': {
        const cur = typeof plugin.vars[eff.key] === 'number' ? (plugin.vars[eff.key] as number) : 0;
        if (Object.keys(plugin.vars).length < 8 || Object.hasOwn(plugin.vars, eff.key)) {
          plugin.vars[eff.key] = Math.max(-9999, Math.min(9999, cur + eff.by));
        }
        break;
      }
      case 'complete_plugin': {
        plugin.status = 'completed';
        notes.push('契约圆满履约');
        break;
      }
      case 'log_note': {
        notes.push(eff.text);
        break;
      }
    }
  }
  return notes;
}

export function sumModifier(
  s: State,
  kind: PluginModifierKind,
  target: PluginModifier['target'],
  ctx: PluginEventContext = {},
): number {
  let total = 0;
  for (const plugin of activePlugins(s)) {
    for (const m of plugin.modifiers) {
      if (m.kind !== kind) continue;
      if (m.target !== 'all' && m.target !== target) continue;
      if (!evaluateCondition(s, plugin, m.when, ctx)) continue;
      total += m.value;
    }
  }
  return total;
}

export function effectiveSeedPrice(s: State, crop: Crop): number {
  const delta = sumModifier(s, 'seed_price_delta', crop, { item: crop });
  return Math.max(1, Math.min(6, Math.round(2 + delta)));
}

export function effectiveFertilizerPrice(s: State, kind: Fertilizer, base: number): number {
  const delta = sumModifier(s, 'fertilizer_price_delta', kind);
  return Math.max(1, Math.min(8, Math.round(base + delta)));
}

export function effectiveUpgradeCoins(s: State, kind: 'hoe' | 'can', base: number): number {
  const discount = sumModifier(s, 'tool_upgrade_discount', kind);
  return Math.max(4, Math.min(base, Math.round(base - discount)));
}

export function effectiveHarvestYieldBonus(s: State, crop: Crop): number {
  const bonus = sumModifier(s, 'harvest_yield_bonus', crop, { item: crop });
  return Math.max(0, Math.min(4, Math.round(bonus)));
}

export function effectiveQualityChanceBonus(s: State, crop: Crop): number {
  const bonus = sumModifier(s, 'quality_chance_bonus', crop, { item: crop });
  return Math.max(0, Math.min(0.4, bonus));
}

export function effectiveEnergyCost(s: State, baseCost: number): number {
  if (baseCost <= 0) return 0;
  const delta = sumModifier(s, 'energy_cost_delta', 'all');
  return Math.max(1, Math.round(baseCost + delta));
}

export function effectiveSellBonus(s: State, item: Item, soldQty: number, unitPrice: number): number {
  if (soldQty <= 0) return 0;
  const mult = Math.max(-0.3, Math.min(0.8, sumModifier(s, 'sell_price_multiplier', item, { item })));
  const flat = Math.max(-2, Math.min(6, sumModifier(s, 'sell_price_bonus', item, { item })));
  const base = soldQty * unitPrice;
  const extra = Math.round(base * mult) + Math.round(flat * soldQty);
  return Math.max(-Math.floor(base * 0.5), extra);
}

export function dispatchPluginEvent(
  s: State,
  event: PluginEvent,
  ctx: PluginEventContext = {},
): { fired: number; messages: string[] } {
  const messages: string[] = [];
  let fired = 0;

  for (const plugin of activePlugins(s)) {
    for (const hook of plugin.hooks) {
      if (hook.on !== event) continue;
      if (plugin.status !== 'active') break;
      if (plugin.max_triggers !== undefined && plugin.trigger_count >= plugin.max_triggers) {
        plugin.status = 'completed';
        break;
      }
      if (hook.once_per_day && hook.last_day === s.day) continue;
      if (!evaluateCondition(s, plugin, hook.when, ctx)) continue;
      if (checkEffectsAffordable(s, hook.do)) continue;

      const effectNotes = applyEffects(s, plugin, hook.do);
      hook.last_day = s.day;
      plugin.trigger_count++;
      plugin.last_triggered_day = s.day;
      if (plugin.max_triggers !== undefined && plugin.trigger_count >= plugin.max_triggers) {
        plugin.status = 'completed';
      }
      fired++;
      const line = effectNotes.length
        ? `【${plugin.title}】${effectNotes.join('，')}。`
        : `【${plugin.title}】已触发。`;
      appendLog(s, line);
      messages.push(line);
    }
  }
  return { fired, messages };
}

export function expireOldPlugins(s: State): string[] {
  const expired: string[] = [];
  for (const plugin of s.plugins) {
    if (plugin.status === 'active' && plugin.expires_day !== undefined && s.day > plugin.expires_day) {
      plugin.status = 'expired';
      const line = `【${plugin.title}】已到约定期限，自动归档。`;
      appendLog(s, line);
      expired.push(line);
    }
  }
  return expired;
}

export function canRunPluginAction(
  s: State,
  plugin: GamePlugin,
  action: PluginAction,
): { ok: boolean; reason?: string } {
  if (!plugin.enabled || plugin.status !== 'active') return { ok: false, reason: '该契约未处于生效状态。' };
  if (plugin.expires_day !== undefined && s.day > plugin.expires_day) return { ok: false, reason: '该契约已过期。' };
  if (plugin.max_triggers !== undefined && plugin.trigger_count >= plugin.max_triggers) {
    return { ok: false, reason: '该契约已达履约次数上限。' };
  }
  if (action.cooldown_days > 0 && action.last_day > 0 && s.day - action.last_day < action.cooldown_days) {
    const wait = action.cooldown_days - (s.day - action.last_day);
    return { ok: false, reason: `冷却中，${wait} 日后可再次执行。` };
  }
  if (!evaluateCondition(s, plugin, action.when, { actor: plugin.author_npc === 'custom' ? undefined : plugin.author_npc })) {
    return { ok: false, reason: '当前条件尚未满足。' };
  }
  const affordErr = checkEffectsAffordable(s, action.do);
  if (affordErr) return { ok: false, reason: affordErr };
  return { ok: true };
}

export function runPluginAction(
  s: State,
  pluginId: string,
  actionId: string,
): { ok: boolean; message: string } {
  const plugin = s.plugins.find((p) => p.id === pluginId);
  if (!plugin) return { ok: false, message: '找不到这项契约插件。' };
  const action = plugin.actions.find((a) => a.id === actionId);
  if (!action) return { ok: false, message: '找不到对应的契约动作。' };
  const check = canRunPluginAction(s, plugin, action);
  if (!check.ok) return { ok: false, message: check.reason ?? '暂时无法执行。' };

  const notes = applyEffects(s, plugin, action.do);
  action.last_day = s.day;
  plugin.trigger_count++;
  plugin.last_triggered_day = s.day;
  if (plugin.max_triggers !== undefined && plugin.trigger_count >= plugin.max_triggers) {
    plugin.status = 'completed';
  }
  const message = notes.length
    ? `【${plugin.title}】${notes.join('，')}。`
    : `【${plugin.title}】已执行「${action.label}」。`;
  appendLog(s, message);
  return { ok: true, message };
}

export function listNpcPluginActions(s: State, actor: Actor): { plugin: GamePlugin; action: PluginAction }[] {
  const out: { plugin: GamePlugin; action: PluginAction }[] = [];
  for (const plugin of activePlugins(s)) {
    if (plugin.author_npc !== actor) continue;
    for (const action of plugin.actions) {
      if (action.where === 'npc_menu') out.push({ plugin, action });
    }
  }
  return out;
}

export function listLedgerPluginActions(s: State): { plugin: GamePlugin; action: PluginAction }[] {
  const out: { plugin: GamePlugin; action: PluginAction }[] = [];
  for (const plugin of activePlugins(s)) {
    for (const action of plugin.actions) {
      if (action.where === 'ledger') out.push({ plugin, action });
    }
  }
  return out;
}

function targetLabel(target: PluginModifier['target']): string {
  if (target === 'all') return '全部';
  if (target === 'hoe') return '短锄';
  if (target === 'can') return '水壶';
  if (target === 'ash' || target === 'silt') return fertilizerNames[target];
  return itemNames[target];
}

function describeCondition(c?: PluginCondition): string {
  if (!c) return '';
  const parts: string[] = [];
  if (c.raining === true) parts.push('下雨天');
  if (c.raining === false) parts.push('晴天');
  if (c.season !== undefined) parts.push(`${SEASON_NAMES[c.season]}季`);
  if (c.every_n_days !== undefined && c.every_n_days > 1) parts.push(`每 ${c.every_n_days} 日`);
  if (c.min_day !== undefined) parts.push(`第 ${c.min_day} 日起`);
  if (c.actor) parts.push(`对象为${people[c.actor]}`);
  if (c.item) parts.push(`涉及${itemNames[c.item]}`);
  if (c.quality) parts.push(`品相为${qualityNames[c.quality]}`);
  if (c.has_item) parts.push(`背篓有 ${c.has_item.count} 份${itemNames[c.has_item.item]}`);
  if (c.min_coins !== undefined) parts.push(`持有不少于 ${c.min_coins} 文`);
  if (c.min_friendship) parts.push(`与${people[c.min_friendship.actor]}好感 ≥ ${c.min_friendship.level}`);
  if (c.has_mature_crops === true) parts.push('院内有成熟作物');
  if (c.has_dry_plots === true) parts.push('院内有干燥菜畦');
  if (c.var_eq) parts.push(`进度 ${c.var_eq.key} = ${String(c.var_eq.value)}`);
  if (c.var_gte) parts.push(`进度 ${c.var_gte.key} ≥ ${c.var_gte.value}`);
  if (c.var_lt) parts.push(`进度 ${c.var_lt.key} < ${c.var_lt.value}`);
  return parts.join('、');
}

function describeEffect(e: PluginEffect): string {
  switch (e.type) {
    case 'grant_item': {
      const q = e.quality && e.quality !== 'normal' ? `${qualityNames[e.quality]}★` : '';
      return `获得 ${e.count} 份${q}${itemNames[e.item]}`;
    }
    case 'consume_item': return `交付 ${e.count} 份${itemNames[e.item]}`;
    case 'grant_seed': return `获赠 ${e.count} 粒${itemNames[e.crop]}种子`;
    case 'grant_fertilizer': return `获赠 ${e.count} 份${fertilizerNames[e.fertilizer]}`;
    case 'grant_coins': return `获得 ${e.amount} 文`;
    case 'spend_coins': return `支付 ${e.amount} 文`;
    case 'adjust_energy': return e.delta >= 0 ? `恢复 ${e.delta} 点体力` : `消耗 ${-e.delta} 点体力`;
    case 'adjust_friendship': return `与${people[e.actor]}好感 +${e.delta}`;
    case 'auto_water_plots': return e.limit >= 52 ? '自动浇透全部菜畦' : `自动浇透最多 ${e.limit} 块菜畦`;
    case 'auto_harvest_to_box': return `自动收成熟${e.crop === 'all' ? '作物' : itemNames[e.crop]}入出货箱`;
    case 'set_var': return `记录状态 ${e.key} = ${String(e.value)}`;
    case 'inc_var': return `进度 ${e.key} ${e.by >= 0 ? '+' : ''}${e.by}`;
    case 'complete_plugin': return '标记此项契约完成';
    case 'log_note': return `手记记录「${e.text}」`;
  }
}

export function describePlugin(plugin: GamePlugin): string[] {
  const lines: string[] = [];
  for (const m of plugin.modifiers) {
    const cond = describeCondition(m.when);
    const prefix = cond ? `当${cond}时：` : '持续规则：';
    const tgt = targetLabel(m.target);
    let body = '';
    switch (m.kind) {
      case 'seed_price_delta':
        body = `${tgt}种子每包${m.value < 0 ? `优惠 ${-m.value} 文` : `加价 ${m.value} 文`}`;
        break;
      case 'fertilizer_price_delta':
        body = `${tgt}每袋${m.value < 0 ? `优惠 ${-m.value} 文` : `加价 ${m.value} 文`}`;
        break;
      case 'sell_price_multiplier':
        body = `${tgt}出货价${m.value >= 0 ? `上浮 ${Math.round(m.value * 100)}%` : `下调 ${Math.round(-m.value * 100)}%`}`;
        break;
      case 'sell_price_bonus':
        body = `${tgt}每份出货${m.value >= 0 ? `多算 ${m.value} 文` : `少算 ${-m.value} 文`}`;
        break;
      case 'harvest_yield_bonus':
        body = `收获${tgt}时额外多得 ${Math.round(m.value)} 份`;
        break;
      case 'quality_chance_bonus':
        body = `收获${tgt}时星级品相概率提升 ${Math.round(m.value * 100)}%`;
        break;
      case 'energy_cost_delta':
        body = `日常农活体力消耗${m.value < 0 ? `减少 ${-m.value} 点` : `增加 ${m.value} 点`}`;
        break;
      case 'tool_upgrade_discount':
        body = `${tgt}升级费用优惠 ${Math.round(m.value)} 文`;
        break;
    }
    lines.push(`${prefix}${body}`);
  }
  for (const h of plugin.hooks) {
    const cond = describeCondition(h.when);
    const whenText = cond ? `（且满足：${cond}）` : '';
    const effects = h.do.map(describeEffect).join('，');
    lines.push(`自动触发 · ${EVENT_LABELS[h.on]}${whenText} → ${effects}`);
  }
  for (const a of plugin.actions) {
    const whereText = a.where === 'npc_menu' && plugin.author_npc !== 'custom'
      ? `${people[plugin.author_npc]}对话菜单`
      : '镇上契约簿';
    const cond = describeCondition(a.when);
    const cdText = a.cooldown_days > 0 ? `（每 ${a.cooldown_days} 日一次）` : '';
    const effects = a.do.map(describeEffect).join('，');
    lines.push(`新增互动 · ${whereText}新增「${a.label}」${cdText}${cond ? `［需${cond}］` : ''} → ${effects}`);
  }
  return lines;
}

export function validatePluginSpec(raw: unknown): { ok: true; plugin: GamePlugin } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['插件必须是 JSON 对象。'] };
  }
  if (hasUnsafeKey(raw)) {
    return { ok: false, errors: ['插件包含被禁止的原型链键名（__proto__/constructor/prototype）。'] };
  }
  const parsed = pluginSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 8)) {
      const path = issue.path.length ? issue.path.join('.') : 'root';
      errors.push(`${path}: ${issue.message}`);
    }
    return { ok: false, errors };
  }
  const plugin = parsed.data;
  if (plugin.modifiers.length + plugin.hooks.length + plugin.actions.length === 0) {
    errors.push('插件至少必须包含 1 条 modifier、hook 或 action，不能是空壳。');
  }
  if (plugin.expires_day !== undefined && plugin.expires_day < plugin.created_day) {
    errors.push(`expires_day (${plugin.expires_day}) 不能早于 created_day (${plugin.created_day})。`);
  }
  for (const m of plugin.modifiers) {
    const [min, max] = MODIFIER_BOUNDS[m.kind];
    if (m.value < min || m.value > max) {
      errors.push(`modifier.${m.kind} 的 value (${m.value}) 超出平衡范围 [${min}, ${max}]。`);
    }
  }
  const hookIds = new Set<string>();
  for (const h of plugin.hooks) {
    if (hookIds.has(h.id)) errors.push(`hooks 中存在重复的 id: ${h.id}`);
    hookIds.add(h.id);
  }
  const actionIds = new Set<string>();
  for (const a of plugin.actions) {
    if (actionIds.has(a.id)) errors.push(`actions 中存在重复的 id: ${a.id}`);
    actionIds.add(a.id);
    if (a.where === 'npc_menu' && plugin.author_npc === 'custom') {
      errors.push(`action "${a.id}" 的 author_npc 为 custom 时，where 必须设为 "ledger"。`);
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, plugin };
}

export function dryRunPlugin(
  plugin: GamePlugin,
  baseState: State,
): { ok: boolean; errors: string[]; simulatedEvents: string[] } {
  const errors: string[] = [];
  const simulatedEvents: string[] = [];

  try {
    const clone = structuredClone(baseState);
    clone.plugins = [...clone.plugins.filter((p) => p.id !== plugin.id), structuredClone(plugin)];

    // 1. Verify modifier queries never produce NaN or crash
    for (const crop of ['bean', 'turnip', 'lotus', 'taro'] as Crop[]) {
      const sp = effectiveSeedPrice(clone, crop);
      const yb = effectiveHarvestYieldBonus(clone, crop);
      const qb = effectiveQualityChanceBonus(clone, crop);
      const sb = effectiveSellBonus(clone, crop, 3, 3);
      if (!Number.isFinite(sp) || !Number.isFinite(yb) || !Number.isFinite(qb) || !Number.isFinite(sb)) {
        errors.push(`modifier 在作物 ${crop} 上产生了非有限数值。`);
      }
    }
    effectiveFertilizerPrice(clone, 'ash', 2);
    effectiveUpgradeCoins(clone, 'hoe', 16);
    effectiveEnergyCost(clone, 2);

    // 2. Simulate every declared hook on a seeded clone so conditions can exercise cleanly
    for (const hook of plugin.hooks) {
      const sim = structuredClone(clone);
      // Seed realistic state so hook effects like auto_harvest_to_box / consume_item are truly exercised
      sim.coins = Math.max(sim.coins, 40);
      for (const k of Object.keys(sim.bag) as Item[]) sim.bag[k] = Math.max(sim.bag[k], 5);
      if (hook.when?.raining === true) sim.day = Math.max(3, sim.day - (sim.day % 4) + 3);
      if (hook.when?.raining === false && rainingOn(sim.day)) sim.day += 1;
      if (sim.plots.length === 0) {
        sim.plots.push({ site: 0, item: 'turnip', age: 2, wet: false, fertilizer: 'none', regrowing: false, tended: 2 });
      }
      const res = dispatchPluginEvent(sim, hook.on, {
        actor: hook.when?.actor ?? (plugin.author_npc === 'custom' ? 'shop' : plugin.author_npc),
        item: hook.when?.item ?? 'turnip',
        quality: hook.when?.quality ?? 'normal',
        count: 3,
      });
      stateSchema.parse(sim);
      simulatedEvents.push(`${hook.on} (${res.fired > 0 ? '已触发验证' : '静默通过'})`);
    }

    // 3. Simulate every declared action both as-is and with seeded inventory
    for (const action of plugin.actions) {
      const sim = structuredClone(clone);
      sim.coins = Math.max(sim.coins, 40);
      for (const k of Object.keys(sim.bag) as Item[]) sim.bag[k] = Math.max(sim.bag[k], 5);
      if (action.when?.raining === true) sim.day = Math.max(3, sim.day - (sim.day % 4) + 3);
      const out = runPluginAction(sim, plugin.id, action.id);
      stateSchema.parse(sim);
      simulatedEvents.push(`action:${action.id} (${out.ok ? '执行通过' : '条件保护通过'})`);
    }

    stateSchema.parse(clone);
  } catch (err) {
    errors.push(`沙盒试运行异常: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { ok: errors.length === 0, errors, simulatedEvents };
}

export function verifyPluginCandidate(raw: unknown, state: State): PluginVerifyResult {
  const checked = validatePluginSpec(raw);
  if (!checked.ok) {
    return { ok: false, diagnostics: checked.errors, simulatedEvents: [], summaryLines: [] };
  }
  const sim = dryRunPlugin(checked.plugin, state);
  if (!sim.ok) {
    return {
      ok: false,
      plugin: checked.plugin,
      diagnostics: sim.errors,
      simulatedEvents: sim.simulatedEvents,
      summaryLines: describePlugin(checked.plugin),
    };
  }
  return {
    ok: true,
    plugin: checked.plugin,
    diagnostics: [],
    simulatedEvents: sim.simulatedEvents,
    summaryLines: describePlugin(checked.plugin),
  };
}

export function installPlugin(s: State, plugin: GamePlugin): { ok: boolean; message: string } {
  const check = verifyPluginCandidate(plugin, s);
  if (!check.ok || !check.plugin) {
    return { ok: false, message: `插件校验未通过：${check.diagnostics.join('；')}` };
  }
  const existingIdx = s.plugins.findIndex((p) => p.id === check.plugin!.id);
  if (existingIdx < 0 && s.plugins.length >= PLUGIN_LIMIT) {
    return { ok: false, message: `镇上最多同时装入 ${PLUGIN_LIMIT} 份自定义契约插件，请先卸载旧契约。` };
  }
  const fresh = structuredClone(check.plugin);
  fresh.created_day = fresh.created_day || s.day;
  if (existingIdx >= 0) {
    s.plugins[existingIdx] = fresh;
  } else {
    s.plugins.push(fresh);
  }
  const author = fresh.author_npc === 'custom' ? '自定义' : people[fresh.author_npc];
  const msg = `已装入新契约插件【${fresh.title}】（${author}）。`;
  appendLog(s, msg);
  return { ok: true, message: msg };
}

export function togglePlugin(s: State, id: string): string {
  const p = s.plugins.find((x) => x.id === id);
  if (!p) return '找不到这份契约插件。';
  if (p.status === 'completed' || p.status === 'expired') return '已结项或过期的契约不能重新启用。';
  p.enabled = !p.enabled;
  p.status = p.enabled ? 'active' : 'paused';
  return p.enabled ? `已恢复【${p.title}】生效。` : `已暂停【${p.title}】。`;
}

export function removePlugin(s: State, id: string): string {
  const idx = s.plugins.findIndex((x) => x.id === id);
  if (idx < 0) return '找不到这份契约插件。';
  const [removed] = s.plugins.splice(idx, 1);
  return `已卸载契约插件【${removed.title}】。`;
}

export function exportPluginJson(plugin: GamePlugin): string {
  return JSON.stringify(plugin, null, 2);
}

export function importPluginJson(text: string, s: State): { ok: boolean; plugin?: GamePlugin; message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'JSON 语法格式有误，无法解析插件。' };
  }
  const check = verifyPluginCandidate(raw, s);
  if (!check.ok || !check.plugin) {
    return { ok: false, message: `插件不符合规范：${check.diagnostics.join('；')}` };
  }
  const res = installPlugin(s, check.plugin);
  return { ok: res.ok, plugin: check.plugin, message: res.message };
}

export function pluginPerception(s: State) {
  return {
    total_installed: s.plugins.length,
    active: activePlugins(s).map((p) => ({
      id: p.id,
      title: p.title,
      author_npc: p.author_npc === 'custom' ? '玩家自定义' : people[p.author_npc],
      summary: p.summary,
      vars: p.vars,
      trigger_count: p.trigger_count,
      expires_day: p.expires_day ?? null,
      rules: describePlugin(p),
    })),
    completed_or_paused: s.plugins
      .filter((p) => !p.enabled || p.status !== 'active')
      .map((p) => ({ id: p.id, title: p.title, status: p.status, trigger_count: p.trigger_count })),
  };
}
