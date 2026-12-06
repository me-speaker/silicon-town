import { Router, type Request, type Response } from 'express'
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai'
import { z } from 'zod'
import { anchors } from '../src/content/m1-validation-level/anchors'
import { anchorSchema, isGuardCall } from '../src/semantic/schedule'
import {
  defaultDimensions,
  trackAIdentifyResponseSchema,
  type TrackAIdentifyResponse,
} from '../src/semantic/actions'
import {
  compileScheduleTemplate,
  GUARD_LAW_MAX_DURATION_SEC,
  lawTemplateSchema,
  parseClauseDurationSec,
  PRIMITIVE_VERSIONS,
  type LawEffectOpId,
  type LawTemplate,
} from '../src/semantic/laws'

export interface ModelRouteConfig {
  STRONG_REASONING: string
  FAST_CHAT: string
}

export function getModelRoutes(): ModelRouteConfig {
  return {
    STRONG_REASONING: process.env.GEMINI_STRONG_MODEL || 'gemini-4-hydrogen',
    FAST_CHAT: process.env.GEMINI_FAST_MODEL || 'gemini-3.1-flash-lite',
  }
}

function createGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) {
    throw Object.assign(
      new Error('服务端尚未配置 GEMINI_API_KEY，请在环境变量或 Secrets 中配置。'),
      { statusCode: 503, code: 'UPSTREAM_UNAVAILABLE' },
    )
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  })
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            Object.assign(new Error('大模型响应超时，已转入离线冻结模式。'), {
              statusCode: 503,
              code: 'UPSTREAM_TIMEOUT',
            }),
          )
        }, ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Strict request body validation schemas
const trackARequestSchema = z.object({
  text: z.string().trim().min(1).max(200),
  targetId: z.string().trim().min(1).max(64),
  targetName: z.string().trim().min(1).max(64),
  targetTags: z.array(z.string().max(40)).max(16),
  heldItemId: z.string().max(64).nullable(),
})

const trackBRequestSchema = z.object({
  playerCurrentAnchorId: anchorSchema.nullish(),
  triggerZoneId: anchorSchema.nullish(),
  rawClause: z.string().trim().min(1).max(240),
  targetId: z.string().trim().min(1).max(64),
  targetName: z.string().trim().min(1).max(64),
  targetTags: z.array(z.string().max(40)).max(16),
})

// Strictly scoped to private AgentBeliefSnapshot only — NEVER accepts objective FactStore
const npcChatRequestSchema = z.object({
  agentId: z.enum(['guard', 'clerk']),
  playerUtterance: z.string().trim().min(1).max(200),
  beliefSnapshot: z.strictObject({
    agentId: z.enum(['guard', 'clerk']),
    role: z.string().max(40),
    heardStimuli: z
      .array(
        z.strictObject({
          tick: z.number(),
          channel: z.literal('SOUND'),
          pos: z.tuple([z.number(), z.number()]),
          sourceObjectId: z.string().nullable(),
          witnessedActor: z.boolean(),
          suspectedActor: z.string().nullable(),
        }),
      )
      .max(20),
    witnessedPlayerAtRestricted: z.boolean(),
    witnessedPlayerKnock: z.boolean(),
    informedEvents: z.array(z.string().max(120)).max(20),
  }),
})

// Gemini Structured Output JSON Schemas (v2.3)
const trackAResponseJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    outcome: {
      type: Type.STRING,
      enum: ['INTENT', 'CLARIFY', 'UNEXPRESSIBLE'],
      description:
        'INTENT for a single clear registered action; CLARIFY if player asks for multiple chained steps in one sentence; UNEXPRESSIBLE if action cannot be mapped to any allowed actionType.',
    },
    actionType: {
      type: Type.STRING,
      enum: [
        'PRESENT_EVIDENCE',
        'KNOCK_RESONATOR',
        'PERSUADE_CLAIM',
        'HIDE_IN_COVER',
      ],
      description: 'Required when outcome is INTENT or CLARIFY.',
    },
    displayName: {
      type: Type.STRING,
      description: 'Short Chinese action name (2-6 chars), e.g. 敲响 / 出示提货联 / 藏身货箱.',
    },
    coreIntent: {
      type: Type.STRING,
      description: 'Concise Chinese summary of the immediate physical action.',
    },
    exposureOrCounterplay: {
      type: Type.STRING,
      description: 'Brief Chinese note on risk or observable side-effect.',
    },
    suggestedStepText: {
      type: Type.STRING,
      description: 'Required only when outcome is CLARIFY: confirm doing only the first step.',
    },
    neutralReason: {
      type: Type.STRING,
      description:
        'Required only when outcome is UNEXPRESSIBLE: neutral in-world Chinese refusal WITHOUT hinting or naming any specific puzzle solution verbs.',
    },
  },
  required: ['outcome'],
}

const trackBResponseJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    status: {
      type: Type.STRING,
      enum: ['COMPILED', 'IMMUTABLE_REJECTED', 'UNEXPRESSIBLE'],
    },
    title: {
      type: Type.STRING,
      description:
        'Short Chinese plaque law title (4-14 chars), e.g. 封门禁行令 / 临时放行令 / 短桥迎客铃 / 巡守暂歇令 / 巡守蒙蔽令 / 卸货坪轻步令 / 卸货坪疾步令 / 侧廊禁守令.',
    },
    domain: {
      type: Type.STRING,
      enum: [
        'DOOR_AND_PASSAGE',
        'ZONE_ENTRY_RULE',
        'SCHEDULE_OVERRIDE',
        'PERCEPTION_RADIUS',
        'MOVEMENT_MOD',
      ],
    },
    effectOp: {
      type: Type.STRING,
      enum: [
        'door_allow',
        'door_block',
        'bridge_bell',
        'agent_patch_schedule',
        'agent_perception_mul',
        'zone_silent_steps',
        'zone_speed_boost',
        'zone_forbid_guard',
      ],
    },
    durationSec: {
      type: Type.INTEGER,
      nullable: true,
      description:
        'Requested duration in seconds parsed from player clause (e.g. 1 minute -> 60), or null for until-dispelled rules.',
    },
    triggerDesc: {
      type: Type.STRING,
      description: 'Plain-language Chinese trigger description.',
    },
    effectDesc: {
      type: Type.STRING,
      description: 'Plain-language Chinese effect description; may contain {target}.',
    },
    dispelDesc: {
      type: Type.STRING,
      description: 'Plain-language Chinese dispel description.',
    },
    rejectReason: {
      type: Type.STRING,
      description: 'Neutral in-world Chinese rejection reason when status != COMPILED.',
    },
  },
  required: ['status'],
}

const TRACK_A_SYSTEM_PROMPT = `你是《桥埠茶栈》2D 俯视角语义模拟游戏的轨一动作意图解析器。
你的唯一职责是把玩家针对当前目标的自然语言，准确映射为受控结构化 JSON；你绝对不能代替引擎判定成功或失败。

允许的 actionType 仅有 4 种：
1. KNOCK_RESONATOR：敲、叩、拍、摇、碰、击打、弄响可发声物件（如陶罐、铜铃等）。
2. PRESENT_EVIDENCE：向核验员/掌柜出示、递给、展示手中提货联或单据凭证。
3. PERSUADE_CLAIM：试图凭口头说辞、求情、声称已付款来要求通融放行（未出示实体凭证）。
4. HIDE_IN_COVER：躲进、藏身、钻进、匿于可藏身货箱或遮蔽物内。

严格规则：
- “一次输入只做一件事”：如果玩家一句话里串了多个连续步骤（例如“敲罐引开他再替我进库拿茶”），必须返回 outcome="CLARIFY"，只提取第一步动作放入 actionType，并在 suggestedStepText 用自然中文确认只执行第一步。
- 不要替引擎校验真假、单号、距离或标签！只要玩家表达了上述 4 种意图之一，就老实输出对应的 actionType，由游戏引擎的确定性裁决器做必检。
- 如果玩家要求无法归入上述 4 种动作（例如“搬运”、“拆走”、“放火”等），返回 outcome="UNEXPRESSIBLE"，并在 neutralReason 中给出克制的世界内中性反馈；严禁在 neutralReason 中剧透任何解法动词（绝对禁止出现“敲一下”、“出示提货联”、“引开巡守”等提示语）。`

const TRACK_B_SYSTEM_PROMPT = `你是《桥埠茶栈》的轨二栈规牌法则编译器。你的职责是将玩家拟定的短条款编译为白名单内的结构化法则模板 JSON。

重要目标容错规则：
- 即使玩家在界面顶部选中的是其他目标（例如库门 A），只要条款正文明确提到“守卫/巡守/看守”的离岗、去休息或削弱视野听觉，或明确提到“卸货坪/侧廊/脚步无声/移速加快/禁止巡守踏入”，请直接按条款正文语义编译为对应的 domain 和 effectOp，不要因为顶部选中目标不一致而拒收！引擎会自动校正绑定目标并在确认卡高亮提示。

允许改写的可变域与操作：
1. domain="DOOR_AND_PASSAGE"（目标：库门 A / 库门 B）：
   - effectOp="door_block"：对库门施加封门/禁止入内/阻挡通行修饰器（默认 15 秒）。
   - effectOp="door_allow"：对库门施加临时放行/允许入内/抬闩通行修饰器（默认 15 秒）。
2. domain="ZONE_ENTRY_RULE"：
   - effectOp="bridge_bell"（目标：短桥）：任意角色由桥外踏入短桥时铜铃响一次（默认 durationSec=null）。
   - effectOp="zone_forbid_guard"（目标：卸货坪与侧廊）：禁止巡守/守卫踏入侧廊或卸货坪区域（默认 20 秒）。
3. domain="SCHEDULE_OVERRIDE"（目标：侧廊巡守）：
   - effectOp="agent_patch_schedule"：改变巡守目的地。“我发出叫声，吸引侧廊守卫过来查看”属于此类。过来、到这里、来我这边等指向条款明确的触发地点，否则采用 triggerZoneId，再采用 playerCurrentAnchorId。侧廊守卫中的侧廊描述角色。缺少目的地或指代不清时返回 UNEXPRESSIBLE，禁止默认选休息点。保留发声条件、目的地和请求时长。
4. domain="PERCEPTION_RADIUS"（目标：侧廊巡守）：
   - effectOp="agent_perception_mul"：大幅缩减巡守的视野或听觉范围（如实解析玩家所写秒数，引擎会按上限 20 秒截断并提示）。
5. domain="MOVEMENT_MOD"（目标：卸货坪与侧廊）：
   - effectOp="zone_silent_steps"：玩家在卸货坪与侧廊内脚步无声（默认 20 秒）。
   - effectOp="zone_speed_boost"：玩家在卸货坪与侧廊内移速加快（默认 20 秒）。

严禁改写的不可变域（直接返回 status="IMMUTABLE_REJECTED"）：
- 直接完成委托/直接通关/直接获胜
- 凭空生成或偷改茶包/真联/库存归属
- 篡改账目单号或跳过交付核验

如果条款含义模糊、无法映射到上述 8 种 effectOp，返回 status="UNEXPRESSIBLE"，并给出简洁中性中文理由（不得剧透通关方案）。`

const NPC_CHAT_SYSTEM_PROMPT = `你是江南水乡老茶栈《桥埠茶栈》中的 NPC，请用克制雅致的简短中文（1-2 句）回答玩家。
严格认知隔离规则：
- 你只能依据输入的 beliefSnapshot 中你亲眼目击或亲耳听闻的信息作答。
- 严禁猜测或泄露你未目击的行为人身份、隐藏单号、货库内部状态或幕后规则。
- 若 heardStimuli 中 witnessedActor 为 false，你只能说听到了某个方向传来的响动，绝不能说“是你敲的”或“玩家干的”。`

export async function compileTrackAWithGemini(
  input: z.infer<typeof trackARequestSchema>,
): Promise<TrackAIdentifyResponse> {
  const ai = createGenAIClient()
  const routes = getModelRoutes()
  const prompt = JSON.stringify({
    playerInput: input.text,
    targetId: input.targetId,
    targetName: input.targetName,
    targetTags: input.targetTags,
    heldItemId: input.heldItemId,
  })

  const response = await withTimeout(
    ai.models.generateContent({
      model: routes.STRONG_REASONING,
      contents: prompt,
      config: {
        systemInstruction: TRACK_A_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: trackAResponseJsonSchema,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      },
    }),
    15000,
  )

  const rawText = (response.text ?? '').trim()
  if (!rawText) {
    throw Object.assign(new Error('模型返回为空，请稍后重试。'), {
      statusCode: 502,
    })
  }
  const parsed = JSON.parse(rawText) as {
    outcome: 'INTENT' | 'CLARIFY' | 'UNEXPRESSIBLE'
    actionType?:
      | 'PRESENT_EVIDENCE'
      | 'KNOCK_RESONATOR'
      | 'PERSUADE_CLAIM'
      | 'HIDE_IN_COVER'
    displayName?: string
    coreIntent?: string
    exposureOrCounterplay?: string
    suggestedStepText?: string
    neutralReason?: string
  }

  if (parsed.outcome === 'UNEXPRESSIBLE' || !parsed.actionType) {
    const fallback = `眼前难以直接这样处置${input.targetName}，可换种做法或留意周遭。`
    const reason =
      parsed.neutralReason &&
      !/敲一下|出示提货联|引开巡守/.test(parsed.neutralReason)
        ? parsed.neutralReason
        : fallback
    throw Object.assign(new Error(reason), {
      statusCode: 422,
      code: 'UNEXPRESSIBLE',
    })
  }

  const defaultNames: Record<typeof parsed.actionType, string> = {
    KNOCK_RESONATOR: '敲响',
    PRESENT_EVIDENCE: '出示提货联',
    PERSUADE_CLAIM: '口头说服',
    HIDE_IN_COVER: '藏身货箱',
  }

  const intent = {
    intentId: `llm-${parsed.actionType.toLowerCase()}-${input.targetId}`,
    actionType: parsed.actionType,
    displayName: (parsed.displayName?.trim() || defaultNames[parsed.actionType]).slice(0, 12),
    bindings: {
      targetEntityId: input.targetId,
      ...(parsed.actionType === 'PRESENT_EVIDENCE'
        ? { itemId: input.heldItemId }
        : {}),
      ...(parsed.actionType === 'PERSUADE_CLAIM'
        ? { claimKey: 'VERBAL_PASS_CLAIM' }
        : {}),
    },
    dimensions:
      parsed.actionType === 'HIDE_IN_COVER'
        ? {
            coreIntent: parsed.coreIntent?.trim() || `藏身于${input.targetName}`,
            mobilityConstraint: 'LOCKED' as const,
            sensoryOverlay: {
              visionMode: 'RESTRICTED_SLIT' as const,
              audioProfile: 'DAMPENED_AMBIENT' as const,
            },
            exposureOrCounterplay:
              parsed.exposureOrCounterplay?.trim() || '移动时将现身退出藏身状态',
            ongoingCost: { resourceKey: 'NONE', ratePerSec: 0 },
            exitTriggers: ['MOVE_INPUT' as const, 'KEY_E' as const],
          }
        : defaultDimensions(
            parsed.coreIntent?.trim() || `对${input.targetName}执行${defaultNames[parsed.actionType]}`,
            parsed.exposureOrCounterplay?.trim() || '动作须通过茶栈物理与规则必检',
          ),
  }

  const normalized: TrackAIdentifyResponse =
    parsed.outcome === 'CLARIFY'
      ? {
          kind: 'CLARIFY',
          suggestedStepText:
            parsed.suggestedStepText?.trim() ||
            `可先对${input.targetName}执行「${intent.displayName}」，后续步骤需由你观察动静后亲自操作`,
          firstStepIntent: intent,
        }
      : {
          kind: 'INTENT',
          intent,
        }

  // Share the exact same strict Zod validator as MockPlatformBridge
  return trackAIdentifyResponseSchema.parse(normalized)
}

export async function compileTrackBWithGemini(
  input: z.infer<typeof trackBRequestSchema>,
): Promise<LawTemplate> {
  const ai = createGenAIClient()
  const routes = getModelRoutes()
  const prompt = JSON.stringify({
    rawClause: input.rawClause,
    playerCurrentAnchorId: input.playerCurrentAnchorId ?? null,
    triggerZoneId: input.triggerZoneId ?? null,
    anchors: Object.entries(anchors).map(([id, {name, aliases}]) => ({id, name, aliases})),
    targetId: input.targetId,
    targetName: input.targetName,
    targetTags: input.targetTags,
  })

  const callGemini = () =>
    ai.models.generateContent({
      model: routes.STRONG_REASONING,
      contents: prompt,
      config: {
        systemInstruction: TRACK_B_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseSchema: trackBResponseJsonSchema,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    })

  let response
  try {
    response = await withTimeout(callGemini(), 12000)
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'UPSTREAM_TIMEOUT'
    ) {
      response = await withTimeout(callGemini(), 15000)
    } else {
      throw err
    }
  }

  const rawText = (response.text ?? '').trim()
  if (!rawText) {
    throw Object.assign(new Error('法则编译返回为空，请稍后重试。'), {
      statusCode: 502,
    })
  }
  const parsed = JSON.parse(rawText) as {
    status: 'COMPILED' | 'IMMUTABLE_REJECTED' | 'UNEXPRESSIBLE'
    title?: string
    domain?:
      | 'DOOR_AND_PASSAGE'
      | 'ZONE_ENTRY_RULE'
      | 'SCHEDULE_OVERRIDE'
      | 'PERCEPTION_RADIUS'
      | 'MOVEMENT_MOD'
    effectOp?: LawEffectOpId
    durationSec?: number | null
    triggerDesc?: string
    effectDesc?: string
    dispelDesc?: string
    rejectReason?: string
  }

  if (parsed.status === 'IMMUTABLE_REJECTED') {
    throw Object.assign(
      new Error(
        parsed.rejectReason?.trim() ||
          '此项涉及茶栈核心账目与货权归属，不在栈规牌可改写之列。',
      ),
      { statusCode: 422, code: 'IMMUTABLE_DOMAIN' },
    )
  }

  if (parsed.status !== 'COMPILED' || !parsed.effectOp || !parsed.domain) {
    throw Object.assign(
      new Error(
        parsed.rejectReason?.trim() ||
          '栈规牌未能领会此条规约，请换种贴近门禁通行、巡守日程/感知或区域移动的表述。',
      ),
      { statusCode: 422, code: 'UNEXPRESSIBLE' },
    )
  }

  const op = parsed.effectOp
  const parsedFromText = parseClauseDurationSec(input.rawClause)
  const rawRequested =
    typeof parsed.durationSec === 'number' && parsed.durationSec > 0
      ? Math.round(parsed.durationSec)
      : parsedFromText

  if (op === 'agent_patch_schedule' || isGuardCall(input.rawClause)) {
    try {
      return compileScheduleTemplate(input, rawRequested ?? 15)
    } catch (err) {
      throw Object.assign(new Error(err instanceof Error ? err.message : '无法确定巡守目的地'), {statusCode:422, code:'UNEXPRESSIBLE'})
    }
  }

  const isBridge = op === 'bridge_bell'
  const isGuardOp =
    op === 'agent_perception_mul'
  const isDockOp =
    op === 'zone_silent_steps' ||
    op === 'zone_speed_boost' ||
    op === 'zone_forbid_guard'

  const maxSec = isGuardOp ? GUARD_LAW_MAX_DURATION_SEC : 120
  const defaultSec = isBridge ? null : isDockOp ? 20 : 15
  const clampedDuration =
    rawRequested === null
      ? defaultSec
      : Math.min(maxSec, Math.max(1, rawRequested))

  const normalizedDomain: LawTemplate['domain'] = isBridge
    ? 'ZONE_ENTRY_RULE'
    : op === 'agent_perception_mul'
        ? 'PERCEPTION_RADIUS'
        : op === 'zone_forbid_guard'
          ? 'ZONE_ENTRY_RULE'
          : op === 'zone_silent_steps' || op === 'zone_speed_boost'
            ? 'MOVEMENT_MOD'
            : 'DOOR_AND_PASSAGE'

  const domainLabel = isBridge
    ? '区域边界规则'
    : isGuardOp
      ? '日程与感知域'
      : isDockOp
        ? '区域与移动域'
        : '门禁修饰域'

  const targetSelector: LawTemplate['targetSelector'] = isBridge
    ? { allowedTags: ['bridge', 'zone'], scope: 'ZONE' }
    : isGuardOp
      ? { allowedTags: ['guard', 'agent'], scope: 'ENTITY' }
      : isDockOp
        ? { allowedTags: ['dock', 'corridor', 'zone'], scope: 'ZONE' }
        : { allowedTags: ['door'], scope: 'ENTITY' }

  const defaultTitles: Record<typeof op, string> = {
    door_allow: '临时放行令',
    door_block: '封门禁行令',
    bridge_bell: '短桥迎客铃',

    agent_perception_mul: '巡守蒙蔽令',
    zone_silent_steps: '卸货坪轻步令',
    zone_speed_boost: '卸货坪疾步令',
    zone_forbid_guard: '侧廊禁守令',
  }

  const defaultEffects: Record<typeof op, string> = {
    door_allow: '为{target}赋予临时通行许可，许可期内可由此门入库',
    door_block: '为{target}施加封门修饰器，期间禁止由此门入内',
    bridge_bell: '{target}铜铃清响一声',

    agent_perception_mul: '大幅缩减{target}的视野与听觉范围（最低保留 1 格）',
    zone_silent_steps: '你在{target}内脚步无声，降低巡守听觉察觉风险',
    zone_speed_boost: '你在{target}内移速提升至 1.5 倍',
    zone_forbid_guard: '{target}立下禁步规矩，生效期内巡守须避让侧廊',
  }

  const templateId = isBridge
    ? 'tpl-bridge-bell'
    : `tpl-${op.replaceAll('_', '-')}${clampedDuration && clampedDuration !== defaultSec ? `-${clampedDuration}s` : ''}`

  const candidate: LawTemplate = {
    templateId,
    revision: 1,
    schemaVersion: 1,
    title: parsed.title?.trim().slice(0, 40) || defaultTitles[op],
    domain: normalizedDomain,
    domainLabel,
    targetSelector,
    triggerDesc:
      parsed.triggerDesc?.trim() ||
      (isBridge
        ? '任意角色由桥外迈入短桥区域边界时触发（停留桥内不重复触发）'
        : isDockOp
          ? '对卸货坪与侧廊区域立即生效'
          : '对目标立即生效'),
    effectDesc: parsed.effectDesc?.trim() || defaultEffects[op],
    dispelDesc:
      parsed.dispelDesc?.trim() || '到期自动失效，或随时在右上角法则栏手动解除',
    durationSec: clampedDuration,
    requestedDurationSec: rawRequested,
    effectOps: [
      {
        opId: op,
        opVersion: PRIMITIVE_VERSIONS[op],
      },
    ],
  }

  // Share the exact same strict Zod validator as MockPlatformBridge
  return lawTemplateSchema.parse(candidate)
}

export async function chatNpcWithGemini(
  input: z.infer<typeof npcChatRequestSchema>,
): Promise<string> {
  const ai = createGenAIClient()
  const routes = getModelRoutes()
  const prompt = JSON.stringify({
    agentId: input.agentId,
    beliefSnapshot: input.beliefSnapshot,
    playerUtterance: input.playerUtterance,
  })

  const response = await withTimeout(
    ai.models.generateContent({
      model: routes.FAST_CHAT,
      contents: prompt,
      config: {
        systemInstruction: NPC_CHAT_SYSTEM_PROMPT,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    }),
    10000,
  )

  const reply = (response.text ?? '').trim()
  if (!reply) {
    throw Object.assign(new Error('NPC 对话模型返回为空'), { statusCode: 502 })
  }
  return reply.slice(0, 200)
}

function sendProxyError(res: Response, err: unknown) {
  const status =
    typeof err === 'object' &&
    err !== null &&
    'statusCode' in err &&
    typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 503
  const code =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : status >= 500
        ? 'UPSTREAM_UNAVAILABLE'
        : 'REQUEST_REJECTED'
  const message =
    err instanceof Error ? err.message : '模型服务暂时不可用，请稍后重试。'
  res.status(status).json({ error: message, code })
}

export function createSemanticProxyRouter(): Router {
  const router = Router()

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      liveConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      routes: getModelRoutes(),
    })
  })

  router.post('/track-a', async (req: Request, res: Response) => {
    const parsed = trackARequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({
        error: '轨一请求参数校验失败',
        code: 'INVALID_INPUT',
      })
      return
    }
    try {
      const result = await compileTrackAWithGemini(parsed.data)
      res.json(result)
    } catch (err) {
      sendProxyError(res, err)
    }
  })

  router.post('/track-b', async (req: Request, res: Response) => {
    const parsed = trackBRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({
        error: '轨二法则请求参数校验失败',
        code: 'INVALID_INPUT',
      })
      return
    }
    try {
      const result = await compileTrackBWithGemini(parsed.data)
      res.json(result)
    } catch (err) {
      sendProxyError(res, err)
    }
  })

  router.post('/npc-chat', async (req: Request, res: Response) => {
    const parsed = npcChatRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({
        error: 'NPC 对话请求参数校验失败（只允许注入私有认知快照）',
        code: 'INVALID_INPUT',
      })
      return
    }
    try {
      const reply = await chatNpcWithGemini(parsed.data)
      res.json({ reply })
    } catch (err) {
      sendProxyError(res, err)
    }
  })

  return router
}
