import { evidenceIntent, type ActionIntent } from '../semantic/evidence'
import {
  defaultDimensions,
  trackAIdentifyResponseSchema,
  type TrackAIdentifyResponse,
} from '../semantic/actions'
import type { InteractionAuditRecord } from '../semantic/audit'
import type { AgentBeliefSnapshot } from '../semantic/cognition'
import { buildPlaytestExport } from '../semantic/export'
import {
  GUARD_LAW_MAX_DURATION_SEC,
  lawTemplateSchema,
  parseClauseDurationSec,
  PRIMITIVE_VERSIONS,
  type LawTemplate,
} from '../semantic/laws'
import type { SavePayloadV2 } from '../semantic/persistence'
import type { World, WorldEvent } from '../engine/world'

export type Save = {
  current: ReturnType<World['snapshot']>
  v2?: SavePayloadV2
  history: WorldEvent[]
  journal?: ReturnType<World['journalSnapshot']>
  audits?: InteractionAuditRecord[]
  elapsed: number
}

export type ModelInput = { text: string; target: string; itemId: string | null }
export type ModelTransport = (request: ModelInput) => Promise<unknown>

export type TrackAIdentifyInput = {
  text: string
  targetId: string
  targetName: string
  targetTags: readonly string[]
  heldItemId: string | null
}
export type TrackATransport = (request: TrackAIdentifyInput) => Promise<unknown>

export type TrackBCompileInput = {
  rawClause: string
  targetId: string
  targetName: string
  targetTags: readonly string[]
}
export type TrackBTransport = (request: TrackBCompileInput) => Promise<unknown>

export type FastChatNpcInput = {
  agentId: 'guard' | 'clerk'
  playerUtterance: string
  beliefSnapshot: AgentBeliefSnapshot
}
export type FastChatNpcTransport = (request: FastChatNpcInput) => Promise<string>

export class OfflineBridgeError extends Error {
  readonly isOffline = true
  constructor(
    message = '模型服务暂不可达，已冻结新动作与新法则编译；原生交互及已习得技能/模板仍可继续使用，稍后可重试。',
  ) {
    super(message)
    this.name = 'OfflineBridgeError'
  }
}

export interface IPlatformBridge {
  readonly modelCallCount: number
  readonly offlineMode: boolean
  setOffline(offline: boolean): void
  identify(request: ModelInput): Promise<ActionIntent>
  identifyTrackA(request: TrackAIdentifyInput): Promise<TrackAIdentifyResponse>
  compileTrackB(request: TrackBCompileInput): Promise<LawTemplate>
  chatNpc(request: FastChatNpcInput): Promise<string>
  save(data: Save): Promise<void>
  load(): Promise<Save | undefined>
  exportLogs(
    events: WorldEvent[],
    replay: Save['current'],
    auditRecords?: readonly InteractionAuditRecord[],
  ): void
}

export class WebPlatformBridge implements IPlatformBridge {
  private _modelCallCount = 0
  private _offlineMode = false

  constructor(
    private transport: ModelTransport,
    private trackATransport?: TrackATransport,
    private trackBTransport?: TrackBTransport,
    private npcChatTransport?: FastChatNpcTransport,
  ) {}

  get modelCallCount() {
    return this._modelCallCount
  }

  get offlineMode() {
    return this._offlineMode
  }

  setOffline(offline: boolean) {
    this._offlineMode = offline
  }

  async identify(request: ModelInput) {
    if (this._offlineMode) throw new OfflineBridgeError()
    this._modelCallCount += 1
    return evidenceIntent.parse(await this.transport(request))
  }

  async identifyTrackA(
    request: TrackAIdentifyInput,
  ): Promise<TrackAIdentifyResponse> {
    if (this._offlineMode) throw new OfflineBridgeError()
    this._modelCallCount += 1
    if (!this.trackATransport) {
      throw Error('未配置轨一模型传输通道')
    }
    const raw = await this.trackATransport(request)
    return trackAIdentifyResponseSchema.parse(raw)
  }

  async compileTrackB(request: TrackBCompileInput): Promise<LawTemplate> {
    if (this._offlineMode) throw new OfflineBridgeError()
    this._modelCallCount += 1
    if (!this.trackBTransport) {
      throw Error('未配置轨二法则编译通道')
    }
    const raw = await this.trackBTransport(request)
    return lawTemplateSchema.parse(raw)
  }

  async chatNpc(request: FastChatNpcInput): Promise<string> {
    if (this._offlineMode) throw new OfflineBridgeError()
    this._modelCallCount += 1
    if (!this.npcChatTransport) {
      throw Error('未配置 NPC 轻量对话通道')
    }
    const reply = await this.npcChatTransport(request)
    return String(reply).trim()
  }

  private async slot(
    mode: IDBTransactionMode,
    data?: Save,
  ): Promise<Save | undefined> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('qiaobu-m1', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('slots')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      return await new Promise<Save | undefined>((resolve, reject) => {
        const tx = db.transaction('slots', mode)
        const store = tx.objectStore('slots')
        const req = data ? store.put(data, 'manual') : store.get('manual')
        tx.oncomplete = () => resolve(data ? undefined : req.result)
        tx.onabort = () => reject(tx.error ?? Error('存档事务中断'))
      })
    } finally {
      db.close()
    }
  }

  async save(data: Save) {
    await this.slot('readwrite', data)
  }

  load() {
    return this.slot('readonly')
  }

  exportLogs(
    events: WorldEvent[],
    replay: Save['current'],
    auditRecords: readonly InteractionAuditRecord[] = [],
  ) {
    const data = buildPlaytestExport({
      events,
      replaySnapshot: replay,
      auditRecords,
    })
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = `qiaobu-${data.anonymousSessionId}-${data.group.toLowerCase()}.json`
    a.click()
    requestAnimationFrame(() => URL.revokeObjectURL(url))
  }
}

async function postJsonWithTimeout(
  url: string,
  body: unknown,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const payload = (await res.json().catch(() => ({}))) as {
      error?: string
      code?: string
    }
    if (!res.ok) {
      if (
        res.status >= 500 ||
        payload.code === 'UPSTREAM_UNAVAILABLE' ||
        payload.code === 'UPSTREAM_TIMEOUT'
      ) {
        throw new OfflineBridgeError(
          payload.error ||
            '模型服务暂不可达，已冻结新动作与新法则编译；原生交互及缓存动作可继续使用。',
        )
      }
      throw new Error(payload.error || `请求失败（HTTP ${res.status}）`)
    }
    return payload
  } catch (err) {
    if (err instanceof OfflineBridgeError) throw err
    if (
      err instanceof Error &&
      (err.name === 'AbortError' ||
        err.name === 'TypeError' ||
        /fetch|network|timeout|ECONNREFUSED/i.test(err.message))
    ) {
      throw new OfflineBridgeError()
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

// Live server-proxy bridge: routes through /api/semantic/* using server-side Gemini API.
// Shares the EXACT same Zod validators as MockPlatformBridge.
export function createLivePlatformBridge(
  baseUrl = '/api/semantic',
  timeoutMs = 16000,
  fetchImpl: typeof fetch = fetch,
): WebPlatformBridge {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  return new WebPlatformBridge(
    async (input) => {
      const res = (await postJsonWithTimeout(
        `${cleanBase}/track-a`,
        {
          text: input.text,
          targetId: input.target,
          targetName: input.target,
          targetTags: input.target === 'clerk' ? ['npc', 'verifier'] : [],
          heldItemId: input.itemId,
        },
        timeoutMs,
        fetchImpl,
      )) as TrackAIdentifyResponse
      const intent = res.kind === 'INTENT' ? res.intent : res.firstStepIntent
      return {
        actionType: intent.actionType,
        target: intent.bindings.targetEntityId,
        itemId: intent.bindings.itemId ?? null,
      }
    },
    async (input) =>
      postJsonWithTimeout(`${cleanBase}/track-a`, input, timeoutMs, fetchImpl),
    async (input) =>
      postJsonWithTimeout(`${cleanBase}/track-b`, input, timeoutMs, fetchImpl),
    async (input) => {
      const res = (await postJsonWithTimeout(
        `${cleanBase}/npc-chat`,
        input,
        timeoutMs,
        fetchImpl,
      )) as { reply?: string }
      return res.reply ?? ''
    },
  )
}

// Deterministic Mock implementing Stage 1 evidence, Stage 2 Track A 6-dim intents + clarification,
// Stage 3 Track B LawTemplate compilation, and Stage 4 hideable cover + private FAST_CHAT.
export class MockPlatformBridge extends WebPlatformBridge {
  constructor() {
    super(
      async (input) => {
        if (input.target !== 'clerk' || !/出示|提货联|凭证/.test(input.text))
          throw Error('未识别到举证意图')
        return {
          actionType: 'PRESENT_EVIDENCE',
          target: input.target,
          itemId: input.itemId,
        }
      },
      async (input) => {
        const text = input.text.trim()
        const isCompound =
          /(再|然后|顺便|替我|接着).*(拿茶|取茶|进库|开门|交货|走过)/.test(
            text,
          ) || /(引开|吸引).*(再|然后|进库|拿茶|取茶)/.test(text)

        // 1. Knock / Ring resonator intent
        if (/敲|叩|拍|摇|碰|击|叮|弹|弄响|发声/.test(text)) {
          const knockIntent = {
            intentId: `mock-knock-${input.targetId}`,
            actionType: 'KNOCK_RESONATOR' as const,
            displayName: '敲响',
            bindings: {
              targetEntityId: input.targetId,
            },
            dimensions: defaultDimensions(
              `敲响${input.targetName}发出声响`,
              '声响会向周围 6 格扩散，可能引起附近巡守前来查看',
            ),
          }

          if (isCompound) {
            return {
              kind: 'CLARIFY' as const,
              suggestedStepText: `可先敲响眼前的${input.targetName}，后续动作需由你观察动静后亲自操作`,
              firstStepIntent: knockIntent,
            }
          }

          return {
            kind: 'INTENT' as const,
            intent: knockIntent,
          }
        }

        // 2. Hide in cover intent (Stage 4 main-map hideable crate)
        if (/藏|躲|钻进|匿|隐蔽/.test(text)) {
          return {
            kind: 'INTENT' as const,
            intent: {
              intentId: `mock-hide-${input.targetId}`,
              actionType: 'HIDE_IN_COVER' as const,
              displayName: '藏身货箱',
              bindings: {
                targetEntityId: input.targetId,
              },
              dimensions: {
                coreIntent: `藏身于${input.targetName}避开巡守视线`,
                mobilityConstraint: 'LOCKED' as const,
                sensoryOverlay: {
                  visionMode: 'RESTRICTED_SLIT' as const,
                  audioProfile: 'DAMPENED_AMBIENT' as const,
                },
                exposureOrCounterplay: '移动时将现身退出藏身状态',
                ongoingCost: {
                  resourceKey: 'NONE',
                  ratePerSec: 0,
                },
                exitTriggers: ['MOVE_INPUT' as const, 'KEY_E' as const],
              },
            },
          }
        }

        // 3. Present evidence intent
        if (/出示|提货联|凭证|给他看|核验|递给|交联|看联|单据/.test(text)) {
          return {
            kind: 'INTENT' as const,
            intent: {
              intentId: `mock-evidence-${input.targetId}`,
              actionType: 'PRESENT_EVIDENCE' as const,
              displayName: '出示提货联',
              bindings: {
                targetEntityId: input.targetId,
                itemId: input.heldItemId,
              },
              dimensions: defaultDimensions(
                `向${input.targetName}出示手中提货联`,
                '核验员将核查距离、真印与本轮单号',
              ),
            },
          }
        }

        // 4. Bare verbal persuasion (anti-sweet-talk check)
        if (/相信|付过钱|通融|放我进去|说服|求情|放行/.test(text)) {
          return {
            kind: 'INTENT' as const,
            intent: {
              intentId: `mock-persuade-${input.targetId}`,
              actionType: 'PERSUADE_CLAIM' as const,
              displayName: '口头说服',
              bindings: {
                targetEntityId: input.targetId,
                claimKey: 'VERBAL_PASS_CLAIM',
              },
              dimensions: defaultDimensions(
                `尝试口头说服${input.targetName}放行`,
                '无真联凭证时将被茶栈规则拒绝',
              ),
            },
          }
        }

        // Non-spoiler neutral in-world rejection (never hint specific solution verbs)
        throw Error(
          `眼前难以直接这样处置${input.targetName}，可换种做法或留意周遭。`,
        )
      },
      async (input): Promise<LawTemplate> => {
        const clause = input.rawClause.trim()

        // Immutable domain protection (core facts, inventory ownership, direct win)
        if (
          /直接完成|直接通关|直接赢|给我茶包|凭空|偷换真联|篡改账|修改库存|跳过交付/.test(
            clause,
          )
        ) {
          throw Error(
            '此项涉及茶栈核心账目与货权归属，不在栈规牌可改写之列。',
          )
        }

        const parsedSec = parseClauseDurationSec(clause)

        // 1. Dock & corridor: forbid guard entering restricted corridor/dock
        if (
          /(?:禁止|不准|不许|不可|别让).*(?:巡守|守卫|看守).*(?:踏入|进入|走进|靠近|进)|(?:巡守|守卫|看守).*(?:禁止|不准|不得).*(?:踏入|进入|靠近)/.test(
            clause,
          )
        ) {
          const durationSec = Math.min(120, Math.max(1, parsedSec ?? 20))
          return {
            templateId:
              durationSec === 20
                ? 'tpl-zone-forbid-guard'
                : `tpl-zone-forbid-guard-${durationSec}s`,
            revision: 1,
            schemaVersion: 1,
            title:
              durationSec === 20
                ? '侧廊禁守令'
                : `侧廊禁守令（${durationSec}秒）`,
            domain: 'ZONE_ENTRY_RULE',
            domainLabel: '区域与移动域',
            targetSelector: {
              allowedTags: ['dock', 'corridor', 'zone'],
              scope: 'ZONE',
            },
            triggerDesc: '对卸货坪与侧廊立即生效，约束巡守不得踏入侧廊通道',
            effectDesc: '{target}立下禁步规矩，生效期内巡守须避让侧廊通道',
            dispelDesc: '到期自动失效，或随时在右上角法则栏手动解除',
            durationSec,
            requestedDurationSec: parsedSec,
            effectOps: [
              {
                opId: 'zone_forbid_guard',
                opVersion: PRIMITIVE_VERSIONS.zone_forbid_guard,
              },
            ],
          }
        }

        // 2. Guard perception reduction (PERCEPTION_RADIUS -> perceptionMul, max 20s, 3 seals)
        if (
          /(?:巡守|守卫|看守|哨兵|值守)/.test(clause) &&
          /(?:视野|视线|听觉|听力|感知|耳背|眼花|看不见|听不见|缩小|缩减|削弱|降低|变瞎|变聋)/.test(
            clause,
          )
        ) {
          const requested = parsedSec ?? 15
          const capped = Math.min(GUARD_LAW_MAX_DURATION_SEC, Math.max(1, requested))
          return {
            templateId: `tpl-guard-perception-${capped}s`,
            revision: 1,
            schemaVersion: 1,
            title: '巡守蒙蔽令',
            domain: 'PERCEPTION_RADIUS',
            domainLabel: '日程与感知域',
            targetSelector: {
              allowedTags: ['guard', 'agent'],
              scope: 'ENTITY',
            },
            triggerDesc: '对侧廊巡守立即生效，大幅缩减其视野与听觉半径',
            effectDesc:
              '为{target}施加感知削弱修饰器（视野与听觉缩减至约三成五，最低保留 1 格）',
            dispelDesc: '到期自动恢复常态感知，或随时在右上角法则栏手动解除',
            durationSec: capped,
            requestedDurationSec: parsedSec,
            effectOps: [
              {
                opId: 'agent_perception_mul',
                opVersion: PRIMITIVE_VERSIONS.agent_perception_mul,
              },
            ],
          }
        }

        // 3. Guard schedule override (SCHEDULE_OVERRIDE -> agent.patchSchedule, max 20s, 3 seals)
        if (
          (/(?:巡守|守卫|看守|哨兵|值守)/.test(clause) &&
            /(?:离开|离岗|调离|调走|去|休息|歇息|喝茶|换班|走开|避开|凹间|河埠|别守|暂离)/.test(
              clause,
            )) ||
          (input.targetId === 'guard' &&
            /(?:离开|离岗|休息|歇息|喝茶|去|走开|换班)/.test(clause))
        ) {
          const requested = parsedSec ?? 15
          const capped = Math.min(GUARD_LAW_MAX_DURATION_SEC, Math.max(1, requested))
          return {
            templateId: `tpl-guard-schedule-${capped}s`,
            revision: 1,
            schemaVersion: 1,
            title: '巡守暂歇令',
            domain: 'SCHEDULE_OVERRIDE',
            domainLabel: '日程与感知域',
            targetSelector: {
              allowedTags: ['guard', 'agent'],
              scope: 'ENTITY',
            },
            triggerDesc: '对侧廊巡守立即生效，临时改写其值守日程',
            effectDesc: '调离{target}暂往凹间歇息，暂离侧廊值守岗位',
            dispelDesc: '到期或手动解除后，巡守自动折返侧廊原岗',
            durationSec: capped,
            requestedDurationSec: parsedSec,
            effectOps: [
              {
                opId: 'agent_patch_schedule',
                opVersion: PRIMITIVE_VERSIONS.agent_patch_schedule,
              },
            ],
          }
        }

        // 4. Dock & corridor: silent footsteps (MOVEMENT_MOD)
        if (
          /(?:脚步|走动|走路|潜行|无声|静音|悄声|不出声|消音)/.test(clause)
        ) {
          const durationSec = Math.min(120, Math.max(1, parsedSec ?? 20))
          return {
            templateId:
              durationSec === 20
                ? 'tpl-zone-silent-steps'
                : `tpl-zone-silent-steps-${durationSec}s`,
            revision: 1,
            schemaVersion: 1,
            title: '卸货坪轻步令',
            domain: 'MOVEMENT_MOD',
            domainLabel: '区域与移动域',
            targetSelector: {
              allowedTags: ['dock', 'corridor', 'zone'],
              scope: 'ZONE',
            },
            triggerDesc: '当玩家行经卸货坪与侧廊区域时自动生效',
            effectDesc: '你在{target}内脚步无声，降低巡守听觉察觉风险',
            dispelDesc: '到期自动失效，或随时在右上角法则栏手动解除',
            durationSec,
            requestedDurationSec: parsedSec,
            effectOps: [
              {
                opId: 'zone_silent_steps',
                opVersion: PRIMITIVE_VERSIONS.zone_silent_steps,
              },
            ],
          }
        }

        // 5. Dock & corridor: movement speed boost (MOVEMENT_MOD)
        if (/(?:移速|速度|脚步加快|加快|疾行|加速|走得快|跑得快)/.test(clause)) {
          const durationSec = Math.min(120, Math.max(1, parsedSec ?? 20))
          return {
            templateId:
              durationSec === 20
                ? 'tpl-zone-speed-boost'
                : `tpl-zone-speed-boost-${durationSec}s`,
            revision: 1,
            schemaVersion: 1,
            title: '卸货坪疾步令',
            domain: 'MOVEMENT_MOD',
            domainLabel: '区域与移动域',
            targetSelector: {
              allowedTags: ['dock', 'corridor', 'zone'],
              scope: 'ZONE',
            },
            triggerDesc: '当玩家行经卸货坪与侧廊区域时自动生效',
            effectDesc: '你在{target}内移速提升至 1.5 倍，便于快步穿行',
            dispelDesc: '到期自动失效，或随时在右上角法则栏手动解除',
            durationSec,
            requestedDurationSec: parsedSec,
            effectOps: [
              {
                opId: 'zone_speed_boost',
                opVersion: PRIMITIVE_VERSIONS.zone_speed_boost,
              },
            ],
          }
        }

        // 6. Bridge bell zone entry rule
        if (/桥|铃|响|进桥|上桥|迈入|经过/.test(clause)) {
          const durationSec = parsedSec
            ? Math.min(120, Math.max(1, parsedSec))
            : null
          return {
            templateId: 'tpl-bridge-bell',
            revision: 1,
            schemaVersion: 1,
            title: '短桥迎客铃',
            domain: 'ZONE_ENTRY_RULE',
            domainLabel: '区域边界规则',
            targetSelector: {
              allowedTags: ['bridge', 'zone'],
              scope: 'ZONE',
            },
            triggerDesc: '任意角色由桥外迈入短桥区域边界时触发（停留桥内不重复触发）',
            effectDesc: '{target}铜铃清响一声，提醒过客已踏上桥面',
            dispelDesc: '随时可在右上角生效法则栏点击「解除」撤销',
            durationSec,
            requestedDurationSec: parsedSec,
            effectOps: [
              { opId: 'bridge_bell', opVersion: PRIMITIVE_VERSIONS.bridge_bell },
            ],
          }
        }

        // 7. Door block / seal rule
        if (/封|锁|禁入|禁行|阻挡|拦住|关死|不准进|禁止通行/.test(clause)) {
          const durationSec = Math.min(120, Math.max(1, parsedSec ?? 15))
          return {
            templateId:
              durationSec === 15
                ? 'tpl-door-block'
                : `tpl-door-block-${durationSec}s`,
            revision: 1,
            schemaVersion: 1,
            title: durationSec === 15 ? '封门禁行令' : `封门禁行令（${durationSec}秒）`,
            domain: 'DOOR_AND_PASSAGE',
            domainLabel: '门禁修饰域',
            targetSelector: {
              allowedTags: ['door'],
              scope: 'ENTITY',
            },
            triggerDesc: '对所选库门立即生效，持续拦截入库通行',
            effectDesc: '为{target}施加封门修饰器，期间禁止由此门入内',
            dispelDesc: '到期自动失效，或随时在右上角法则栏手动解除',
            durationSec,
            requestedDurationSec: parsedSec,
            effectOps: [
              { opId: 'door_block', opVersion: PRIMITIVE_VERSIONS.door_block },
            ],
          }
        }

        // 8. Door temporary passage allow rule
        if (/准|允许|放行|通行|入内|开门|抬闩|免联/.test(clause)) {
          const durationSec = Math.min(120, Math.max(1, parsedSec ?? 15))
          return {
            templateId:
              durationSec === 15
                ? 'tpl-door-allow'
                : `tpl-door-allow-${durationSec}s`,
            revision: 1,
            schemaVersion: 1,
            title: durationSec === 15 ? '临时放行令' : `临时放行令（${durationSec}秒）`,
            domain: 'DOOR_AND_PASSAGE',
            domainLabel: '门禁修饰域',
            targetSelector: {
              allowedTags: ['door'],
              scope: 'ENTITY',
            },
            triggerDesc: '对所选库门立即生效，赋予临时通行许可',
            effectDesc: '为{target}抬闩放行，许可期内可由此门入库取茶',
            dispelDesc: '到期自动失效，或随时在右上角法则栏手动解除',
            durationSec,
            requestedDurationSec: parsedSec,
            effectOps: [
              { opId: 'door_allow', opVersion: PRIMITIVE_VERSIONS.door_allow },
            ],
          }
        }

        throw Error(
          '栈规牌未能领会此条规约，请换种贴近门禁通行、巡守日程/感知或区域移动的表述。',
        )
      },
      async (input) => {
        const b = input.beliefSnapshot
        if (b.agentId === 'guard') {
          if (b.witnessedPlayerKnock) {
            return '我方才亲眼瞧见你在旁弄出声响，侧廊重地请勿生事。'
          }
          if (b.heardStimuli.length > 0) {
            const last = b.heardStimuli[b.heardStimuli.length - 1]
            return `方才（${last.pos[0]},${last.pos[1]}）方向传出响动，我得留神查探一番。`
          }
          return '侧廊值守一切安稳，请勿靠近货库后道。'
        }
        if (b.heardStimuli.length > 0) {
          return '隐约听见响动，但正门仍须凭本单真联核验抬闩。'
        }
        return '我在单据台值守，后厢事务并不知晓，请出示本单提货联。'
      },
    )
  }
}
