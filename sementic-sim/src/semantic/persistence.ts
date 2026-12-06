import {
  contentVersion,
  type DepotFacts,
  type Point,
} from '../content/m1-validation-level/level'
import type { CachedSkillEntry } from './cache'
import {
  getTrackBTargetInfo,
  lawTemplateSchema,
  PRIMITIVE_VERSIONS,
  type LawEffectOpId,
  type LawInstance,
  type LawTemplate,
} from './laws'

export const CURRENT_SAVE_SCHEMA_VERSION = 2

export interface SavedSession {
  sessionId: string
  group: 'CONTROL' | 'EXPERIMENTAL'
  round: 1 | 2
  seed: number
}

export interface SavedGuardState {
  mode: 'PATROL' | 'INVESTIGATE_MOVE' | 'INVESTIGATE_STAY' | 'RETURN'
  pos: [number, number]
  facing: [number, number]
  path: Array<[number, number]>
  targetPos: [number, number] | null
  stayUntilTick: number
  moveCooldown: number
  causeEventId: string | null
}

// Authentic v1 legacy save format (used to test v1 -> v2 migration in E05/E06)
export interface SavePayloadV1 {
  saveSchemaVersion: 1
  contentVersion: string
  session: SavedSession
  attempt: number
  tick: number
  position: [number, number]
  facts: DepotFacts
  extraInventory?: string[]
  doorBaseOpen?: Record<string, boolean>
  sealsRemaining: number
  sealsMax: number
  bridgeOccupants?: string[]
  // v1 stored templates & active laws under older field names
  templates: LawTemplate[]
  laws: Array<{
    id: string
    templateId: string
    templateRevision: number
    targetId: string
    targetName: string
    castRequestId: string
    paidCost: number
    activatedAtTick: number
    remainingTicks: number | null // v1 used remainingTicks instead of expiresAtTick
    title: string
    summary: string
  }>
  learnedSkills?: CachedSkillEntry[]
  guardState?: SavedGuardState
}

export interface SavePayloadV2 {
  saveSchemaVersion: 2
  contentVersion: string
  primitiveVersions: Record<LawEffectOpId, number>
  session: SavedSession
  attempt: number
  tick: number
  position: [number, number]
  facts: DepotFacts
  extraInventory: string[]
  doorBaseOpen: Record<string, boolean>
  sealsRemaining: number
  sealsMax: number
  bridgeOccupants: string[]
  templateSnapshots: LawTemplate[]
  activeLawInstances: LawInstance[]
  learnedSkills: CachedSkillEntry[]
  guardState: SavedGuardState
  commands: Array<{ tick: number; key: 'up' | 'down' | 'left' | 'right' | 'use' | 'call' }>
}

export type SaveMigrationStep = (payload: Record<string, unknown>) => Record<string, unknown>

export type MigrationOutcome =
  | {
      ok: true
      migrated: SavePayloadV2
      appliedSteps: string[]
    }
  | {
      ok: false
      error: string
      missingFromVersion?: number
      originalPreserved: true
    }

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export class SaveMigratorRegistry {
  private readonly steps = new Map<number, SaveMigrationStep>()

  constructor(registerDefaults = true) {
    if (registerDefaults) {
      this.register(1, migrateV1ToV2)
    }
  }

  register(fromVersion: number, step: SaveMigrationStep) {
    this.steps.set(fromVersion, step)
  }

  unregister(fromVersion: number) {
    this.steps.delete(fromVersion)
  }

  migrateAndValidate(
    rawSave: unknown,
    targetVersion = CURRENT_SAVE_SCHEMA_VERSION,
  ): MigrationOutcome {
    if (!rawSave || typeof rawSave !== 'object') {
      return {
        ok: false,
        error: '存档数据格式无效，已保留原档未被修改。',
        originalPreserved: true,
      }
    }

    // Work strictly on a deep copy so original save is ALWAYS preserved readable on error
    let working = deepClone(rawSave as Record<string, unknown>)
    const startVer = working.saveSchemaVersion
    if (typeof startVer !== 'number' || !Number.isInteger(startVer) || startVer < 1) {
      return {
        ok: false,
        error: '存档缺少有效的数值型 saveSchemaVersion，已保留原档。',
        originalPreserved: true,
      }
    }

    if (startVer > targetVersion) {
      return {
        ok: false,
        error: `存档版本 v${startVer} 高于当前客户端支持版本 v${targetVersion}，已保留原档。`,
        missingFromVersion: startVer,
        originalPreserved: true,
      }
    }

    const appliedSteps: string[] = []
    let currentVer = startVer

    while (currentVer < targetVersion) {
      const step = this.steps.get(currentVer)
      if (!step) {
        return {
          ok: false,
          error: `缺少从存档版本 v${currentVer} 迁移至 v${currentVer + 1} 的迁移器，已保留原档可读。`,
          missingFromVersion: currentVer,
          originalPreserved: true,
        }
      }
      working = step(working)
      appliedSteps.push(`v${currentVer}->v${currentVer + 1}`)
      currentVer += 1
    }

    const validation = validateSaveV2(working)
    if (!validation.ok) {
      return {
        ok: false,
        error: validation.error,
        originalPreserved: true,
      }
    }

    return {
      ok: true,
      migrated: validation.payload,
      appliedSteps,
    }
  }
}

export function migrateV1ToV2(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const v1 = raw as unknown as SavePayloadV1
  const tick = typeof v1.tick === 'number' ? v1.tick : 0
  const templates = Array.isArray(v1.templates) ? v1.templates : []
  const legacyLaws = Array.isArray(v1.laws) ? v1.laws : []

  const activeLawInstances: LawInstance[] = legacyLaws.map((item) => ({
    instanceId: item.id,
    templateId: item.templateId,
    templateRevision: item.templateRevision,
    boundTargetId: item.targetId,
    targetName: item.targetName,
    castRequestId: item.castRequestId,
    paidCost: item.paidCost,
    activatedAtTick: item.activatedAtTick,
    expiresAtTick:
      item.remainingTicks === null ? null : tick + Math.max(0, item.remainingTicks),
    status: 'ACTIVE',
    title: item.title,
    summary: item.summary,
  }))

  const out: SavePayloadV2 = {
    saveSchemaVersion: 2,
    contentVersion: v1.contentVersion ?? contentVersion,
    primitiveVersions: { ...PRIMITIVE_VERSIONS },
    session: v1.session,
    attempt: v1.attempt ?? 1,
    tick,
    position: v1.position,
    facts: v1.facts,
    extraInventory: Array.isArray(v1.extraInventory) ? [...v1.extraInventory] : [],
    doorBaseOpen: {
      A: Boolean(v1.doorBaseOpen?.A),
      B: Boolean(v1.doorBaseOpen?.B),
    },
    sealsRemaining: v1.sealsRemaining,
    sealsMax: v1.sealsMax,
    bridgeOccupants: Array.isArray(v1.bridgeOccupants)
      ? [...v1.bridgeOccupants]
      : [],
    templateSnapshots: templates,
    activeLawInstances,
    learnedSkills: Array.isArray(v1.learnedSkills) ? [...v1.learnedSkills] : [],
    guardState: v1.guardState ?? {
      mode: 'PATROL',
      pos: [24, 11],
      facing: [0, 1],
      path: [],
      targetPos: null,
      stayUntilTick: 0,
      moveCooldown: 0,
      causeEventId: null,
    },
    commands: [],
  }

  return out as unknown as Record<string, unknown>
}

function validateSaveV2(
  candidate: Record<string, unknown>,
): { ok: true; payload: SavePayloadV2 } | { ok: false; error: string } {
  const save = candidate as unknown as SavePayloadV2
  if (save.saveSchemaVersion !== 2) {
    return { ok: false, error: '迁移后存档版本不是 v2。' }
  }
  if (save.contentVersion !== contentVersion) {
    return {
      ok: false,
      error: `内容包版本不兼容：期望 ${contentVersion}，实际 ${String(save.contentVersion)}。`,
    }
  }
  if (!save.primitiveVersions || typeof save.primitiveVersions !== 'object') {
    return { ok: false, error: '存档缺少原语版本映射 primitiveVersions。' }
  }
  for (const [opId, expectedVer] of Object.entries(PRIMITIVE_VERSIONS)) {
    const actual = save.primitiveVersions[opId as LawEffectOpId]
    if (actual !== expectedVer) {
      return {
        ok: false,
        error: `原语 ${opId} 版本不兼容：期望 v${expectedVer}，实际 v${String(actual)}。`,
      }
    }
  }

  // Validate embedded immutable template snapshots
  const templateIndex = new Map<string, LawTemplate>()
  for (const rawTpl of save.templateSnapshots ?? []) {
    const parsed = lawTemplateSchema.safeParse(rawTpl)
    if (!parsed.success) {
      return {
        ok: false,
        error: `随档法则模板结构校验失败：${parsed.error.issues[0]?.message ?? 'unknown'}`,
      }
    }
    templateIndex.set(
      `${parsed.data.templateId}@${parsed.data.revision}`,
      parsed.data,
    )
  }

  // Validate all active law instances reference existing snapshots & targets
  for (const inst of save.activeLawInstances ?? []) {
    const key = `${inst.templateId}@${inst.templateRevision}`
    if (!templateIndex.has(key)) {
      return {
        ok: false,
        error: `活跃法则实例 ${inst.instanceId} 引用的模板快照 ${key} 缺失。`,
      }
    }
    if (!getTrackBTargetInfo(inst.boundTargetId)) {
      return {
        ok: false,
        error: `活跃法则实例 ${inst.instanceId} 绑定的目标 ${inst.boundTargetId} 不存在。`,
      }
    }
  }

  return { ok: true, payload: save }
}

export function pointToTuple(p: Point): [number, number] {
  return [p[0], p[1]]
}
