import { z } from 'zod'
import { bindSchedule, describeSchedule, scheduleSchema, type SpatialContext } from './schedule'
import { TRACK_B_TARGETS } from '../content/m1-validation-level/level'
import type { LawQuoteEchoView, LawTemplateView } from '../ui/contracts'

export const MUTABLE_DOMAINS = [
  'DOOR_AND_PASSAGE',
  'ZONE_ENTRY_RULE',
  'MOVEMENT_MOD',
  'LIGHT_AND_VISION',
  'PERCEPTION_RADIUS',
  'SCHEDULE_OVERRIDE',
] as const

export type MutableDomain = (typeof MUTABLE_DOMAINS)[number]

export const IMMUTABLE_DOMAINS = [
  'CORE_FACT_STORE',
  'INVENTORY_OWNERSHIP',
  'DIRECT_WIN_CONDITION',
] as const

export type ImmutableDomain = (typeof IMMUTABLE_DOMAINS)[number]

export const LAW_EFFECT_OP_IDS = [
  'door_allow',
  'door_block',
  'bridge_bell',
  'agent_patch_schedule',
  'agent_perception_mul',
  'zone_silent_steps',
  'zone_speed_boost',
  'zone_forbid_guard',
] as const

export type LawEffectOpId = (typeof LAW_EFFECT_OP_IDS)[number]

export const PRIMITIVE_VERSIONS: Record<LawEffectOpId, number> = {
  door_allow: 1,
  door_block: 1,
  bridge_bell: 1,
  agent_patch_schedule: 1,
  agent_perception_mul: 1,
  zone_silent_steps: 1,
  zone_speed_boost: 1,
  zone_forbid_guard: 1,
}

export const GUARD_LAW_MAX_DURATION_SEC = 20
export const GUARD_LAW_COST_SEALS = 3

export const lawEffectOpSchema = z.object({
  opId: z.enum(LAW_EFFECT_OP_IDS),
  opVersion: z.number().int().min(1),
})

export type LawEffectOp = z.infer<typeof lawEffectOpSchema>

export const lawTemplateSchema = z.object({
  templateId: z.string().min(1),
  revision: z.number().int().min(1),
  schemaVersion: z.number().int().min(1),
  title: z.string().min(1).max(40),
  domain: z.enum(MUTABLE_DOMAINS),
  domainLabel: z.string().min(1),
  targetSelector: z.object({
    allowedTags: z.array(z.string().min(1)).min(1),
    scope: z.enum(['ENTITY', 'ZONE']),
  }),
  triggerDesc: z.string().min(1),
  effectDesc: z.string().min(1),
  dispelDesc: z.string().min(1),
  durationSec: z.number().positive().max(120).nullable(),
  requestedDurationSec: z.number().positive().nullable().optional(),
  effectOps: z.array(lawEffectOpSchema).min(1),
  schedule: scheduleSchema.optional(),
})

// v2 saves can contain an already-running route with no reusable destination.
export const compiledLawSchema = lawTemplateSchema.refine(t =>
  t.effectOps.some(op => op.opId === 'agent_patch_schedule') === Boolean(t.schedule), {
  message: '日程模板缺少有效的调度目的地，请重新起草。',
})

export type LawTemplate = z.infer<typeof lawTemplateSchema>

export function compileScheduleTemplate(input: SpatialContext & {rawClause:string}, seconds:number): LawTemplate {
  const schedule = bindSchedule(input.rawClause, input)
  const durationSec = Math.min(GUARD_LAW_MAX_DURATION_SEC, Math.max(1, seconds))
  const triggerKey = schedule.when.kind === 'IMMEDIATE' ? 'immediate' :
    (schedule.when.voiceOnly ? 'call-' : 'sound-') + schedule.when.zoneId
  return {
    templateId: ['tpl-schedule', schedule.effect.destinationAnchorId, triggerKey, seconds].join('-'),
    revision: 1, schemaVersion: 1, title: '巡守调度令', domain: 'SCHEDULE_OVERRIDE',
    domainLabel: '日程与感知域', targetSelector: { allowedTags: ['guard','agent'], scope:'ENTITY' },
    ...describeSchedule(schedule), dispelDesc:'到期或解除后恢复原有值守日程',
    durationSec, requestedDurationSec:seconds, schedule,
    effectOps:[{opId:'agent_patch_schedule',opVersion:PRIMITIVE_VERSIONS.agent_patch_schedule}],
  }
}
export type LawInstanceStatus = 'ACTIVE' | 'EXPIRED' | 'DISPELLED'

export interface LawInstance {
  scheduleTriggered?: boolean
  instanceId: string
  templateId: string
  templateRevision: number
  boundTargetId: string
  targetName: string
  castRequestId: string
  paidCost: number
  activatedAtTick: number
  expiresAtTick: number | null // null = UNTIL_DISPELLED
  status: LawInstanceStatus
  title: string
  summary: string
}

export interface PendingLawQuote {
  castRequestId: string
  template: LawTemplate
  targetId: string
  targetName: string
  rawClause: string
  reusedTemplate: boolean
  effectiveDurationSec: number | null
  quoteView: LawQuoteEchoView
}

export function getTrackBTargetInfo(targetId: string) {
  return TRACK_B_TARGETS.find((t) => t.id === targetId) ?? null
}

export function isHighValueGuardLaw(template: LawTemplate): boolean {
  return (
    template.domain === 'SCHEDULE_OVERRIDE' ||
    template.domain === 'PERCEPTION_RADIUS' ||
    template.effectOps.some(
      (op) =>
        op.opId === 'agent_patch_schedule' ||
        op.opId === 'agent_perception_mul',
    )
  )
}

// Parse natural-language Chinese duration (supports seconds and minutes, e.g. "1分钟", "半分钟", "20秒")
export function parseClauseDurationSec(clause: string): number | null {
  if (/半\s*分钟/.test(clause)) return 30
  const minNum = clause.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分|min)/i)
  if (minNum) {
    const mins = Number(minNum[1])
    if (Number.isFinite(mins) && mins > 0) return Math.round(mins * 60)
  }
  const zhMin = clause.match(/([一二两三四五六七八九十])\s*分钟/)
  if (zhMin) {
    const map: Record<string, number> = {
      一: 1,
      二: 2,
      两: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      七: 7,
      八: 8,
      九: 9,
      十: 10,
    }
    const mins = map[zhMin[1]]
    if (mins) return mins * 60
  }
  const secNum = clause.match(/(\d+)\s*(?:秒|s|S)/)
  if (secNum) {
    const secs = Number(secNum[1])
    if (Number.isFinite(secs) && secs > 0) return secs
  }
  const zhSec = clause.match(/(十[一二三四五六七八九]?|[二三四五六七八九]十[一二三四五六七八九]?)\s*秒/)
  if (zhSec) {
    const digits: Record<string, number> = {
      一: 1,
      二: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      七: 7,
      八: 8,
      九: 9,
    }
    const token = zhSec[1]
    const [tensStr, onesStr] = token.split('十')
    const tens = tensStr ? (digits[tensStr] ?? 1) : 1
    const ones = onesStr ? (digits[onesStr] ?? 0) : 0
    return tens * 10 + ones
  }
  return null
}

// Authoritative engine duration cap enforcement (e.g. guard laws strictly capped at 20s)
export function enforceLawDurationCap(
  template: LawTemplate,
  requestedDurationSec?: number | null,
): {
  effectiveDurationSec: number | null
  wasCapped: boolean
  requestedSec: number | null
  capSec: number
} {
  const capSec = isHighValueGuardLaw(template) ? GUARD_LAW_MAX_DURATION_SEC : 120
  const rawReq =
    requestedDurationSec ?? template.requestedDurationSec ?? template.durationSec
  if (template.durationSec === null) {
    if (isHighValueGuardLaw(template)) {
      return {
        effectiveDurationSec: GUARD_LAW_MAX_DURATION_SEC,
        wasCapped: true,
        requestedSec: rawReq,
        capSec,
      }
    }
    return {
      effectiveDurationSec: null,
      wasCapped: false,
      requestedSec: null,
      capSec,
    }
  }
  const requested = rawReq ?? template.durationSec
  if (requested > capSec || template.durationSec > capSec) {
    return {
      effectiveDurationSec: capSec,
      wasCapped: true,
      requestedSec: requested,
      capSec,
    }
  }
  return {
    effectiveDurationSec: Math.max(1, Math.round(template.durationSec)),
    wasCapped: false,
    requestedSec: requested,
    capSec,
  }
}

// Natural-language target tolerance:
// Automatically corrects target binding when the clause or compiled template clearly refers
// to another valid Track B target (e.g. mentioning 巡守/守卫 while Door A was selected at the top).
export function resolveEffectiveTargetId(
  template: LawTemplate,
  selectedTargetId: string,
  rawClause: string,
): {
  effectiveTargetId: string
  reboundFromTargetId: string | null
  reboundFromTargetName: string | null
} {
  const selectedInfo = getTrackBTargetInfo(selectedTargetId)
  const selectedMatches = selectedInfo
    ? template.targetSelector.allowedTags.some((tag) =>
        (selectedInfo.tags as readonly string[]).includes(tag),
      )
    : false

  // 1. High-value guard laws ALWAYS bind to 'guard' (even if another target was selected)
  if (isHighValueGuardLaw(template)) {
    return {
      effectiveTargetId: 'guard',
      reboundFromTargetId: selectedTargetId !== 'guard' ? selectedTargetId : null,
      reboundFromTargetName:
        selectedTargetId !== 'guard' ? (selectedInfo?.name ?? selectedTargetId) : null,
    }
  }

  // 2. Dock & corridor zone/movement laws bind to 'dock_corridor'
  if (
    template.effectOps.some(
      (op) =>
        op.opId === 'zone_silent_steps' ||
        op.opId === 'zone_speed_boost' ||
        op.opId === 'zone_forbid_guard',
    )
  ) {
    return {
      effectiveTargetId: 'dock_corridor',
      reboundFromTargetId:
        selectedTargetId !== 'dock_corridor' ? selectedTargetId : null,
      reboundFromTargetName:
        selectedTargetId !== 'dock_corridor'
          ? (selectedInfo?.name ?? selectedTargetId)
          : null,
    }
  }

  // 3. Bridge bell binds to 'bridge'
  if (template.effectOps.some((op) => op.opId === 'bridge_bell')) {
    return {
      effectiveTargetId: 'bridge',
      reboundFromTargetId: selectedTargetId !== 'bridge' ? selectedTargetId : null,
      reboundFromTargetName:
        selectedTargetId !== 'bridge'
          ? (selectedInfo?.name ?? selectedTargetId)
          : null,
    }
  }

  // 4. Door laws: honor explicit door mention in clause or fall back to selected door
  if (template.domain === 'DOOR_AND_PASSAGE') {
    if (/(?:库门\s*B|B\s*门|乙门)/i.test(rawClause) && selectedTargetId !== 'B') {
      return {
        effectiveTargetId: 'B',
        reboundFromTargetId: selectedTargetId,
        reboundFromTargetName: selectedInfo?.name ?? selectedTargetId,
      }
    }
    if (/(?:库门\s*A|A\s*门|甲门)/i.test(rawClause) && selectedTargetId !== 'A') {
      return {
        effectiveTargetId: 'A',
        reboundFromTargetId: selectedTargetId,
        reboundFromTargetName: selectedInfo?.name ?? selectedTargetId,
      }
    }
    if (!selectedMatches) {
      return {
        effectiveTargetId: 'A',
        reboundFromTargetId: selectedTargetId,
        reboundFromTargetName: selectedInfo?.name ?? selectedTargetId,
      }
    }
  }

  return {
    effectiveTargetId: selectedTargetId,
    reboundFromTargetId: null,
    reboundFromTargetName: null,
  }
}

export function validateTemplateTargetBinding(
  template: LawTemplate,
  targetId: string,
): { ok: true; targetName: string } | { ok: false; reason: string } {
  const target = getTrackBTargetInfo(targetId)
  if (!target) {
    return { ok: false, reason: `未找到可刻录法则的目标对象（${targetId}）。` }
  }
  const matchesTag = template.targetSelector.allowedTags.some((tag) =>
    (target.tags as readonly string[]).includes(tag),
  )
  if (!matchesTag) {
    return {
      ok: false,
      reason: `「${template.title}」适用于${template.domainLabel}，不能直接施放于${target.name}。`,
    }
  }
  return { ok: true, targetName: target.name }
}

export function priceLaw(template: LawTemplate, targetId: string): number {
  if (isHighValueGuardLaw(template) || targetId === 'guard') {
    return GUARD_LAW_COST_SEALS // 高收益条款：调离巡守 / 削弱感知 = 3 枚印记
  }
  if (
    targetId === 'bridge' ||
    template.effectOps.some((op) => op.opId === 'bridge_bell')
  ) {
    return 1
  }
  if (
    targetId === 'dock_corridor' ||
    template.domain === 'MOVEMENT_MOD' ||
    template.domain === 'DOOR_AND_PASSAGE'
  ) {
    return 2
  }
  return 2
}

export function buildPriorityNote(
  template: LawTemplate,
  targetHasBlock: boolean,
  reboundFromTargetName?: string | null,
  durationCapNote?: string | null,
): string {
  const notes: string[] = []
  if (reboundFromTargetName) {
    notes.push(
      `目标已按条款内容自动校正（原选「${reboundFromTargetName}」），请确认最终作用对象无误后再落印。`,
    )
  }
  if (durationCapNote) {
    notes.push(durationCapNote)
  }

  if (template.domain === 'DOOR_AND_PASSAGE') {
    const isBlock = template.effectOps.some((o) => o.opId === 'door_block')
    if (isBlock) {
      notes.push(
        '封门修饰器优先级高于临时放行；若该门存在多个封门令，须全部到期或解除后才恢复通行。',
      )
    } else {
      notes.push(
        targetHasBlock
          ? '该目标当前存在生效中的封门令：封锁优先于临时放行，须先解除封门才会生效。'
          : '若后续对该门叠加封门令，封锁修饰器将优先于本条临时通行许可。',
      )
    }
  } else if (template.domain === 'SCHEDULE_OVERRIDE') {
    notes.push(
      '日程改写修饰器优先级高于常规站岗；到期或手动解除后，巡守将自动折返侧廊原岗。',
    )
  } else if (template.domain === 'PERCEPTION_RADIUS') {
    notes.push(
      '感知倍率按修饰器栈乘算生效，最低保留 1 格基础警戒；到期或解除后立即恢复常态感知。',
    )
  } else if (template.effectOps.some((o) => o.opId === 'zone_forbid_guard')) {
    notes.push(
      '区域禁入修饰器会令巡守避让侧廊禁区；到期或手动解除后，巡守恢复原岗位值守。',
    )
  } else if (template.domain === 'MOVEMENT_MOD') {
    notes.push(
      '区域移动与潜行修饰仅在卸货坪与侧廊范围内生效，离开区域或法则到期后自动恢复常态。',
    )
  } else if (template.domain === 'ZONE_ENTRY_RULE') {
    notes.push(
      '边界触发规则：同一角色由区域外迈入时触发一次，停留在区域内不会重复响铃。',
    )
  }

  return notes.join(' ')
}

export function buildQuoteEcho(params: {
  castRequestId: string
  template: LawTemplate
  targetId: string
  targetName: string
  sealsRemaining: number
  targetHasBlock: boolean
  reboundFromTargetName?: string | null
  requestedDurationSec?: number | null
}): { quoteView: LawQuoteEchoView; effectiveDurationSec: number | null } {
  const costSeals = priceLaw(params.template, params.targetId)
  const cap = enforceLawDurationCap(params.template, params.requestedDurationSec)

  const durationCapNote = cap.wasCapped
    ? `高收益栈规单次上限为 ${cap.capSec} 秒，已将所拟${cap.requestedSec ? ` ${cap.requestedSec} 秒` : '长期时长'}截断为 ${cap.capSec} 秒。`
    : null

  const durationDesc =
    cap.effectiveDurationSec === null
      ? '持续生效，直至在右上角法则栏手动解除'
      : cap.wasCapped
        ? `生效 ${cap.effectiveDurationSec} 秒（栈规上限 ${cap.capSec} 秒，已从 ${cap.requestedSec ?? '原设定'} 秒截断；时钟暂停期间不消耗时长）`
        : `生效 ${cap.effectiveDurationSec} 秒（游戏时钟暂停期间不消耗时长）`

  const displayTargetName = params.reboundFromTargetName
    ? `【已自动校正】${params.targetName}（原选：${params.reboundFromTargetName}）`
    : params.targetName

  return {
    effectiveDurationSec: cap.effectiveDurationSec,
    quoteView: {
      castRequestId: params.castRequestId,
      templateTitle: params.template.title,
      targetName: displayTargetName,
      triggerDesc: params.template.schedule ? describeSchedule(params.template.schedule).triggerDesc : params.template.triggerDesc,
      effectDesc: (params.template.schedule ? describeSchedule(params.template.schedule).effectDesc : params.template.effectDesc).replaceAll(
        '{target}',
        params.targetName,
      ),
      durationDesc,
      dispelDesc: params.template.dispelDesc,
      priorityNote: buildPriorityNote(
        params.template,
        params.targetHasBlock,
        params.reboundFromTargetName,
        durationCapNote,
      ),
      costSeals,
      canAfford: params.sealsRemaining >= costSeals,
    },
  }
}

export class TrackBLawTemplateCache {
  private readonly revisions = new Map<string, Readonly<LawTemplate>>()
  private readonly latest = new Map<string, number>()

  private key(templateId: string, revision: number): string {
    return `${templateId}@${revision}`
  }

  register(template: LawTemplate): Readonly<LawTemplate> {
    const parsed = lawTemplateSchema.parse(template)
    const k = this.key(parsed.templateId, parsed.revision)
    const existing = this.revisions.get(k)
    if (existing) {
      return existing
    }
    const frozen = Object.freeze({
      ...parsed,
      targetSelector: Object.freeze({
        ...parsed.targetSelector,
        allowedTags: Object.freeze([...parsed.targetSelector.allowedTags]),
      }),
      effectOps: Object.freeze(
        parsed.effectOps.map((op) => Object.freeze({ ...op })),
      ),
    }) as Readonly<LawTemplate>
    this.revisions.set(k, frozen)
    const prevLatest = this.latest.get(parsed.templateId) ?? 0
    if (parsed.revision >= prevLatest) {
      this.latest.set(parsed.templateId, parsed.revision)
    }
    return frozen
  }

  getLatest(templateId: string): Readonly<LawTemplate> | undefined {
    const rev = this.latest.get(templateId)
    if (rev === undefined) return undefined
    return this.revisions.get(this.key(templateId, rev))
  }

  getSnapshot(
    templateId: string,
    revision: number,
  ): Readonly<LawTemplate> | undefined {
    return this.revisions.get(this.key(templateId, revision))
  }

  listViews(): LawTemplateView[] {
    const out: LawTemplateView[] = []
    for (const [templateId, rev] of this.latest.entries()) {
      const tpl = this.revisions.get(this.key(templateId, rev))
      if (tpl) {
        out.push({
          templateId: tpl.templateId,
          revision: tpl.revision,
          title: tpl.title,
          domainLabel: tpl.domainLabel,
        })
      }
    }
    return out
  }

  exportSnapshots(): LawTemplate[] {
    return [...this.revisions.values()].map((t) => ({
      ...t,
      targetSelector: {
        ...t.targetSelector,
        allowedTags: [...t.targetSelector.allowedTags],
      },
      effectOps: t.effectOps.map((op) => ({ ...op })),
    }))
  }

  clear() {
    this.revisions.clear()
    this.latest.clear()
  }
}
