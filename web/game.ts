import { z } from 'zod';
import { neighborSites } from './map';
import {
  dispatchPluginEvent,
  effectiveEnergyCost,
  effectiveFertilizerPrice,
  effectiveHarvestYieldBonus,
  effectiveQualityChanceBonus,
  effectiveSeedPrice,
  effectiveSellBonus,
  effectiveUpgradeCoins,
  expireOldPlugins,
} from './plugins';
import {
  crops,
  emptyBag,
  fertilizerNames,
  itemNames,
  items,
  people,
  qualityNames,
  shippingRule,
  sprinklerNames,
  venues,
  type Actor,
  type Bag,
  type Crop,
  type Fertilizer,
  type Item,
  type Plot,
  type Quality,
  type Rule,
  type SprinklerKind,
  type State,
  type Tool,
  type Visit,
} from './state';

export const price: Record<Item, number> = { bean: 3, turnip: 2, wood: 1, lotus: 4, taro: 5, fish: 6, herb: 2 };
export const seasonNames = ['春', '夏', '秋', '冬'];
export const brush = [7, 9, 11, 21, 23, 33, 35, 37];
export const toolTierNames = ['木柄', '铜制', '精工'] as const;

export const sprinklerCost: Record<SprinklerKind, { wood: number; coins: number; label: string }> = {
  basic: { wood: 2, coins: 12, label: '十字 4 格自动浇水' },
  wide: { wood: 4, coins: 28, label: '九宫 8 格自动浇水' },
};

export const fertilizerPrice: Record<Fertilizer, number> = { ash: 2, silt: 3 };

export const toolUpgradeCost: Record<'hoe' | 'can', readonly { coins: number; wood: number; title: string; effect: string }[]> = {
  can: [
    { coins: 18, wood: 2, title: '铜制大水胆水壶', effect: '储水 12 · 长按蓄力浇 1×3 格' },
    { coins: 36, wood: 4, title: '精工引流大水壶', effect: '储水 18 · 长按蓄力浇 3×3 格' },
  ],
  hoe: [
    { coins: 16, wood: 2, title: '铜刃宽口短锄', effect: '长按蓄力开畦 / 清枝 1×3 格' },
    { coins: 34, wood: 4, title: '精工熟铁短锄', effect: '长按蓄力开畦 / 清枝 3×3 格' },
  ],
};

export const clockLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const inventory = (bag: Bag) => items.filter((i) => bag[i] > 0).map((i) => `${itemNames[i]} ${bag[i]}`).join('、') || '空';
export const date = (s: State) =>
  s.calendar_offset === 53 && s.day <= 3 ? ['腊月廿八', '腊月廿九', '除夕'][s.day - 1] : `${seasonNames[season(s)]}${(s.day + s.calendar_offset - 1) % 14 + 1}日`;
export const season = (s: State) => Math.floor((s.day + s.calendar_offset - 1) / 14) % 4;
export const raining = (day: number) => day % 4 === 3;
export const capacity = (s: State) => 6 + s.can_level * 6;
export const farmingLevel = (s: State) => Math.min(5, Math.floor(s.farming_xp / 6));

const tired = '有些乏了。吃些东西，或回家早些歇息。';

export function jot(s: State, line: string) {
  s.log.push(`第${s.day}日　${line}`);
  s.log = s.log.slice(-60);
  return line;
}

export function later(s: State, minutes: number) {
  s.minutes = Math.min(1320, s.minutes + minutes);
  for (const v of s.visits) {
    if (!['待答', '已约', '候你'].includes(v.state)) continue;
    const elapsed = (s.day - v.day) * 1440 + s.minutes - v.minute;
    if (elapsed >= 60) {
      v.state = v.state === '待答' ? '过期' : '错过';
      jot(s, `${v.state} · ${visitLabel(v)}`);
    } else if (elapsed >= 0 && v.state === '已约') {
      v.state = '候你';
      jot(s, `${people[v.host]}已到${venues[v.venue]}等你。`);
    }
  }
}

function spend(s: State, energy: number, minutes: number) {
  s.energy = Math.max(0, s.energy - energy);
  later(s, minutes);
}

/**
 * Target growth days for a planted plot, accounting for regrow cycle and silt speed boost.
 */
export function plotGrowthTarget(p: Plot): number {
  if (!p.item) return 0;
  const spec = crops[p.item];
  const base = p.regrowing && spec.regrow > 0 ? spec.regrow : spec.growth;
  return p.fertilizer === 'silt' && base >= 3 ? base - 1 : base;
}

export function isMature(p: Plot): boolean {
  return Boolean(p.item) && p.age >= plotGrowthTarget(p);
}

export function rollQuality(s: State, p: Plot, randomValue = Math.random()): Quality {
  const lvl = farmingLevel(s);
  const ashBonus = p.fertilizer === 'ash';
  const pluginBonus = p.item ? effectiveQualityChanceBonus(s, p.item as Crop) : 0;
  const goldChance = Math.min(0.6, 0.04 + (ashBonus ? 0.22 : 0) + p.tended * 0.04 + lvl * 0.05 + pluginBonus * 0.5);
  const silverChance = Math.min(0.85, 0.14 + (ashBonus ? 0.28 : 0) + p.tended * 0.06 + lvl * 0.06 + pluginBonus * 0.5);
  if (randomValue < goldChance) return 'gold';
  if (randomValue < goldChance + silverChance) return 'silver';
  return 'normal';
}

export type BuildMode = 'field' | 'chest' | 'sprinkler_basic' | 'sprinkler_wide' | 'reclaim';

export interface WorkOutcome {
  message: string;
  ok: boolean;
  action: 'none' | 'clear' | 'till' | 'seed' | 'fertilize' | 'water' | 'harvest' | 'chest' | 'sprinkler' | 'reclaim';
  sites: number[];
  crop?: Crop;
  count?: number;
  quality?: Quality;
  regrew?: boolean;
  pluginNotes?: string[];
}

function harvestPlot(s: State, p: Plot, roll?: number): WorkOutcome {
  const cropId = p.item as Crop;
  const spec = crops[cropId];
  const name = itemNames[cropId];
  const count = spec.yield + effectiveHarvestYieldBonus(s, cropId);
  const quality = rollQuality(s, p, roll);
  s.bag[cropId] += count;
  if (quality === 'silver') s.star_bag.silver[cropId] += count;
  else if (quality === 'gold') s.star_bag.gold[cropId] += count;
  s.farming_xp += 1;

  const regrew = spec.regrow > 0;
  if (regrew) {
    p.regrowing = true;
    p.age = 0;
    p.wet = raining(s.day);
  } else {
    p.item = '';
    p.age = 0;
    p.wet = false;
    p.fertilizer = 'none';
    p.regrowing = false;
    p.tended = 0;
  }
  later(s, 8);
  const hooks = dispatchPluginEvent(s, 'on_harvest', { item: cropId, quality, count });
  const starText = quality === 'normal' ? '' : `（${qualityNames[quality]}★）`;
  const regrowText = regrew ? '，枝藤将继续结果' : '';
  const extra = hooks.messages.length ? ' ' + hooks.messages.join(' ') : '';
  return {
    ok: true,
    action: 'harvest',
    sites: [p.site],
    crop: cropId,
    count,
    quality,
    regrew,
    pluginNotes: hooks.messages,
    message: `收下 ${count} 份${name}${starText}${regrowText}。${extra}`,
  };
}

export function applyFertilizer(s: State, site: number, kind: Fertilizer = s.fertilizer_selected): WorkOutcome {
  const p = s.plots.find((x) => x.site === site);
  if (!p) return { ok: false, action: 'none', sites: [], message: '先用短锄开好方畦，再撒肥料。' };
  if (p.fertilizer === kind) return { ok: false, action: 'none', sites: [], message: `这一格已经撒过${fertilizerNames[kind]}。` };
  if (p.item && p.age > 0) return { ok: false, action: 'none', sites: [], message: '作物已发芽抽叶，等收完再施底肥吧。' };
  if (s.fertilizers[kind] < 1) return { ok: false, action: 'none', sites: [], message: `${fertilizerNames[kind]}用完了，可在阿禾铺子买或在营造里自制。` };
  s.fertilizers[kind]--;
  p.fertilizer = kind;
  later(s, 4);
  return {
    ok: true,
    action: 'fertilize',
    sites: [site],
    message: `撒匀了${fertilizerNames[kind]}。`,
  };
}

export function siteWorkDetailed(
  s: State,
  site: number,
  tool: Tool = s.tool,
  build?: BuildMode,
  roll?: number,
): WorkOutcome {
  const p = s.plots.find((x) => x.site === site);
  const sp = s.sprinklers.find((x) => x.site === site);

  if (build === 'reclaim') {
    if (p?.item) return { ok: false, action: 'none', sites: [], message: '这一畦还有作物，收获后可以平整。' };
    if (p) {
      s.plots = s.plots.filter((x) => x !== p);
      return { ok: true, action: 'reclaim', sites: [site], message: '菜畦已平整。' };
    }
    if (sp) {
      s.sprinklers = s.sprinklers.filter((x) => x !== sp);
      const refund = sprinklerCost[sp.kind].wood;
      s.bag.wood += refund;
      return { ok: true, action: 'reclaim', sites: [site], message: `已拆收${sprinklerNames[sp.kind]}，收回木料 ${refund} 份。` };
    }
    if (s.chests.includes(site) || (site === -1 && s.legacy_box)) {
      s.chests = s.chests.filter((x) => x !== site);
      if (site === -1) s.legacy_box = false;
      s.bag.wood += 2;
      return { ok: true, action: 'reclaim', sites: [site], message: '已收回箱板。' };
    }
    return { ok: false, action: 'none', sites: [], message: '这里已经是草地。' };
  }

  if (site < 0 || site >= 52) return { ok: false, action: 'none', sites: [], message: '超出院内菜地范围。' };
  if (s.chests.includes(site)) return { ok: false, action: 'none', sites: [], message: '这里已有出货箱。' };
  if (sp) return { ok: false, action: 'none', sites: [], message: `这里架着${sprinklerNames[sp.kind]}，每天清晨自动润土。` };

  // Ergonomic Stardew one-click harvest: ANY tool (outside build mode) harvests mature crops immediately!
  if (!build && p && isMature(p)) {
    return harvestPlot(s, p, roll);
  }

  if (!p) {
    if (!build && tool !== 'hoe') return { ok: false, action: 'none', sites: [], message: '要用短锄开畦。' };
    if (brush.includes(site) && !s.cleared.includes(site)) {
      if (tool !== 'hoe' || (build && build !== 'field')) {
        return { ok: false, action: 'none', sites: [], message: '这里有枯枝，先用短锄清理。' };
      }
      if (s.energy < 2) return { ok: false, action: 'none', sites: [], message: tired };
      spend(s, 2, 10);
      s.cleared.push(site);
      s.bag.wood++;
      return { ok: true, action: 'clear', sites: [site], message: '理净枯枝，收得一份木料。' };
    }

    if (build === 'sprinkler_basic' || build === 'sprinkler_wide') {
      const kind: SprinklerKind = build === 'sprinkler_basic' ? 'basic' : 'wide';
      const cost = sprinklerCost[kind];
      if (s.energy < 2) return { ok: false, action: 'none', sites: [], message: tired };
      if (s.minutes + 25 > 1199) return { ok: false, action: 'none', sites: [], message: '天色晚了，明早再来架设吧。' };
      if (s.bag.wood < cost.wood || s.coins < cost.coins) {
        return { ok: false, action: 'none', sites: [], message: `需要木料 ${cost.wood} 份与 ${cost.coins} 文来搭${sprinklerNames[kind]}。` };
      }
      spend(s, 2, 25);
      s.bag.wood -= cost.wood;
      s.coins -= cost.coins;
      s.sprinklers.push({ site, kind });
      // Instant gratifying mist test on adjacent tilled plots!
      const splashed: number[] = [site];
      for (const nSite of neighborSites(site, kind)) {
        const adj = s.plots.find((x) => x.site === nSite);
        if (adj && !adj.wet) {
          adj.wet = true;
          splashed.push(nSite);
        }
      }
      return {
        ok: true,
        action: 'sprinkler',
        sites: splashed,
        message: jot(s, `${sprinklerNames[kind]}已架好，清晨将自动浇透周边菜畦。`),
      };
    }

    const chest = build === 'chest';
    const cost = chest ? 30 : 20;
    const energyNeeded = effectiveEnergyCost(s, 3);
    if (s.energy < energyNeeded) return { ok: false, action: 'none', sites: [], message: tired };
    if (s.minutes + cost > 1199) return { ok: false, action: 'none', sites: [], message: '天色晚了，明早再来动工吧。' };
    if (chest && s.bag.wood < 2) return { ok: false, action: 'none', sites: [], message: '要两份木料来搭出货箱。' };
    spend(s, energyNeeded, cost);
    if (chest) {
      s.bag.wood -= 2;
      s.chests.push(site);
      return { ok: true, action: 'chest', sites: [site], message: jot(s, '田头出货箱已搭好。') };
    }
    s.plots.push({ site, item: '', age: 0, wet: raining(s.day), fertilizer: 'none', regrowing: false, tended: 0 });
    return { ok: true, action: 'till', sites: [site], message: jot(s, '新菜畦已开好，可以播种了。') };
  }

  if (build) return { ok: false, action: 'none', sites: [], message: '请在院内挑一块空草地。' };

  if (tool === 'seed') {
    if (s.seed_mode === 'fertilizer') {
      return applyFertilizer(s, site, s.fertilizer_selected);
    }
    if (p.item) return { ok: false, action: 'none', sites: [], message: '这里已经种着作物了。' };
    if (!crops[s.crop].seasons.includes(season(s))) return { ok: false, action: 'none', sites: [], message: '这袋种子不适合本季播种。' };
    if (!s.seeds[s.crop]) return { ok: false, action: 'none', sites: [], message: '种袋空了，去阿禾的小铺补些种子。' };
    const energyNeeded = effectiveEnergyCost(s, 1);
    if (s.energy < energyNeeded) return { ok: false, action: 'none', sites: [], message: tired };
    s.seeds[s.crop]--;
    p.item = s.crop;
    p.age = 0;
    p.regrowing = false;
    p.tended = 0;
    p.wet ||= raining(s.day);
    spend(s, energyNeeded, 8);
    const hooks = dispatchPluginEvent(s, 'on_plant', { item: s.crop, count: 1 });
    const extra = hooks.messages.length ? ' ' + hooks.messages.join(' ') : '';
    return { ok: true, action: 'seed', sites: [site], crop: s.crop, pluginNotes: hooks.messages, message: '种下了' + itemNames[s.crop] + '。' + extra };
  }

  if (tool === 'can') {
    if (p.wet || raining(s.day)) return { ok: false, action: 'none', sites: [], message: '土已经湿润了。' };
    if (!s.water) return { ok: false, action: 'none', sites: [], message: '水壶空了，去井边汲水。' };
    const energyNeeded = effectiveEnergyCost(s, 1);
    if (s.energy < energyNeeded) return { ok: false, action: 'none', sites: [], message: tired };
    s.water--;
    p.wet = true;
    spend(s, energyNeeded, 5);
    const hooks = dispatchPluginEvent(s, 'on_water', { count: 1 });
    const extra = hooks.messages.length ? ' ' + hooks.messages.join(' ') : '';
    return { ok: true, action: 'water', sites: [site], pluginNotes: hooks.messages, message: '浇透了，土色深了一层。' + extra };
  }

  if (p.item) {
    const target = plotGrowthTarget(p);
    const wetNote = p.wet || raining(s.day) ? '土已湿润' : '干土需要浇水';
    const fertNote = p.fertilizer !== 'none' ? ` · ${fertilizerNames[p.fertilizer]}` : '';
    return { ok: false, action: 'none', sites: [], message: `${itemNames[p.item]}生长中（${p.age}/${target}天 · ${wetNote}${fertNote}）。` };
  }
  return { ok: false, action: 'none', sites: [], message: '选种袋播种/施肥，或先用水壶润土。' };
}

export function siteWork(s: State, site: number, tool: Tool = s.tool, build?: BuildMode): string {
  return siteWorkDetailed(s, site, tool, build).message;
}

/**
 * Charged Stardew-style multi-tile hoe / watering-can sweep with friendly energy discount.
 */
export function areaWork(s: State, sites: number[], tool: 'hoe' | 'can'): WorkOutcome {
  const unique = [...new Set(sites)].filter((id) => id >= 0 && id < 52);
  if (unique.length <= 1) {
    return siteWorkDetailed(s, unique[0] ?? -1, tool);
  }

  if (tool === 'can') {
    if (raining(s.day)) return { ok: false, action: 'none', sites: [], message: '雨天土已湿润，不必再浇。' };
    const dryPlots = unique
      .map((id) => s.plots.find((p) => p.site === id))
      .filter((p): p is Plot => Boolean(p && !p.wet));
    if (!dryPlots.length) return { ok: false, action: 'none', sites: [], message: '范围内没有需要浇水的干土菜畦。' };
    if (s.water <= 0) return { ok: false, action: 'none', sites: [], message: '水壶空了，去井边汲水。' };
    const count = Math.min(dryPlots.length, s.water);
    const energyCost = effectiveEnergyCost(s, count <= 1 ? 1 : count <= 3 ? 2 : 3);
    if (s.energy < energyCost) return { ok: false, action: 'none', sites: [], message: tired };
    const watered: number[] = [];
    for (let i = 0; i < count; i++) {
      dryPlots[i].wet = true;
      watered.push(dryPlots[i].site);
    }
    s.water -= count;
    spend(s, energyCost, 5 + count * 2);
    const hooks = dispatchPluginEvent(s, 'on_water', { count: watered.length });
    const extra = hooks.messages.length ? ' ' + hooks.messages.join(' ') : '';
    return {
      ok: true,
      action: 'water',
      sites: watered,
      pluginNotes: hooks.messages,
      message: `蓄力洒水，一气浇透 ${watered.length} 块菜畦。${extra}`,
    };
  }

  // Charged hoe: clears brush & tills open squares in one sweep!
  const blocked = new Set([...s.plots.map((p) => p.site), ...s.chests, ...s.sprinklers.map((sp) => sp.site)]);
  const brushSites = unique.filter((id) => !blocked.has(id) && brush.includes(id) && !s.cleared.includes(id));
  const openSites = unique.filter((id) => !blocked.has(id) && (!brush.includes(id) || s.cleared.includes(id)));
  const total = brushSites.length + openSites.length;
  if (!total) return { ok: false, action: 'none', sites: [], message: '范围内没有可开畦或清枝的空地。' };
  const timeCost = Math.min(40, 14 + total * 6);
  if (s.minutes + timeCost > 1199) return { ok: false, action: 'none', sites: [], message: '天色晚了，明早再来动工吧。' };
  const energyCost = effectiveEnergyCost(s, total <= 1 ? 3 : total <= 3 ? 4 : 6);
  if (s.energy < energyCost) return { ok: false, action: 'none', sites: [], message: tired };

  for (const id of brushSites) {
    s.cleared.push(id);
    s.bag.wood++;
  }
  for (const id of openSites) {
    s.plots.push({ site: id, item: '', age: 0, wet: raining(s.day), fertilizer: 'none', regrowing: false, tended: 0 });
  }
  spend(s, energyCost, timeCost);
  const parts: string[] = [];
  if (openSites.length) parts.push(`开好 ${openSites.length} 块方畦`);
  if (brushSites.length) parts.push(`理净 ${brushSites.length} 处枯枝`);
  return {
    ok: true,
    action: openSites.length ? 'till' : 'clear',
    sites: [...openSites, ...brushSites],
    message: jot(s, `蓄力挥锄：${parts.join('，')}。`),
  };
}

export function gather(s: State, id: string) {
  const energyCost = effectiveEnergyCost(s, 2);
  if (s.energy < energyCost) return tired;
  if (id === 'wood') {
    if (s.wood_day === s.day) return '今日的木料都收好了。';
    s.wood_day = s.day;
    s.bag.wood += 2;
    spend(s, energyCost, 15);
    const hooks = dispatchPluginEvent(s, 'on_forage', { item: 'wood', count: 2 });
    return '拾得 2 份木料。' + (hooks.messages.length ? ' ' + hooks.messages.join(' ') : '');
  }
  if (s.foraged.includes(id)) return '这丛已经采过，明天再来。';
  s.foraged.push(id);
  s.bag.herb += 2;
  spend(s, energyCost, 8);
  const hooks = dispatchPluginEvent(s, 'on_forage', { item: 'herb', count: 2 });
  return '采了两把马兰头。' + (hooks.messages.length ? ' ' + hooks.messages.join(' ') : '');
}

export function buySeed(s: State, crop: Crop) {
  if (s.minutes >= 1080) return '菜铺已经收摊。';
  if (!crops[crop].seasons.includes(season(s))) return '小铺本季没有这包种子。';
  const cost = effectiveSeedPrice(s, crop);
  if (s.coins < cost) return `买一包种子需要 ${cost} 文。`;
  const count = (s.friendship.shop ?? 0) >= 4 ? 4 : 3;
  s.coins -= cost;
  s.seeds[crop] += count;
  const hooks = dispatchPluginEvent(s, 'on_buy_seed', { actor: 'shop', item: crop, count });
  const priceNote = cost !== 2 ? `（契约价 ${cost} 文）` : '';
  return `买下${itemNames[crop]}种子 ${count} 粒${priceNote}。` + (hooks.messages.length ? ' ' + hooks.messages.join(' ') : '');
}

export function buyFertilizer(s: State, kind: Fertilizer) {
  if (s.minutes >= 1080) return '菜铺已经收摊。';
  const base = fertilizerPrice[kind];
  const cost = effectiveFertilizerPrice(s, kind, base);
  if (s.coins < cost) return `买一袋${fertilizerNames[kind]}需要 ${cost} 文。`;
  s.coins -= cost;
  s.fertilizers[kind] += 2;
  const hooks = dispatchPluginEvent(s, 'on_buy_fertilizer', { actor: 'shop', count: 2 });
  const priceNote = cost !== base ? `（契约价 ${cost} 文）` : '';
  return `买下${fertilizerNames[kind]} 2 份${priceNote}。` + (hooks.messages.length ? ' ' + hooks.messages.join(' ') : '');
}

export function craftFertilizer(s: State, kind: Fertilizer) {
  if (kind === 'ash') {
    if (s.bag.wood < 1) return '制草木灰肥需要 1 份木料。';
    s.bag.wood -= 1;
    s.fertilizers.ash += 2;
    later(s, 10);
    return '烧制了 2 份草木灰肥（提星级）。';
  }
  if (s.bag.herb < 1) return '沤保水塘泥需要 1 把马兰头。';
  s.bag.herb -= 1;
  s.fertilizers.silt += 2;
  later(s, 10);
  return '拌好了 2 份保水塘泥（保湿促熟）。';
}

export function upgradeTool(s: State, kind: 'hoe' | 'can'): string {
  const current = kind === 'can' ? s.can_level : s.hoe_level;
  if (current >= 2) return '这件农具已经是最高精工档了。';
  const spec = toolUpgradeCost[kind][current];
  const coinsNeeded = effectiveUpgradeCoins(s, kind, spec.coins);
  if (s.coins < coinsNeeded || s.bag.wood < spec.wood) return '钱或木料还没凑齐。';
  s.coins -= coinsNeeded;
  s.bag.wood -= spec.wood;
  if (kind === 'can') {
    s.can_level = current + 1;
    s.water = capacity(s);
  } else {
    s.hoe_level = current + 1;
  }
  const discNote = coinsNeeded < spec.coins ? `，契约减免 ${spec.coins - coinsNeeded} 文` : '';
  return jot(s, `陆木匠打好了${spec.title}（${spec.effect}${discNote}）。`);
}

export function deposit(s: State) {
  let count = 0;
  for (const i of items) {
    count += s.bag[i];
    s.box[i] += s.bag[i];
    s.bag[i] = 0;
    s.star_box.silver[i] += s.star_bag.silver[i];
    s.star_box.gold[i] += s.star_bag.gold[i];
    s.star_bag.silver[i] = 0;
    s.star_bag.gold[i] = 0;
  }
  return count ? `放入 ${count} 份货物，今晚装船。` : '背篓空着。';
}

export function cook(s: State) {
  if (s.energy === 40) return '精神饱满，鱼汤留到劳作后再煮。';
  const recipe = ['fish', 'herb'] as const;
  if (recipe.some((i) => s.bag[i] + s.pantry[i] < 1)) return '一碗马兰鲫鱼汤，需要一尾河鲫和一把马兰头。';
  for (const i of recipe) (s.pantry[i] ? s.pantry : s.bag)[i]--;
  later(s, 15);
  s.energy = Math.min(40, s.energy + 22);
  const hooks = dispatchPluginEvent(s, 'on_cook', { count: 1 });
  return jot(s, '喝过马兰鲫鱼汤，恢复了体力。') + (hooks.messages.length ? ' ' + hooks.messages.join(' ') : '');
}

export function gift(s: State, actor: Actor, item: Item) {
  if (!s.bag[item]) return '背篓里没有这份礼。';
  if (s.gifts[actor] === s.day) return '今天已经送过礼了。';
  s.bag[item]--;
  let starNote = '';
  let starBoost = 0;
  let giftedQuality: Quality = 'normal';
  if (s.star_bag.gold[item] > 0) {
    s.star_bag.gold[item]--;
    starBoost = 1;
    giftedQuality = 'gold';
    starNote = '，金星品相让对方眉开眼笑';
  } else if (s.star_bag.silver[item] > 0) {
    s.star_bag.silver[item]--;
    starBoost = 1;
    giftedQuality = 'silver';
    starNote = '，银星品相格外讨喜';
  }
  s.gifts[actor] = s.day;
  const favorite = { shop: 'bean', fisher: 'herb', carpenter: 'wood', daughter: 'lotus' }[actor] === item;
  s.friendship[actor] = (s.friendship[actor] ?? 0) + (favorite ? 2 : 1) + starBoost;
  const hooks = dispatchPluginEvent(s, 'on_gift', { actor, item, quality: giftedQuality, count: 1 });
  const baseMsg = jot(s, people[actor] + '收下了' + itemNames[item] + (favorite ? '，看得出很喜欢' : '') + starNote + '。');
  return hooks.messages.length ? `${baseMsg} ${hooks.messages.join(' ')}` : baseMsg;
}

export function marketOrder(s: State) {
  const orders = [
    { person: 'shop', item: (['bean', 'lotus', 'taro', 'turnip'] as Item[])[season(s)], quantity: 3 },
    { person: 'fisher', item: 'herb', quantity: 2 },
    { person: 'carpenter', item: 'fish', quantity: 1 },
  ] as const;
  const order = orders[(s.day - 1) % 3];
  return { ...order, pay: order.quantity * (price[order.item] + 1) + 2 };
}

export function deliver(s: State) {
  const o = marketOrder(s);
  if (s.delivery_day === s.day || s.bag[o.item] < o.quantity) return '今日托单已结清，或货还没凑齐。';
  s.bag[o.item] -= o.quantity;
  // Clamp star_bag so star counts never exceed remaining bag quantity
  const rem = s.bag[o.item];
  if (s.star_bag.gold[o.item] > rem) s.star_bag.gold[o.item] = rem;
  if (s.star_bag.silver[o.item] > rem - s.star_bag.gold[o.item]) s.star_bag.silver[o.item] = Math.max(0, rem - s.star_bag.gold[o.item]);
  s.coins += o.pay;
  s.delivery_day = s.day;
  s.friendship[o.person] = (s.friendship[o.person] ?? 0) + 1;
  return jot(s, `替${people[o.person]}送齐${itemNames[o.item]}，收到 ${o.pay} 文。`);
}

export const ruleLabel = (r: Rule) =>
  `${r.selector === 'vegetable' ? '每种蔬菜' : itemNames[r.selector]} · ${{ keep: `家留 ${r.count} 份`, sell: '全部卖出', workshop: `送工坊最多 ${r.count} 份`, remove: '撤回条款' }[r.action]}`;

export function validateRule(s: State, raw: unknown): Rule {
  const r = shippingRule.parse(raw);
  if (['keep', 'workshop'].includes(r.action) && r.count < 1) throw new Error('每次数量须为 1 至 999 份。');
  if (r.action === 'workshop' && (r.selector !== 'wood' || !s.boat_agreed || s.boat === 8)) throw new Error('工坊只收约定用于修船的木料。');
  if (r.action === 'remove' && !s.rules[r.selector]) throw new Error('还没有这项单独约定。');
  return r;
}

export function dispatch(s: State) {
  const b = { coins: 0, star_bonus: 0, plugin_bonus: 0, kept: emptyBag(), sent: emptyBag(), sold: emptyBag() };
  for (const i of items) {
    const r = s.rules[i] ?? (i in crops ? s.rules.vegetable : undefined);
    const qty = s.box[i];
    b.kept[i] = r?.action === 'keep' ? Math.min(qty, r.count) : 0;
    b.sent[i] = i === 'wood' && r?.action === 'workshop' && s.boat_agreed ? Math.min(qty, r.count, 8 - s.boat) : 0;
    b.sold[i] = qty - b.kept[i] - b.sent[i];
    const baseCoins = b.sold[i] * price[i];
    // Gold & silver crops in shipping box prioritize sold share for bonus payout (+50% gold, +25% silver)
    const goldSold = Math.min(b.sold[i], s.star_box.gold[i]);
    const silverSold = Math.min(Math.max(0, b.sold[i] - goldSold), s.star_box.silver[i]);
    const bonus = Math.ceil(goldSold * price[i] * 0.5) + Math.ceil(silverSold * price[i] * 0.25);
    const pBonus = effectiveSellBonus(s, i, b.sold[i], price[i]);
    b.star_bonus += bonus;
    b.plugin_bonus += Math.max(0, pBonus);
    b.coins += Math.max(0, baseCoins + bonus + pBonus);
  }
  return b;
}

export const earlyMarket = (s: State) => s.ferry && s.day % 2 === 0 && s.minutes < 720;

export function night(s: State) {
  // Let nightly plugin hooks fire before the evening boat settles!
  dispatchPluginEvent(s, 'on_night');
  const b = dispatch(s), wet = raining(s.day);
  s.last_shipment = { ...b, day: s.day };
  s.coins += b.coins;
  for (const i of items) {
    s.pantry[i] += b.kept[i];
    s.box[i] = 0;
    s.star_box.silver[i] = 0;
    s.star_box.gold[i] = 0;
    if (i in crops) s.sold_veg += b.sold[i];
  }
  const previous = s.boat;
  s.boat = Math.min(8, s.boat + b.sent.wood + (wet ? 0 : 1));
  if (s.boat === 8 && s.rules.wood?.action === 'workshop') delete s.rules.wood;
  const bonusParts: string[] = [];
  if (b.star_bonus > 0) bonusParts.push(`星级溢价 +${b.star_bonus} 文`);
  if (b.plugin_bonus > 0) bonusParts.push(`契约加价 +${b.plugin_bonus} 文`);
  const bonusNote = bonusParts.length ? `（含${bonusParts.join('、')}）` : '';
  jot(s, `出货 ${b.coins} 文${bonusNote}，留存${inventory(b.kept)}，送工坊${inventory(b.sent)}。`);

  s.day++;
  s.minutes = 420;
  s.energy = 40;
  s.foraged = [];
  s.zone = 'farm';
  s.location = [235, 220];
  later(s, 0);

  const rainToday = raining(s.day);
  // Friendly growth progression (no harsh season-change withering!)
  for (const p of s.plots) {
    const hadWater = p.wet || wet;
    if (p.item && hadWater) {
      const target = plotGrowthTarget(p);
      p.age = Math.min(target, p.age + 1);
      p.tended++;
    }
    // Retain moisture if raining today, OR friendly 50% retention with 保水塘泥
    const retainedBySilt = p.fertilizer === 'silt' && hadWater && (s.day + p.site) % 2 === 0;
    p.wet = (Boolean(p.item) && rainToday) || retainedBySilt;
  }

  // Morning sprinkler automation: water all neighboring tilled plots!
  let autoWatered = 0;
  if (!rainToday && s.sprinklers.length) {
    const plotMap = new Map(s.plots.map((p) => [p.site, p]));
    for (const sp of s.sprinklers) {
      for (const nSite of neighborSites(sp.site, sp.kind)) {
        const adj = plotMap.get(nSite);
        if (adj && !adj.wet) {
          adj.wet = true;
          autoWatered++;
        }
      }
    }
    if (autoWatered > 0) jot(s, `清晨洒水器自动润透了 ${autoWatered} 块菜畦。`);
  }

  // Expire time-limited plugins & run dawn hooks (e.g., rainy-day auto harvest / daily chores)
  expireOldPlugins(s);
  const dawnPlugins = dispatchPluginEvent(s, 'on_dawn');

  if (previous < 8 && s.boat === 8) jot(s, '河岸的旧渡船修好了。');
  if (s.boat === 8 && s.day % 2 === 0) {
    s.ferry = true;
    jot(s, '周叔系上铜铃，今晨开渡。');
  }
  return { ...b, dawn_plugin_notes: dawnPlugins.messages };
}

export const pendingVisit = (s: State, id: Actor) => s.visits.find((v) => v.host === id && ['待答', '已约', '候你'].includes(v.state));
export const companions = (v: Visit) => v.companions ?? (v.family && v.host === 'fisher' ? ['daughter'] as const : []);
export const meetingFor = (s: State, id: Actor) => s.visits.find((v) => v.state === '候你' && (v.host === id || companions(v).includes(id)));
export const visitLabel = (v: Visit) =>
  `第 ${v.day} 日 ${clockLabel(v.minute)} · ${venues[v.venue]} · ${v.title} · ${[v.host, ...companions(v)].map((id) => people[id]).join('、')}`;

const invite = z.object({
  after_days: z.number().int().min(0).max(14),
  hour: z.number().int().min(7).max(20),
  minute: z.number().int().min(0).max(59),
  title: z.string().trim().min(1).max(45),
  kind: z.enum(['meal', 'visit']),
  venue: z.enum(['dock', 'square', 'shed']),
  companions: z.array(z.literal('daughter')).max(1).default([]),
});

export function propose(s: State, host: Actor, value: unknown) {
  if (pendingVisit(s, host)) throw new Error('手记里已有这位居民的邀约。');
  const r = invite.parse(value);
  const v: Visit = { host, title: r.title, kind: r.kind, venue: r.venue, day: s.day + r.after_days, minute: r.hour * 60 + r.minute, companions: r.companions, state: '待答' };
  if ((host !== 'fisher' && r.companions.length) || v.minute > 1200 || (!r.after_days && v.minute + 60 <= s.minutes)) {
    throw new Error('这个时辰或同行者需要重新商量。');
  }
  if (s.visits.some((x) => x.host === host && x.day === v.day && x.minute === v.minute && x.venue === v.venue)) {
    throw new Error('手记里已经记过这次见面。');
  }
  s.visits.push(v);
}

export function answerVisit(s: State, v: Visit, accept: boolean) {
  if (v.state !== '待答') return '这份邀约已有答复。';
  if (accept && s.visits.some((x) => ['已约', '候你'].includes(x.state) && x.day === v.day && Math.abs(x.minute - v.minute) < 60)) {
    return '这个时辰已有约。';
  }
  v.state = accept ? '已约' : '婉拒';
  jot(s, v.state + ' · ' + visitLabel(v));
  later(s, 0);
  return '';
}

export function attend(s: State, v: Visit) {
  if (v.state !== '候你' || s.zone !== 'market') return '赴约时间或地点不对。';
  v.state = '赴约';
  for (const id of [v.host, ...companions(v)]) s.friendship[id] = (s.friendship[id] ?? 0) + 1;
  if (v.kind === 'meal') s.energy = Math.min(40, s.energy + 8);
  later(s, 20);
  return jot(s, '赴约 · ' + visitLabel(v));
}
