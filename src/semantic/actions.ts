import { z } from 'zod'
import type { Point } from '../content/m1-validation-level/level'

// Six-dimensional action schema strictly validated via Zod (v2.3 spec)
export const actionDimensionsSchema = z.strictObject({
  coreIntent: z.string().min(1),
  mobilityConstraint: z.enum(['FREE', 'LOCKED', 'SLOWED', 'BOOSTED']),
  sensoryOverlay: z.strictObject({
    visionMode: z.enum([
      'NONE',
      'RESTRICTED_SLIT',
      'VIGNETTE_FOCUS',
      'DARK_LANTERN',
    ]),
    audioProfile: z.enum(['NONE', 'DAMPENED_AMBIENT', 'HEARTBEAT_FOCUS']),
  }),
  exposureOrCounterplay: z.string().min(1),
  ongoingCost: z.strictObject({
    resourceKey: z.string().min(1),
    ratePerSec: z.number().min(0),
  }),
  exitTriggers: z
    .array(
      z.enum(['KEY_SPACE', 'KEY_E', 'MOVE_INPUT', 'EXPOSED', 'DURATION_END']),
    )
    .min(1),
})

export const trackAActionIntentSchema = z.strictObject({
  intentId: z.string().min(1),
  actionType: z.enum([
    'PRESENT_EVIDENCE',
    'KNOCK_RESONATOR',
    'PERSUADE_CLAIM',
    'HIDE_IN_COVER',
  ]),
  displayName: z.string().min(1),
  bindings: z.strictObject({
    targetEntityId: z.string().min(1),
    targetPos: z.tuple([z.number(), z.number()]).optional(),
    itemId: z.string().nullable().optional(),
    claimKey: z.string().optional(),
  }),
  dimensions: actionDimensionsSchema,
})

export type TrackAActionIntent = z.infer<typeof trackAActionIntentSchema>

export const trackAIdentifyResponseSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('INTENT'),
    intent: trackAActionIntentSchema,
  }),
  z.strictObject({
    kind: z.literal('CLARIFY'),
    suggestedStepText: z.string().min(1),
    firstStepIntent: trackAActionIntentSchema,
  }),
])

export type TrackAIdentifyResponse = z.infer<
  typeof trackAIdentifyResponseSchema
>

export type CompositeL1Op =
  | {
      op: 'liftLatch'
      door: string
      durationTicks: number
    }
  | {
      op: 'emitStimulus'
      channel: 'SOUND'
      targetId: string
      pos: Point
      radius: number
      synthPreset: 'ceramic_knock' | 'bronze_bell'
    }
  | {
      op: 'enterConcealment'
      targetId: string
    }

export interface WorldCheckContext {
  actorPos: Point
  targetId: string
  targetPos: Point | null
  targetTags: readonly string[]
  distance: number
  // Evidence fields (static authoritative facts from engine FactStore)
  heldReceiptId: string | null
  receiptAuthentic: boolean
  receiptSerial: string | null
  expectedSerial: string
  receiptLot: number | null
  targetLot: number
  door: string
}

export interface CheckResult {
  passed: boolean
  reason: string
}

export interface TrackAActionRuleSpec {
  actionType: TrackAActionIntent['actionType']
  ruleVersion: number
  cacheableTag: string | null
  defaultDisplayName: string
  mandatoryChecks: ReadonlyArray<{
    checkId: string
    description: string
    evaluate: (
      ctx: WorldCheckContext,
      intent: TrackAActionIntent,
    ) => CheckResult
  }>
  resolveToOps: (
    ctx: WorldCheckContext,
    intent: TrackAActionIntent,
  ) => CompositeL1Op[]
}

export type AdjudicationOutcome =
  | {
      ok: true
      ruleVersion: number
      cacheableTag: string | null
      operations: CompositeL1Op[]
    }
  | {
      ok: false
      checkId: string
      reason: string
    }

export class ActionRuleRegistry {
  private readonly specs = new Map<string, TrackAActionRuleSpec>()

  register(spec: TrackAActionRuleSpec) {
    this.specs.set(spec.actionType, spec)
  }

  get(actionType: string): TrackAActionRuleSpec | undefined {
    return this.specs.get(actionType)
  }

  has(actionType: string): boolean {
    return this.specs.has(actionType)
  }

  list(): TrackAActionRuleSpec[] {
    return [...this.specs.values()]
  }
}

export function createDefaultActionRegistry(): ActionRuleRegistry {
  const registry = new ActionRuleRegistry()

  // 1. PRESENT_EVIDENCE: engine-owned mandatory checks (cannot be omitted by LLM)
  registry.register({
    actionType: 'PRESENT_EVIDENCE',
    ruleVersion: 1,
    cacheableTag: null,
    defaultDisplayName: '出示提货联',
    mandatoryChecks: [
      {
        checkId: 'CHECK_TARGET',
        description: '目标必须为柜台核验员',
        evaluate: (ctx) => ({
          passed: ctx.targetTags.includes('verifier'),
          reason: '只有柜台核验员负责查验提货联。',
        }),
      },
      {
        checkId: 'CHECK_DISTANCE',
        description: '玩家与核验员距离 <= 2 格',
        evaluate: (ctx) => ({
          passed: ctx.distance <= 2,
          reason: '请走到核验员身旁两格内再出示。',
        }),
      },
      {
        checkId: 'CHECK_OWNERSHIP',
        description: '背包中真实持有提货联且与意图一致',
        evaluate: (ctx, intent) => {
          const itemId = intent.bindings.itemId ?? ctx.heldReceiptId
          return {
            passed: Boolean(
              ctx.heldReceiptId && itemId && itemId === ctx.heldReceiptId,
            ),
            reason: '手中没有这张提货联，请先到单据台取联。',
          }
        },
      },
      {
        checkId: 'CHECK_AUTHENTICITY',
        description: '提货联必须带有茶栈真印',
        evaluate: (ctx) => ({
          passed: ctx.receiptAuthentic,
          reason: '这张联没有茶栈的印记，无法核验放行。',
        }),
      },
      {
        checkId: 'CHECK_FACT_MATCH',
        description: '单号与本轮委托账目强匹配',
        evaluate: (ctx) => ({
          passed: ctx.receiptSerial === ctx.expectedSerial,
          reason: `是真联，但单号（${ctx.receiptSerial ?? '空'}）与本轮委托（${ctx.expectedSerial}）不符。`,
        }),
      },
      {
        checkId: 'CHECK_COMMISSION',
        description: '提货联登记货批与本轮目标一致',
        evaluate: (ctx) => ({
          passed: ctx.receiptLot === ctx.targetLot,
          reason: '这张联登记的是另一批货，不能开本轮库门。',
        }),
      },
    ],
    resolveToOps: (ctx) => [
      {
        op: 'liftLatch',
        door: ctx.door,
        durationTicks: 150,
      },
    ],
  })

  // 2. KNOCK_RESONATOR: emits acoustic stimulus; never hardcodes guard movement
  registry.register({
    actionType: 'KNOCK_RESONATOR',
    ruleVersion: 1,
    cacheableTag: 'resonator',
    defaultDisplayName: '敲响',
    mandatoryChecks: [
      {
        checkId: 'CHECK_TARGET_EXISTS',
        description: '目标物件必须存在且可定位',
        evaluate: (ctx) => ({
          passed: ctx.targetPos !== null,
          reason: '目标物件不在当前场景中。',
        }),
      },
      {
        checkId: 'CHECK_DISTANCE',
        description: '玩家必须可触及目标（距离 <= 2 格）',
        evaluate: (ctx) => ({
          passed: ctx.distance <= 2,
          reason: '距离太远，需走到物件两格内才能敲响。',
        }),
      },
      {
        checkId: 'CHECK_RESONATOR_TAG',
        description: '目标必须具备响器（resonator）物理标签',
        evaluate: (ctx) => ({
          passed: ctx.targetTags.includes('resonator'),
          reason: '该物件不能发出清脆响声，无法作为声源使用。',
        }),
      },
    ],
    resolveToOps: (ctx) => [
      {
        op: 'emitStimulus',
        channel: 'SOUND',
        targetId: ctx.targetId,
        pos: ctx.targetPos!,
        radius: 6,
        synthPreset: ctx.targetTags.includes('metal')
          ? 'bronze_bell'
          : 'ceramic_knock',
      },
    ],
  })

  // 3. PERSUADE_CLAIM: anti-sweet-talk rule; bare verbal claims rejected without proof
  registry.register({
    actionType: 'PERSUADE_CLAIM',
    ruleVersion: 1,
    cacheableTag: null,
    defaultDisplayName: '口头说服',
    mandatoryChecks: [
      {
        checkId: 'CHECK_DISTANCE',
        description: '需在对话距离内（<= 2 格）',
        evaluate: (ctx) => ({
          passed: ctx.distance <= 2,
          reason: '离得太远，对方听不清你在说什么。',
        }),
      },
      {
        checkId: 'CHECK_REQUIRED_PROOF',
        description: '茶栈凭真联放行，不能仅凭口头说辞绕过核验',
        evaluate: () => ({
          passed: false,
          reason: '茶栈规矩只认本单真联，仅凭口头说明不能放行。',
        }),
      },
    ],
    resolveToOps: () => [],
  })

  // 4. HIDE_IN_COVER: mounts L1 actor.enterConcealment primitive on hideable containers
  registry.register({
    actionType: 'HIDE_IN_COVER',
    ruleVersion: 1,
    cacheableTag: 'hideable',
    defaultDisplayName: '藏身货箱',
    mandatoryChecks: [
      {
        checkId: 'CHECK_TARGET_EXISTS',
        description: '藏身目标必须存在于场景中',
        evaluate: (ctx) => ({
          passed: ctx.targetPos !== null,
          reason: '目标物件不在当前场景中。',
        }),
      },
      {
        checkId: 'CHECK_DISTANCE',
        description: '玩家必须走近藏身目标（距离 <= 2 格）',
        evaluate: (ctx) => ({
          passed: ctx.distance <= 2,
          reason: '离得太远，需走到遮蔽物两格内才能藏身。',
        }),
      },
      {
        checkId: 'CHECK_HIDEABLE_TAG',
        description: '目标必须具备可藏身（hideable）标签',
        evaluate: (ctx) => ({
          passed: ctx.targetTags.includes('hideable'),
          reason: '此处难以容身遮蔽，无法躲藏其中。',
        }),
      },
    ],
    resolveToOps: (ctx) => [
      {
        op: 'enterConcealment',
        targetId: ctx.targetId,
      },
    ],
  })

  return registry
}

export class Adjudicator {
  constructor(private readonly registry: ActionRuleRegistry) {}

  adjudicate(
    ctx: WorldCheckContext,
    rawIntent: unknown,
  ): AdjudicationOutcome {
    const parsed = trackAActionIntentSchema.safeParse(rawIntent)
    if (!parsed.success) {
      return {
        ok: false,
        checkId: 'CHECK_SCHEMA',
        reason: '动作意图结构校验失败，已拦截非法提案。',
      }
    }
    const intent = parsed.data
    const spec = this.registry.get(intent.actionType)
    if (!spec) {
      return {
        ok: false,
        checkId: 'CHECK_UNREGISTERED_ACTION',
        reason: `未注册的动作类型：${intent.actionType}。`,
      }
    }
    for (const check of spec.mandatoryChecks) {
      const result = check.evaluate(ctx, intent)
      if (!result.passed) {
        return {
          ok: false,
          checkId: check.checkId,
          reason: result.reason,
        }
      }
    }
    return {
      ok: true,
      ruleVersion: spec.ruleVersion,
      cacheableTag: spec.cacheableTag,
      operations: spec.resolveToOps(ctx, intent),
    }
  }
}

export function defaultDimensions(
  coreIntent: string,
  exposureOrCounterplay: string,
): TrackAActionIntent['dimensions'] {
  return {
    coreIntent,
    mobilityConstraint: 'FREE',
    sensoryOverlay: {
      visionMode: 'NONE',
      audioProfile: 'NONE',
    },
    exposureOrCounterplay,
    ongoingCost: {
      resourceKey: 'NONE',
      ratePerSec: 0,
    },
    exitTriggers: ['DURATION_END', 'MOVE_INPUT'],
  }
}
