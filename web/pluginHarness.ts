import { type Models } from './ai';
import { pluginPerception, verifyPluginCandidate } from './plugins';
import {
  actors,
  cropList,
  fertilizerNames,
  itemNames,
  people,
  pluginEvents,
  pluginModifierKinds,
  type Actor,
  type GamePlugin,
  type State,
} from './state';

export type HarnessOutcome =
  | {
      status: 'ready';
      plugin: GamePlugin;
      summaryLines: string[];
      simulatedEvents: string[];
      attempts: number;
    }
  | {
      status: 'clarify' | 'no_plugin';
      message: string;
      attempts: number;
    }
  | {
      status: 'error';
      message: string;
      diagnostics: string[];
      attempts: number;
    };

export const PLUGIN_SPEC_GUIDE = `
你是听溪镇游戏引擎的「契约插件编译器（Plugin Harness）」。
你的任务：阅读玩家与居民的最新对话，若双方已经明确达成一个【原有规则之外的新约定/新机制】（如价格优惠、溢价收购、雨天/每日代劳、物物交换、送礼回馈、阶段性打卡挑战、专属交互动作等），将其编译为严格符合 Whisperbrook Plugin Spec v1 的 JSON 对象。
若居民明确拒绝、仅泛泛客套、或只是普通见面邀约（几点在哪碰面聊天/吃饭），返回 status="no_plugin" 并说明原因；若条件关键数值含糊，返回 status="clarify" 和简短 question。

【严格规范 Whisperbrook Plugin Spec v1】
顶层返回 JSON：
{
  "status": "plugin" | "clarify" | "no_plugin",
  "question": "仅 clarify/no_plugin 时填写的简短中文说明",
  "plugin": {
    "spec_version": 1,
    "id": "小写字母数字下划线连字符，2~40字符，如 shop_turnip_pact",
    "title": "简短中文契约名（<=16字）",
    "summary": "一句话说明新机制（<=80字）",
    "author_npc": "签约居民ID（carpenter|shop|fisher|daughter）",
    "agreement_quote": "居民答应时的简短原话",
    "created_day": 当前天数整数,
    "expires_day": 可选过期天数整数（必须 >= created_day；长期有效则省略此字段）,
    "max_triggers": 可选最大触发次数（1~99；无限次则省略此字段）,
    "vars": { "可选小写变量名": 整数或布尔值，最多8个 },
    "modifiers": [
      {
        "kind": "${pluginModifierKinds.join(' | ')}",
        "target": "all | bean | turnip | wood | lotus | taro | fish | herb | ash | silt | hoe | can",
        "value": 数值（范围限制：seed_price_delta [-2,2], fertilizer_price_delta [-2,2], sell_price_multiplier [-0.3,0.5], sell_price_bonus [-2,4], harvest_yield_bonus [0,3], quality_chance_bonus [0,0.35], energy_cost_delta [-2,1], tool_upgrade_discount [0,12]）,
        "when": 可选条件对象,
        "note": "简短说明"
      }
    ],
    "hooks": [
      {
        "id": "钩子唯一标识",
        "on": "${pluginEvents.join(' | ')}",
        "once_per_day": true或false,
        "when": 可选条件对象,
        "do": [原子效果数组，1~6条]
      }
    ],
    "actions": [
      {
        "id": "动作唯一标识",
        "label": "按钮文案（<=16字）",
        "description": "按钮说明",
        "where": "npc_menu 或 ledger（优先 npc_menu 让玩家在该居民处直接点击）",
        "cooldown_days": 0~14整数（每日一次填1，随时可点填0）,
        "when": 可选条件对象,
        "do": [原子效果数组，1~6条]
      }
    ]
  }
}

【允许的条件对象 when（全部字段可选，不可出现未列字段）】
- raining: boolean（true=雨天，false=晴天）
- season: 0(春)|1(夏)|2(秋)|3(冬)
- every_n_days: 1..14
- min_day: 整数
- actor: carpenter|shop|fisher|daughter
- item: bean|turnip|wood|lotus|taro|fish|herb
- quality: normal|silver|gold
- has_item: { "item": 物品ID, "count": 1..20 }
- min_coins: 1..999
- min_friendship: { "actor": 居民ID, "level": 0..20 }
- has_mature_crops: boolean
- has_dry_plots: boolean
- var_eq: { "key": 变量名, "value": 整数或布尔 }
- var_gte: { "key": 变量名, "value": 整数 }
- var_lt: { "key": 变量名, "value": 整数 }

【允许的原子效果 do（每项必须严格符合其 type 所需字段，不可出现多余字段）】
- { "type": "grant_item", "item": 物品ID, "count": 1..10, "quality": "normal"|"silver"|"gold"（可选） }
- { "type": "consume_item", "item": 物品ID, "count": 1..10 }
- { "type": "grant_seed", "crop": "bean"|"turnip"|"lotus"|"taro", "count": 1..10 }
- { "type": "grant_fertilizer", "fertilizer": "ash"|"silt", "count": 1..6 }
- { "type": "grant_coins", "amount": 1..30 }
- { "type": "spend_coins", "amount": 1..30 }
- { "type": "adjust_energy", "delta": -10..20 }
- { "type": "adjust_friendship", "actor": 居民ID, "delta": 1..3 }
- { "type": "auto_water_plots", "limit": 1..52 }
- { "type": "auto_harvest_to_box", "crop": "all"|"bean"|"turnip"|"lotus"|"taro", "limit": 1..52 }
- { "type": "set_var", "key": 变量名, "value": 整数或布尔 }
- { "type": "inc_var", "key": 变量名, "by": -10..10 }
- { "type": "complete_plugin" }
- { "type": "log_note", "text": "写入手记的一句话" }

【编码原则】
1. 严禁输出任何规范以外的字段名（strict 校验会拒绝多余键）。
2. 插件至少包含 1 条 modifier、hook 或 action；若约定涉及「交付某物换取某回报」或「每日比试/兑换」，优先用 actions（where="npc_menu"）配合 vars 计数实现，让玩家立刻玩到新按钮！
3. 若约定涉及「雨天/清晨自动帮忙收菜或浇水」，用 hook on="on_dawn" + when.raining=true + auto_harvest_to_box / auto_water_plots。
4. 若约定涉及「种子打折/出货加价/多收一成」，用 modifiers（如 seed_price_delta=-1 或 sell_price_multiplier=0.15）。
5. 所有字段保持克制平衡，符合听溪镇温和节奏。
`.trim();

function normalizeCandidate(raw: unknown, state: State, host: Actor, lastReply: string): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = structuredClone(raw) as Record<string, unknown>;
  obj.spec_version = 1;
  if (typeof obj.author_npc !== 'string' || !(actors as readonly string[]).includes(obj.author_npc)) {
    obj.author_npc = host;
  }
  if (typeof obj.created_day !== 'number' || !Number.isInteger(obj.created_day) || obj.created_day < 1) {
    obj.created_day = state.day;
  }
  if (typeof obj.agreement_quote !== 'string' || !obj.agreement_quote.trim()) {
    obj.agreement_quote = lastReply.slice(0, 120);
  }
  if (obj.expires_day === null) delete obj.expires_day;
  if (obj.max_triggers === null) delete obj.max_triggers;
  if (obj.vars === undefined || obj.vars === null) obj.vars = {};
  if (obj.modifiers === undefined || obj.modifiers === null) obj.modifiers = [];
  if (obj.hooks === undefined || obj.hooks === null) obj.hooks = [];
  if (obj.actions === undefined || obj.actions === null) obj.actions = [];
  obj.enabled = true;
  obj.status = 'active';
  obj.trigger_count = 0;
  obj.last_triggered_day = 0;
  return obj;
}

export async function compileDialogueToPlugin(
  models: Models,
  state: State,
  host: Actor,
  options: { feedback?: string; previousDraft?: GamePlugin } = {},
): Promise<HarnessOutcome> {
  const turns = (state.talk[host] ?? []).slice(-6);
  const lastReply = turns.at(-1)?.reply ?? '';
  if (!turns.length) {
    return { status: 'no_plugin', message: '还没有与这位居民聊出新的约定。', attempts: 0 };
  }

  let diagnostics: string[] = [];
  let failedDraft: unknown = options.previousDraft;

  const contract = {
    status: { type: 'string' },
    question: { type: 'string' },
    plugin: { type: 'object' },
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const context = {
      day: state.day,
      host,
      host_name: people[host],
      items: itemNames,
      crops: cropList,
      fertilizers: fertilizerNames,
      conversation: turns.map((t) => ({ player: t.player, reply: t.reply })),
      existing_plugins: pluginPerception(state),
      ...(options.feedback ? { player_revision_request: options.feedback } : {}),
      ...(diagnostics.length
        ? {
            repair_attempt: attempt,
            previous_failed_draft: failedDraft,
            compiler_diagnostics: diagnostics,
            repair_instruction: '请严格逐条修复 compiler_diagnostics 中指出的校验或沙盒问题，重新输出完整合法的 plugin JSON。',
          }
        : {}),
    };

    const out = await models.ask('clerk', PLUGIN_SPEC_GUIDE, context, contract);
    const status = typeof out.status === 'string' ? out.status : '';

    if (status === 'no_plugin' || status === 'clarify') {
      const msg =
        typeof out.question === 'string' && out.question.trim()
          ? out.question.trim()
          : status === 'clarify'
            ? '这项约定的具体条件还不太清楚，可以再跟对方说细一点。'
            : '这段对话里还没有敲定需要做成新游戏机制的约定。';
      return { status, message: msg, attempts: attempt + 1 };
    }

    const candidate = normalizeCandidate(out.plugin, state, host, lastReply);
    const check = verifyPluginCandidate(candidate, state);
    if (check.ok && check.plugin) {
      return {
        status: 'ready',
        plugin: check.plugin,
        summaryLines: check.summaryLines,
        simulatedEvents: check.simulatedEvents,
        attempts: attempt + 1,
      };
    }

    diagnostics = check.diagnostics;
    failedDraft = candidate;
  }

  return {
    status: 'error',
    message: '编译器尝试修复后仍未通过安全规范校验，请换一种更明确的说法再试。',
    diagnostics,
    attempts: 3,
  };
}
