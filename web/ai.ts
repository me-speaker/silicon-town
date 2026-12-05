import { z } from 'zod';
import cards from '../content/character_cards.json';
import {
  brush,
  capacity,
  farmingLevel,
  isMature,
  plotGrowthTarget,
  raining,
  season,
  seasonNames,
  toolTierNames,
} from './game';
import { neighborSites } from './map';
import { pluginPerception } from './plugins';
import { contextFor } from './story';
import {
  cropList,
  fertilizerNames,
  itemNames,
  items,
  type State,
} from './state';

export const characterCards = cards;
const voice = (id: string) =>
  JSON.stringify(Object.hasOwn(cards, id) ? cards[id as keyof typeof cards] : { name: id });

export const roles = ['default', 'clerk', 'shop', 'carpenter', 'fisher', 'daughter'] as const;
export type Role = typeof roles[number];

export class Models {
  busy = false;

  reload() {
    // Web mode uses the server-side Gemini proxy route (/api/dialogue).
  }

  profile(_role: Role) {
    return undefined;
  }

  async status(): Promise<{ available: boolean; model?: string }> {
    try {
      const r = await fetch('/api/dialogue', { signal: AbortSignal.timeout(2500) });
      if (!r.ok) return { available: false };
      const data = await r.json();
      return {
        available: Boolean(data.available),
        model: typeof data.model === 'string' ? data.model : undefined,
      };
    } catch {
      return { available: false };
    }
  }

  async available() {
    return (await this.status()).available;
  }

  async ask(role: Role, prompt: string, context: unknown, contract: Record<string, unknown>) {
    if (this.busy) throw Error('还有一封回信在路上。');
    this.busy = true;
    try {
      return await this.send(role, prompt, context, contract);
    } finally {
      this.busy = false;
    }
  }

  private async send(_role: Role, prompt: string, context: unknown, contract: Record<string, unknown>) {
    const facts = JSON.stringify(context);
    const instruction = prompt + ' 仅输出一个 JSON 对象。格式 ' + JSON.stringify(contract);
    const signal = AbortSignal.timeout(35000);

    const r = await fetch('/api/dialogue', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: instruction, context: facts }),
    });
    const result = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(result.error ?? 'AI 服务尚未配置。');
    const text = result.text;
    if (typeof text !== 'string') throw Error('模型没有返回有效内容。');
    return z.record(z.string(), z.unknown()).parse(
      JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')),
    );
  }
}

export const str = { type: 'string' };
export const num = { type: 'integer' };
export const bool = { type: 'boolean' };
export const shape = (properties: Record<string, unknown>) => ({ type: 'object', properties });
export const lineContract = { line: str, event_candidate: bool, accept_wood: bool, plugin_candidate: bool };

/**
 * Rich, token-efficient farm perception snapshot injected into all AI prompts
 * (villager chat, daily clerk planner, resident schedule planner, and ambient banter).
 */
export function farmPerception(s: State) {
  const rainToday = raining(s.day);
  const coveredSet = new Set<number>();
  let basicSprinklers = 0;
  let wideSprinklers = 0;
  for (const sp of s.sprinklers) {
    if (sp.kind === 'wide') wideSprinklers++;
    else basicSprinklers++;
    for (const n of neighborSites(sp.site, sp.kind)) coveredSet.add(n);
  }

  let planted = 0, watered = 0, dryPlanted = 0, mature = 0, regrowingVines = 0, fertAsh = 0, fertSilt = 0, coveredPlots = 0;
  const cropBreakdown: Record<string, { total: number; mature: number; regrowing: number }> = {};

  for (const p of s.plots) {
    if (coveredSet.has(p.site)) coveredPlots++;
    if (p.fertilizer === 'ash') fertAsh++;
    else if (p.fertilizer === 'silt') fertSilt++;
    const isWet = p.wet || rainToday;
    if (isWet) watered++;
    if (p.item) {
      planted++;
      if (!isWet) dryPlanted++;
      const ripe = isMature(p);
      if (ripe) mature++;
      if (p.regrowing) regrowingVines++;
      const name = itemNames[p.item];
      const bucket = cropBreakdown[name] ?? (cropBreakdown[name] = { total: 0, mature: 0, regrowing: 0 });
      bucket.total++;
      if (ripe) bucket.mature++;
      if (p.regrowing) bucket.regrowing++;
    }
  }

  const starSummary = (bag: State['star_bag']['silver']) =>
    Object.fromEntries(items.filter((i) => bag[i] > 0).map((i) => [itemNames[i], bag[i]]));

  const rangeLabel = (lvl: number) => (lvl >= 2 ? '3×3九宫蓄力' : lvl === 1 ? '1×3直线蓄力' : '单格');
  const lastBonus = 'star_bonus' in s.last_shipment ? s.last_shipment.star_bonus : 0;

  return {
    season: seasonNames[season(s)],
    weather: rainToday ? '细雨' : '晴',
    grid_layout: '13×4正方形菜畦方格（共52格）',
    plots: {
      tilled: s.plots.length,
      planted,
      watered,
      dry_needing_water: dryPlanted,
      mature_ready_to_harvest: mature,
      regrowing_vines: regrowingVines,
      fertilized_ash: fertAsh,
      fertilized_silt: fertSilt,
      brush_remaining: brush.filter((id) => !s.cleared.includes(id)).length,
    },
    crops_in_field: cropBreakdown,
    sprinklers: {
      total: s.sprinklers.length,
      bamboo_cross_4: basicSprinklers,
      wheel_square_8: wideSprinklers,
      covered_tilled_plots: coveredPlots,
    },
    tools: {
      hoe: `${toolTierNames[s.hoe_level]}短锄（${rangeLabel(s.hoe_level)}）`,
      can: `${toolTierNames[s.can_level]}水壶（容量${capacity(s)}，余水${s.water}，${rangeLabel(s.can_level)}）`,
    },
    mastery: {
      farming_level: farmingLevel(s),
      farming_xp: s.farming_xp,
    },
    seeds_owned: Object.fromEntries(cropList.map((c) => [itemNames[c], s.seeds[c]])),
    fertilizers_owned: {
      [fertilizerNames.ash]: s.fertilizers.ash,
      [fertilizerNames.silt]: s.fertilizers.silt,
    },
    quality_produce: {
      bag_silver: starSummary(s.star_bag.silver),
      bag_gold: starSummary(s.star_bag.gold),
      box_silver: starSummary(s.star_box.silver),
      box_gold: starSummary(s.star_box.gold),
      last_shipment_star_bonus_coins: lastBonus,
    },
    plots_detail_sample: s.plots.slice(0, 12).map((p) => ({
      site: p.site,
      crop: p.item ? itemNames[p.item] : '空畦',
      age: p.age,
      target: p.item ? plotGrowthTarget(p) : 0,
      wet: p.wet || rainToday,
      fertilizer: p.fertilizer === 'none' ? '无' : fertilizerNames[p.fertilizer],
      regrowing: p.regrowing,
    })),
  };
}

export const residentPrompt = (s: State, id: string) => ({
  prompt:
    voice(id) +
    '。用一至两句中文说话，遵循已知事实、farm_state 中小院方畦耕作近况与 active_plugins 中已经签下的镇上新契约（如折扣、代收菜、物物交换、比试等），自然聊起即可不必生硬报数。发出新的见面邀约或答应代查船簿时填 event_candidate=true；若与玩家谈妥了一项【新的持续规矩/价格优惠/溢价收购/代劳/自定义交换或挑战】，请温和答应并填 plugin_candidate=true（若仅普通闲聊或拒绝则填 false）。若木匠明确同意收料则填 accept_wood=true。',
  context: {
    day: s.day,
    minute: s.minutes,
    boat: s.boat,
    farm_state: farmPerception(s),
    active_plugins: pluginPerception(s),
    family_context: contextFor(s, id),
    appointments: s.visits.filter((v) => v.host === id || v.companions?.includes(id as never)),
    history: (s.talk[id] ?? []).slice(-8).map((t) => ({ player: t.player, reply: t.reply })),
  },
});
