import {
  contentVersion,
  distance,
  doorAt,
  entityDisplayTags,
  entityTags,
  findPath,
  floor,
  GUARD_CONFIG,
  hasLineOfSight,
  initialFacts,
  isInDockOrCorridor,
  isInVisionCone,
  isOnShortBridge,
  isRestrictedCorridor,
  lots,
  receipts,
  spawn,
  stations,
  type Point,
} from '../content/m1-validation-level/level'
import {
  FactStore,
  GameClock,
  ModifierStack,
  RuleScope,
} from '../semantic/state'
import { adjudicate } from '../semantic/evidence'
import {
  Adjudicator,
  createDefaultActionRegistry,
  type TrackAActionIntent,
  type WorldCheckContext,
} from '../semantic/actions'
import { TrackASkillCache } from '../semantic/cache'
import { AgentCognitionStore } from '../semantic/cognition'
import { InteractionAuditLog, toTuple } from '../semantic/audit'
import {
  buildQuoteEcho,
  getTrackBTargetInfo,
  parseClauseDurationSec,
  PRIMITIVE_VERSIONS,
  resolveEffectiveTargetId,
  TrackBLawTemplateCache,
  validateTemplateTargetBinding,
  type LawInstance,
  type LawTemplate,
  type PendingLawQuote,
} from '../semantic/laws'
import {
  CURRENT_SAVE_SCHEMA_VERSION,
  pointToTuple,
  SaveMigratorRegistry,
  type SavePayloadV2,
} from '../semantic/persistence'
import {
  enterConcealment,
  L1PrimitiveFixtureHost,
} from '../semantic/primitives'
import { OfflineBridgeError, type IPlatformBridge } from '../platform/bridge'
import { playPresetSynth, type SynthPresetId } from './audio'
import { anchors, anchorAt, type AnchorId } from '../content/m1-validation-level/anchors'
import { submitDelivery } from './delivery'
import type {
  ActiveLawView,
  LawQuoteEchoView,
  LawTemplateView,
} from '../ui/contracts'

export type Group = 'CONTROL' | 'EXPERIMENTAL'
export interface Session {
  sessionId: string
  group: Group
  round: 1 | 2
  seed: number
}
export type Key = 'up' | 'down' | 'left' | 'right' | 'use' | 'call'
const offsets: Record<Exclude<Key, 'use' | 'call'>, Point> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
}
export type WorldEvent = Session & {
  attemptId: string
  tick: number
  eventId: string
  upstreamEventIds: string[]
  actor: string
  target: string
  source: 'NATIVE' | 'SYSTEM' | 'TRACK_A' | 'TRACK_B'
  type: string
  before: unknown
  after: unknown
}
export type Command = { tick: number; key: Key }
export type RecordedSemanticAction = {
  tick: number
  kind: 'TRACK_A_INTENT'
  rawInput: string
  intent: TrackAActionIntent
}

export type GuardMode =
  | 'PATROL'
  | 'INVESTIGATE_MOVE'
  | 'INVESTIGATE_STAY'
  | 'RETURN'

export interface GuardRuntimeState {
  mode: GuardMode
  pos: Point
  facing: Point
  path: Point[]
  targetPos: Point | null
  stayUntilTick: number
  moveCooldown: number
  causeEventId: string | null
}

export interface ActiveStimulus {
  id: string
  pos: Point
  channel: 'SOUND'
  radius: number
  targetId: string
  synthPreset: SynthPresetId
  emittedAtTick: number
  eventId: string
}

export type TrackAExecutionResult =
  | {
      status: 'EXECUTED'
      message: string
      eventIds: string[]
      cacheHit: boolean
    }
  | {
      status: 'CLARIFY'
      suggestedStepText: string
      firstStepIntent: TrackAActionIntent
    }
  | {
      status: 'REJECTED'
      reason: string
      offline?: boolean
    }
  | {
      status: 'STALE_DISCARDED'
      reason: string
    }

export type LawQuoteResult =
  | {
      ok: true
      quote: LawQuoteEchoView
      reusedTemplate: boolean
    }
  | {
      ok: false
      reason: string
      offline?: boolean
      stale?: boolean
    }

export type LawCommitResult =
  | {
      ok: true
      instance: LawInstance
      idempotentHit: boolean
    }
  | {
      ok: false
      reason: string
    }

export type SaveRestoreResult =
  | {
      ok: true
      world: World
      appliedSteps: string[]
    }
  | {
      ok: false
      error: string
      missingFromVersion?: number
      originalPreserved: true
    }

export class World {
  clock = new GameClock()
  private store = new FactStore(initialFacts)
  get facts() {
    return this.store.values
  }
  modifiers = new ModifierStack()
  position: Point = spawn
  events: WorldEvent[] = []
  commands: Command[] = []
  semanticActions: RecordedSemanticAction[] = []
  message = '船工在河埠等你。'
  private causes: Record<string, string> = {}

  // Stage 2: Semantic kernel & guard perception runtime
  readonly registry = createDefaultActionRegistry()
  readonly adjudicator = new Adjudicator(this.registry)
  readonly skillCache: TrackASkillCache
  readonly cognition = new AgentCognitionStore()
  readonly auditLog = new InteractionAuditLog()

  // Stage 3: Track B laws, seal budget, base door state, bridge zone & RuleScopes
  sealsMax = 4
  sealsRemaining = 4
  isOfflineDegraded = false
  doorBaseOpen: Record<string, boolean> = { A: false, B: false }
  extraInventory: string[] = []
  readonly lawTemplates: TrackBLawTemplateCache
  lawInstances: LawInstance[] = []
  private readonly pendingQuotes = new Map<string, PendingLawQuote>()
  private readonly committedCastReceipts = new Map<string, LawInstance>()
  private readonly ruleScopes = new Map<string, RuleScope>()
  readonly bridgeOccupants = new Set<string>()
  readonly bridgeBellListeners = new Set<string>()
  private soundSchedules = new Map<string, (zone: AnchorId | null, voice: boolean, eventId: string) => void>()
  readonly primitiveHost = new L1PrimitiveFixtureHost()
  private quoteSeq = 0
  private instanceSeq = 0

  guardState: GuardRuntimeState = {
    mode: 'PATROL',
    pos: GUARD_CONFIG.homePost,
    facing: GUARD_CONFIG.homeFacing,
    path: [],
    targetPos: null,
    stayUntilTick: 0,
    moveCooldown: 0,
    causeEventId: null,
  }
  stimuli: ActiveStimulus[] = []
  private stimulusSeq = 0

  constructor(
    readonly session: Session,
    readonly attempt = 1,
    sharedSkillCache?: TrackASkillCache,
    sharedLawTemplates?: TrackBLawTemplateCache,
  ) {
    this.skillCache = sharedSkillCache ?? new TrackASkillCache()
    this.lawTemplates = sharedLawTemplates ?? new TrackBLawTemplateCache()
    this.record(
      'attempt.started',
      'world',
      null,
      { position: spawn, contentVersion, target: this.target },
      [],
      'SYSTEM',
    )
  }

  get target() {
    return this.session.round - 1
  }
  get lot() {
    return lots[this.target]
  }
  isDoorPassable(doorId: string): boolean {
    return this.modifiers.resolveDoorPassable(
      doorId,
      Boolean(this.doorBaseOpen[doorId]),
    )
  }
  get objects(): Record<string, Point> {
    const base = stations(this.session.seed, this.isDoorPassable(this.lot.door))
    return {
      ...base,
      guard: this.guardState.pos,
    }
  }
  get attemptId() {
    return (
      this.session.sessionId + '-' + this.session.round + '-' + this.attempt
    )
  }

  getTags(id: string): readonly string[] {
    return entityTags[id] ?? []
  }

  getDisplayTags(id: string): string[] {
    return [...(entityDisplayTags[id] ?? [])]
  }

  getCachedSkillsFor(targetId: string) {
    return this.skillCache.getSkillsForTarget(this.getTags(targetId))
  }

  getAgentDialogue(agentId: 'guard' | 'clerk'): string {
    return this.cognition.generateDialogue(agentId)
  }

  // FAST_CHAT: strictly injects ONLY target NPC's private AgentBeliefSnapshot (never objective facts)
  async chatWithAgent(
    bridge: IPlatformBridge,
    agentId: 'guard' | 'clerk',
    playerUtterance: string,
  ): Promise<string> {
    try {
      const reply = await bridge.chatNpc({
        agentId,
        playerUtterance,
        beliefSnapshot: this.cognition.getSnapshot(agentId),
      })
      this.isOfflineDegraded = false
      return reply || this.getAgentDialogue(agentId)
    } catch (err) {
      const isOffline =
        err instanceof OfflineBridgeError ||
        (typeof err === 'object' &&
          err !== null &&
          'isOffline' in err &&
          Boolean((err as { isOffline?: boolean }).isOffline))
      if (isOffline) {
        this.isOfflineDegraded = true
      }
      return this.getAgentDialogue(agentId)
    }
  }

  get isPlayerConcealed(): boolean {
    return this.primitiveHost.isConcealed(this.modifiers, 'player')
  }

  getEffectiveGuardVisionRange(): number {
    const mul = this.modifiers.reduceNumeric('guard', 'perceptionMul', 1)
    return Math.max(1, Math.floor(GUARD_CONFIG.visionRange * mul))
  }

  getEffectiveGuardHearingRadius(): number {
    const mul = this.modifiers.reduceNumeric('guard', 'perceptionMul', 1)
    return Math.max(1, Math.floor(GUARD_CONFIG.hearingRadius * mul))
  }

  getPlayerSpeedMultiplier(): number {
    let mul = this.modifiers.reduceNumeric('player', 'moveSpeedMul', 1)
    if (isInDockOrCorridor(this.position)) {
      mul *= this.modifiers.reduceNumeric('dock_corridor', 'moveSpeedMul', 1)
    }
    return mul
  }

  getPlayerFootstepNoiseRadius(baseRadius = 4): number {
    if (
      isInDockOrCorridor(this.position) &&
      this.modifiers.hasBoolean('dock_corridor', 'silentSteps')
    ) {
      return 0
    }
    return this.primitiveHost.getEffectiveFootstepNoiseRadius(
      this.modifiers,
      'player',
      baseRadius,
    )
  }

  private patchGuardSchedule(
    destination: Point,
    untilTick: number,
    causeEventId: string,
  ) {
    const g = this.guardState
    const path = findPath(g.pos, destination)
    g.targetPos = destination
    g.path = path
    g.mode = path.length > 0 ? 'INVESTIGATE_MOVE' : 'INVESTIGATE_STAY'
    g.stayUntilTick = untilTick
    g.moveCooldown = 1
    g.causeEventId = causeEventId
    if (path.length > 0) {
      g.facing = [
        Math.sign(path[0][0] - g.pos[0]),
        Math.sign(path[0][1] - g.pos[1]),
      ]
    }
    this.record(
      'guard.schedule_patched',
      'guard',
      { pos: g.pos },
      { destination, untilTick },
      [causeEventId],
      'TRACK_B',
      'guard',
    )
  }

  private resumeGuardHomePatrolIfUnconstrained() {
    if (
      this.modifiers.hasBoolean('guard', 'scheduleOverride') ||
      this.modifiers.hasBoolean('dock_corridor', 'forbidAgent')
    ) {
      return
    }
    const g = this.guardState
    if (distance(g.pos, GUARD_CONFIG.homePost) === 0) {
      g.mode = 'PATROL'
      g.facing = GUARD_CONFIG.homeFacing
      g.path = []
      g.targetPos = null
      g.causeEventId = null
      return
    }
    const returnPath = findPath(g.pos, GUARD_CONFIG.homePost)
    g.mode = returnPath.length > 0 ? 'RETURN' : 'PATROL'
    g.path = returnPath
    g.targetPos = GUARD_CONFIG.homePost
    g.moveCooldown = 1
  }

  exitConcealment(): boolean {
    const scope = this.ruleScopes.get('conceal-player')
    if (!scope) return false
    scope.dispose()
    this.ruleScopes.delete('conceal-player')
    this.record('actor.unconcealed', 'player', true, false, [], 'SYSTEM')
    return true
  }

  getActiveLawViews(): ActiveLawView[] {
    return this.lawInstances
      .filter((inst) => inst.status === 'ACTIVE')
      .map((inst) => ({
        instanceId: inst.instanceId,
        title: inst.title,
        targetName: inst.targetName,
        remainingSec:
          inst.expiresAtTick === null
            ? null
            : Math.max(0, Math.ceil((inst.expiresAtTick - this.clock.tick) / 10)),
        summary: inst.summary,
      }))
  }

  getSavedTemplateViews(): LawTemplateView[] {
    return this.lawTemplates.listViews()
  }

  addExtraItem(itemId: string) {
    if (!this.extraInventory.includes(itemId)) {
      this.extraInventory.push(itemId)
      this.record('item.acquired', itemId, false, true, [], 'NATIVE')
    }
  }

  private record(
    type: string,
    target: string,
    before: unknown,
    after: unknown,
    parents: string[] = [],
    source: 'NATIVE' | 'SYSTEM' | 'TRACK_A' | 'TRACK_B' = 'NATIVE',
    actor?: string,
  ) {
    const eventId = this.attemptId + ':' + (this.events.length + 1)
    this.events.push({
      ...this.session,
      attemptId: this.attemptId,
      eventId,
      tick: this.clock.tick,
      type,
      target,
      source,
      actor: actor ?? (source === 'SYSTEM' ? 'world' : 'player'),
      upstreamEventIds: parents.filter(Boolean),
      before,
      after,
    })
    return eventId
  }

  private checkBridgeBoundary(actorId: string, newPos: Point) {
    const wasOn = this.bridgeOccupants.has(actorId)
    const isOn = isOnShortBridge(newPos)
    if (!wasOn && isOn) {
      this.bridgeOccupants.add(actorId)
      if (this.bridgeBellListeners.size > 0) {
        for (const listenerInstanceId of this.bridgeBellListeners) {
          playPresetSynth('bridge_bell')
          this.record(
            'zone.bridge_bell.rung',
            'bridge',
            { actorId, wasOnBridge: false },
            { actorId, pos: newPos, listenerInstanceId },
            [listenerInstanceId],
            'TRACK_B',
            actorId,
          )
        }
        this.message = '短桥铜铃清响一声。'
      }
    } else if (wasOn && !isOn) {
      this.bridgeOccupants.delete(actorId)
    }
  }

  private syncEntityBridgeStateSilent(actorId: string, pos: Point) {
    if (isOnShortBridge(pos)) this.bridgeOccupants.add(actorId)
    else this.bridgeOccupants.delete(actorId)
  }

  advance(steps = 1) {
    const targetTick = this.clock.tick + steps
    if (this.clock.paused) return

    while (this.clock.tick < targetTick) {
      // Advance 1 tick at a time so modifier expiration & guard AI stay deterministic
      const nextTick = this.clock.tick + 1
      for (const m of [...this.modifiers.entries].sort(
        (a, b) => a.expiresAt - b.expiresAt,
      )) {
        if (m.expiresAt > nextTick) break
        this.clock.advance(m.expiresAt - this.clock.tick)
        const managedScope = this.ruleScopes.get(m.sourceRuleId)
        if (managedScope) {
          managedScope.dispose()
          this.ruleScopes.delete(m.sourceRuleId)
          const inst = this.lawInstances.find(
            (x) => x.instanceId === m.sourceRuleId && x.status === 'ACTIVE',
          )
          if (inst) {
            inst.status = 'EXPIRED'
            this.record(
              'law.expired',
              inst.boundTargetId,
              inst,
              null,
              [inst.instanceId],
              'SYSTEM',
            )
          }
        } else {
          new RuleScope(m.sourceRuleId, this.modifiers).dispose()
          this.record('permit.expired', m.target, m, null, [m.cause], 'SYSTEM')
        }
      }

      if (this.clock.tick < nextTick) {
        this.clock.advance(nextTick - this.clock.tick)
      }

      // Expire timed non-modifier law instances (e.g. timed zone listeners)
      for (const inst of this.lawInstances) {
        if (
          inst.status === 'ACTIVE' &&
          inst.expiresAtTick !== null &&
          inst.expiresAtTick <= this.clock.tick
        ) {
          inst.status = 'EXPIRED'
          const scope = this.ruleScopes.get(inst.instanceId)
          if (scope) {
            scope.dispose()
            this.ruleScopes.delete(inst.instanceId)
          }
          this.record(
            'law.expired',
            inst.boundTargetId,
            inst,
            null,
            [inst.instanceId],
            'SYSTEM',
          )
        }
      }

      this.stepGuardAI()
      // Expire visual sound ripples after 3 seconds (30 ticks)
      if (this.stimuli.length > 0) {
        this.stimuli = this.stimuli.filter(
          (s) => this.clock.tick - s.emittedAtTick <= 30,
        )
      }
    }
  }

  // Track B: Mount an active LawInstance into RuleScope + ModifierStack / zone listeners
  private mountLawInstance(
    instance: LawInstance,
    template: Readonly<LawTemplate>,
    restoring = false,
  ) {
    // Ensure idempotent mounting: dispose stale scope with same instanceId if any
    const existingScope = this.ruleScopes.get(instance.instanceId)
    if (existingScope) {
      existingScope.dispose()
      this.ruleScopes.delete(instance.instanceId)
    }

    const scope = new RuleScope(instance.instanceId, this.modifiers)
    this.ruleScopes.set(instance.instanceId, scope)

    for (const op of template.effectOps) {
      if (op.opId === 'door_block' || op.opId === 'door_allow') {
        this.modifiers.entries.push({
          sourceRuleId: instance.instanceId,
          target: instance.boundTargetId,
          expiresAt: instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
          cause: instance.instanceId,
          kind: op.opId === 'door_block' ? 'block' : 'allow',
          value: true,
        })
      } else if (op.opId === 'bridge_bell') {
        this.bridgeBellListeners.add(instance.instanceId)
        scope.addCleanup(() => {
          this.bridgeBellListeners.delete(instance.instanceId)
        })
      } else if (op.opId === 'agent_patch_schedule') {
        const schedule = template.schedule
        const activate = (cause: string, resume = false) => {
          instance.scheduleTriggered = true
          this.soundSchedules.delete(instance.instanceId)
          const expiresAt = instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER
          this.modifiers.entries.push({sourceRuleId:instance.instanceId, target:'guard', expiresAt,
            cause, kind:'scheduleOverride', value:true})
          if (!resume && schedule) this.patchGuardSchedule(anchors[schedule.effect.destinationAnchorId].point, expiresAt, cause)
          scope.addCleanup(() => this.resumeGuardHomePatrolIfUnconstrained())
        }
        const trigger = schedule?.when
        if (!trigger || trigger.kind === 'IMMEDIATE' || instance.scheduleTriggered) {
          activate(instance.instanceId, restoring)
        } else {
          this.soundSchedules.set(instance.instanceId, (zone, voice, eventId) => {
            if (zone === trigger.zoneId && (!trigger.voiceOnly || voice)) activate(eventId)
          })
          scope.addCleanup(() => { this.soundSchedules.delete(instance.instanceId) })
        }
      } else if (op.opId === 'agent_perception_mul') {
        this.modifiers.entries.push({
          sourceRuleId: instance.instanceId,
          target: 'guard',
          expiresAt: instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
          cause: instance.instanceId,
          kind: 'perceptionMul',
          value: 0.35,
        })
      } else if (op.opId === 'zone_silent_steps') {
        this.modifiers.entries.push({
          sourceRuleId: instance.instanceId,
          target: 'dock_corridor',
          expiresAt: instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
          cause: instance.instanceId,
          kind: 'silentSteps',
          value: true,
        })
      } else if (op.opId === 'zone_speed_boost') {
        this.modifiers.entries.push({
          sourceRuleId: instance.instanceId,
          target: 'dock_corridor',
          expiresAt: instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
          cause: instance.instanceId,
          kind: 'moveSpeedMul',
          value: 1.5,
        })
      } else if (op.opId === 'zone_forbid_guard') {
        this.modifiers.entries.push({
          sourceRuleId: instance.instanceId,
          target: 'dock_corridor',
          expiresAt: instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
          cause: instance.instanceId,
          kind: 'forbidAgent',
          value: true,
        })
        if (isRestrictedCorridor(this.guardState.pos)) {
          this.patchGuardSchedule(
            GUARD_CONFIG.evacuationPoint,
            instance.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
            instance.instanceId,
          )
        }
        scope.addCleanup(() => {
          this.resumeGuardHomePatrolIfUnconstrained()
        })
      }
    }
  }

  private createPendingQuote(
    template: Readonly<LawTemplate>,
    targetId: string,
    rawClause: string,
    reusedTemplate: boolean,
  ): LawQuoteResult {
    if (!template.schedule && template.effectOps.some(op => op.opId === 'agent_patch_schedule')) {
      return {ok:false, reason:'旧日程模板没有保存目的地，请重新起草。'}
    }
    const resolution = reusedTemplate
      ? {
          effectiveTargetId: targetId,
          reboundFromTargetId: null,
          reboundFromTargetName: null,
        }
      : resolveEffectiveTargetId(template, targetId, rawClause)

    const effectiveTargetId = resolution.effectiveTargetId
    const binding = validateTemplateTargetBinding(template, effectiveTargetId)
    if (!binding.ok) {
      return { ok: false, reason: binding.reason }
    }

    const requestedDurationSec =
      template.requestedDurationSec ??
      (reusedTemplate ? null : parseClauseDurationSec(rawClause))

    this.quoteSeq += 1
    const castRequestId = `cast-${this.attemptId}-${this.quoteSeq}`
    const { quoteView, effectiveDurationSec } = buildQuoteEcho({
      castRequestId,
      template,
      targetId: effectiveTargetId,
      targetName: binding.targetName,
      sealsRemaining: this.sealsRemaining,
      targetHasBlock: this.modifiers.hasBlock(effectiveTargetId),
      reboundFromTargetName: resolution.reboundFromTargetName,
      requestedDurationSec,
    })

    this.pendingQuotes.set(castRequestId, {
      castRequestId,
      template,
      targetId: effectiveTargetId,
      targetName: binding.targetName,
      rawClause,
      reusedTemplate,
      effectiveDurationSec,
      quoteView,
    })

    return { ok: true, quote: quoteView, reusedTemplate }
  }

  // Track B: Compile new law clause via model bridge -> register immutable template -> quote for target
  async draftLaw(
    bridge: IPlatformBridge,
    rawClause: string,
    targetId: string,
    options?: { isStale?: () => boolean; triggerZoneId?: AnchorId | null },
  ): Promise<LawQuoteResult> {
    const startMs = Date.now()
    const targetInfo = getTrackBTargetInfo(targetId)
    if (!targetInfo) {
      return { ok: false, reason: `未找到目标对象（${targetId}）。` }
    }

    try {
      const compiled = await bridge.compileTrackB({
        playerCurrentAnchorId: anchorAt(this.position),
        triggerZoneId: options?.triggerZoneId ?? (targetId === 'bridge' ? 'short_bridge' : null),
        rawClause,
        targetId,
        targetName: targetInfo.name,
        targetTags: targetInfo.tags,
      })

      if (options?.isStale?.()) {
        return {
          ok: false,
          stale: true,
          reason: '目标已切换，已丢弃过期法则编译结果。',
        }
      }

      this.isOfflineDegraded = false
      const registered = this.lawTemplates.register(compiled)
      const quoteRes = this.createPendingQuote(
        registered,
        targetId,
        rawClause,
        false,
      )

      this.auditLog.append({
        tick: this.clock.tick,
        sessionId: this.session.sessionId,
        attemptId: this.attemptId,
        levelId: contentVersion,
        groupTag: this.session.group,
        track: 'TRACK_B_LAW',
        rawPlayerInput: rawClause,
        sceneContextSnapshot: this.buildSceneSnapshot(targetId),
        compiledOutput: registered,
        cacheHit: false,
        modelCalls: 1,
        latencyMs: Date.now() - startMs,
        executionStatus: quoteRes.ok
          ? 'CLARIFICATION_PENDING'
          : 'ADJUDICATION_REJECTED',
        reason: quoteRes.ok ? '已生成法则白话回显报价' : quoteRes.reason,
        actualWorldDiff: [],
        eventIds: [],
      })

      return quoteRes
    } catch (err) {
      if (options?.isStale?.()) {
        return {
          ok: false,
          stale: true,
          reason: '目标已切换，已丢弃过期法则请求。',
        }
      }
      const isOffline =
        err instanceof OfflineBridgeError ||
        (typeof err === 'object' &&
          err !== null &&
          'isOffline' in err &&
          Boolean((err as { isOffline?: boolean }).isOffline))
      if (isOffline) {
        this.isOfflineDegraded = true
      }
      const reason = err instanceof Error ? err.message : String(err)
      this.auditLog.append({
        tick: this.clock.tick,
        sessionId: this.session.sessionId,
        attemptId: this.attemptId,
        levelId: contentVersion,
        groupTag: this.session.group,
        track: 'TRACK_B_LAW',
        rawPlayerInput: rawClause,
        sceneContextSnapshot: this.buildSceneSnapshot(targetId),
        compiledOutput: null,
        cacheHit: false,
        modelCalls: isOffline ? 0 : 1,
        latencyMs: Date.now() - startMs,
        executionStatus: 'UNEXPRESSIBLE',
        reason,
        actualWorldDiff: [],
        eventIds: [],
      })
      return { ok: false, reason, offline: isOffline }
    }
  }

  // Track B: Reuse existing immutable LawTemplate on a new target with 0 model calls (still re-quotes & confirms!)
  selectLawTemplate(templateId: string, targetId: string): LawQuoteResult {
    const tpl = this.lawTemplates.getLatest(templateId)
    if (!tpl) {
      return { ok: false, reason: '未找到对应的已习得法则模板。' }
    }
    return this.createPendingQuote(
      tpl,
      targetId,
      `[模板复用] ${tpl.title}`,
      true,
    )
  }

  // Track B: Atomic idempotent confirmation using stable castRequestId
  confirmLawCast(castRequestId: string): LawCommitResult {
    const existing = this.committedCastReceipts.get(castRequestId)
    if (existing) {
      return { ok: true, instance: existing, idempotentHit: true }
    }

    const pending = this.pendingQuotes.get(castRequestId)
    if (!pending) {
      return { ok: false, reason: '该法则报价已取消或过期，请重新选择目标。' }
    }

    const cost = pending.quoteView.costSeals
    if (this.sealsRemaining < cost) {
      this.auditLog.append({
        tick: this.clock.tick,
        sessionId: this.session.sessionId,
        attemptId: this.attemptId,
        levelId: contentVersion,
        groupTag: this.session.group,
        track: 'TRACK_B_LAW',
        rawPlayerInput: pending.rawClause,
        sceneContextSnapshot: this.buildSceneSnapshot(pending.targetId),
        compiledOutput: pending.quoteView,
        cacheHit: pending.reusedTemplate,
        modelCalls: 0,
        latencyMs: 0,
        executionStatus: 'ADJUDICATION_REJECTED',
        reason: '剩余印记不足，未扣费',
        actualWorldDiff: [],
        eventIds: [],
      })
      return {
        ok: false,
        reason: `印记不足（需 ${cost} 枚，剩余 ${this.sealsRemaining} 枚），未扣除任何印记。`,
      }
    }

    // Atomic commit: deduct seals -> create LawInstance -> store receipt -> mount RuleScope
    const beforeSeals = this.sealsRemaining
    this.sealsRemaining -= cost
    this.pendingQuotes.delete(castRequestId)

    this.instanceSeq += 1
    const instanceId = `law-${this.attemptId}-${this.instanceSeq}`
    const expiresAtTick =
      pending.effectiveDurationSec === null
        ? null
        : this.clock.tick + Math.round(pending.effectiveDurationSec * 10)

    const instance: LawInstance = {
      instanceId,
      templateId: pending.template.templateId,
      templateRevision: pending.template.revision,
      boundTargetId: pending.targetId,
      targetName: pending.targetName,
      castRequestId,
      paidCost: cost,
      activatedAtTick: this.clock.tick,
      expiresAtTick,
      status: 'ACTIVE',
      title: pending.template.title,
      summary: pending.quoteView.effectDesc,
    }

    this.committedCastReceipts.set(castRequestId, instance)
    this.lawInstances.push(instance)
    this.mountLawInstance(instance, pending.template)

    const evId = this.record(
      'law.cast',
      pending.targetId,
      { sealsRemaining: beforeSeals },
      {
        sealsRemaining: this.sealsRemaining,
        instanceId,
        templateId: instance.templateId,
        templateRevision: instance.templateRevision,
        castRequestId,
        paidCost: cost,
      },
      [],
      'TRACK_B',
    )

    this.message = `已落印「${instance.title}」于${instance.targetName}（消耗 ${cost} 枚印记）。`

    this.auditLog.append({
      tick: this.clock.tick,
      sessionId: this.session.sessionId,
      attemptId: this.attemptId,
      levelId: contentVersion,
      groupTag: this.session.group,
      track: 'TRACK_B_LAW',
      rawPlayerInput: pending.rawClause,
      sceneContextSnapshot: this.buildSceneSnapshot(pending.targetId),
      compiledOutput: pending.quoteView,
      cacheHit: pending.reusedTemplate,
      modelCalls: 0,
      latencyMs: 0,
      executionStatus: 'EXECUTED',
      reason: this.message,
      actualWorldDiff: [
        `seals:${beforeSeals}->${this.sealsRemaining}`,
        `law:${instanceId}:${pending.targetId}`,
      ],
      eventIds: [evId],
    })

    return { ok: true, instance, idempotentHit: false }
  }

  cancelLawQuote(castRequestId: string) {
    const pending = this.pendingQuotes.get(castRequestId)
    if (!pending) return
    this.pendingQuotes.delete(castRequestId)
    this.auditLog.append({
      tick: this.clock.tick,
      sessionId: this.session.sessionId,
      attemptId: this.attemptId,
      levelId: contentVersion,
      groupTag: this.session.group,
      track: 'TRACK_B_LAW',
      rawPlayerInput: pending.rawClause,
      sceneContextSnapshot: this.buildSceneSnapshot(pending.targetId),
      compiledOutput: pending.quoteView,
      cacheHit: pending.reusedTemplate,
      modelCalls: 0,
      latencyMs: 0,
      executionStatus: 'CANCELLED_BY_PLAYER',
      reason: '玩家在白话回显确认阶段取消落印，0 扣费',
      actualWorldDiff: [],
      eventIds: [],
    })
  }

  // Dispose ONLY modifiers/listeners owned by instanceId
  dispelLaw(instanceId: string): boolean {
    const inst = this.lawInstances.find(
      (x) => x.instanceId === instanceId && x.status === 'ACTIVE',
    )
    if (!inst) return false
    inst.status = 'DISPELLED'
    const scope = this.ruleScopes.get(instanceId)
    if (scope) {
      scope.dispose()
      this.ruleScopes.delete(instanceId)
    } else {
      this.modifiers.remove(instanceId)
      this.bridgeBellListeners.delete(instanceId)
    }
    this.record(
      'law.dispelled',
      inst.boundTargetId,
      { instanceId, status: 'ACTIVE' },
      { instanceId, status: 'DISPELLED' },
      [instanceId],
      'TRACK_B',
    )
    this.message = `已解除${inst.targetName}上的「${inst.title}」。`
    return true
  }

  // L1 Primitive #5: world.emitStimulus — purely acoustic broadcast; guard reacts autonomously via hearing & pathfinding
  emitStimulus(
    pos: Point,
    channel: 'SOUND',
    radius: number,
    meta: {
      targetId: string
      synthPreset?: SynthPresetId
      source?: 'NATIVE' | 'SYSTEM' | 'TRACK_A'
    },
  ): string {
    const synthPreset: SynthPresetId =
      meta.synthPreset ??
      (this.getTags(meta.targetId).includes('metal')
        ? 'bronze_bell'
        : 'ceramic_knock')

    const eventId = this.record(
      'stimulus.emitted',
      meta.targetId,
      null,
      { pos, channel, radius, synthPreset },
      [],
      meta.source ?? 'TRACK_A',
      'player',
    )

    this.stimulusSeq += 1
    this.stimuli.push({
      id: `stim-${this.stimulusSeq}`,
      pos,
      channel,
      radius,
      targetId: meta.targetId,
      synthPreset,
      emittedAtTick: this.clock.tick,
      eventId,
    })

    // 1. Guard auditory perception (radius check) + private cognition isolation (LOS check for actor identity)
    const guardPath = findPath(this.guardState.pos, pos)
    const effectiveAudioDist =
      guardPath.length > 0 ? guardPath.length : distance(this.guardState.pos, pos)

    if (
      effectiveAudioDist <=
      Math.min(radius, this.getEffectiveGuardHearingRadius())
    ) {
      const guardWitnessedPlayer =
        !this.isPlayerConcealed &&
        distance(this.guardState.pos, this.position) <=
          this.getEffectiveGuardVisionRange() &&
        hasLineOfSight(this.guardState.pos, this.position)

      this.cognition.recordHeardStimulus('guard', {
        tick: this.clock.tick,
        pos,
        witnessedActor: guardWitnessedPlayer,
        sourceObjectId: meta.targetId,
        actorId: guardWitnessedPlayer ? 'player' : null,
      })

      const destPath =
        guardPath.length > 0 &&
        distance(guardPath[guardPath.length - 1], this.position) === 0
          ? guardPath.slice(0, -1)
          : guardPath

      const prevMode = this.guardState.mode
      this.guardState.mode =
        destPath.length > 0 ? 'INVESTIGATE_MOVE' : 'INVESTIGATE_STAY'
      this.guardState.path = destPath
      this.guardState.targetPos = pos
      this.guardState.stayUntilTick =
        this.clock.tick + GUARD_CONFIG.investigateTicks
      this.guardState.moveCooldown = 1
      this.guardState.causeEventId = eventId

      if (destPath.length > 0) {
        const next = destPath[0]
        this.guardState.facing = [
          Math.sign(next[0] - this.guardState.pos[0]),
          Math.sign(next[1] - this.guardState.pos[1]),
        ]
      }

      const invEvent = this.record(
        'guard.investigating',
        'guard',
        { mode: prevMode, pos: this.guardState.pos },
        { mode: this.guardState.mode, targetPos: pos, effectiveAudioDist },
        [eventId],
        'SYSTEM',
        'guard',
      )
      this.guardState.causeEventId = invEvent
    }

    // 2. Clerk perception check (clerk at counter is occluded & far away from alcove/loading dock)
    const clerkPos = this.objects.clerk
    if (
      distance(clerkPos, pos) <= radius &&
      hasLineOfSight(clerkPos, pos)
    ) {
      const clerkWitnessed = hasLineOfSight(clerkPos, this.position)
      this.cognition.recordHeardStimulus('clerk', {
        tick: this.clock.tick,
        pos,
        witnessedActor: clerkWitnessed,
        sourceObjectId: meta.targetId,
        actorId: clerkWitnessed ? 'player' : null,
      })
    }

    if (meta.source !== 'SYSTEM') {
      for (const onSound of this.soundSchedules.values()) {
        onSound(anchorAt(pos), meta.targetId === 'player' && synthPreset === 'player_call', eventId)
      }
    }
    return eventId
  }

  get canCallGuard() { return this.soundSchedules.size > 0 }

  private stepGuardAI() {
    const g = this.guardState
    if (g.mode === 'PATROL') return

    if (g.mode === 'INVESTIGATE_STAY') {
      if (
        this.modifiers.hasBoolean('guard', 'scheduleOverride') ||
        this.modifiers.hasBoolean('dock_corridor', 'forbidAgent')
      ) {
        return
      }
      if (this.clock.tick >= g.stayUntilTick) {
        const returnPath = findPath(g.pos, GUARD_CONFIG.homePost)
        g.mode = returnPath.length > 0 ? 'RETURN' : 'PATROL'
        g.path = returnPath
        g.targetPos = GUARD_CONFIG.homePost
        g.moveCooldown = 1
        if (g.mode === 'PATROL') {
          g.facing = GUARD_CONFIG.homeFacing
          g.causeEventId = null
        }
        this.record(
          'guard.returning',
          'guard',
          g.pos,
          GUARD_CONFIG.homePost,
          g.causeEventId ? [g.causeEventId] : [],
          'SYSTEM',
          'guard',
        )
      }
      return
    }

    if (g.moveCooldown > 0) {
      g.moveCooldown -= 1
      return
    }

    if (g.path.length === 0) {
      if (g.mode === 'INVESTIGATE_MOVE') {
        g.mode = 'INVESTIGATE_STAY'
        g.stayUntilTick = this.clock.tick + GUARD_CONFIG.investigateTicks
        this.record(
          'guard.arrived',
          'guard',
          g.pos,
          { pos: g.pos, stayUntilTick: g.stayUntilTick },
          g.causeEventId ? [g.causeEventId] : [],
          'SYSTEM',
          'guard',
        )
      } else if (g.mode === 'RETURN') {
        g.mode = 'PATROL'
        g.facing = GUARD_CONFIG.homeFacing
        g.targetPos = null
        this.record(
          'guard.returned',
          'guard',
          g.pos,
          GUARD_CONFIG.homePost,
          g.causeEventId ? [g.causeEventId] : [],
          'SYSTEM',
          'guard',
        )
        g.causeEventId = null
      }
      return
    }

    const next = g.path[0]
    if (
      this.modifiers.hasBoolean('dock_corridor', 'forbidAgent') &&
      isRestrictedCorridor(next)
    ) {
      g.mode = 'INVESTIGATE_STAY'
      g.path = []
      return
    }
    g.facing = [
      Math.sign(next[0] - g.pos[0]),
      Math.sign(next[1] - g.pos[1]),
    ]

    if (this.checkGuardVision()) return

    if (distance(next, this.position) === 0) {
      if (
        g.mode === 'INVESTIGATE_MOVE' &&
        (g.path.length === 1 ||
          (g.targetPos && distance(g.pos, g.targetPos) <= 2))
      ) {
        g.path = []
        g.mode = 'INVESTIGATE_STAY'
        g.stayUntilTick = this.clock.tick + GUARD_CONFIG.investigateTicks
        this.record(
          'guard.arrived',
          'guard',
          g.pos,
          { pos: g.pos, stayUntilTick: g.stayUntilTick },
          g.causeEventId ? [g.causeEventId] : [],
          'SYSTEM',
          'guard',
        )
      } else {
        g.moveCooldown = GUARD_CONFIG.moveIntervalTicks
      }
      return
    }

    const prev = g.pos
    g.path.shift()
    g.pos = next
    g.moveCooldown = GUARD_CONFIG.moveIntervalTicks - 1

    this.record(
      'guard.moved',
      'guard',
      prev,
      next,
      g.causeEventId ? [g.causeEventId] : [],
      'SYSTEM',
      'guard',
    )

    this.checkBridgeBoundary('guard', next)

    if (g.path.length === 0 && g.mode === 'INVESTIGATE_MOVE') {
      g.mode = 'INVESTIGATE_STAY'
      g.stayUntilTick = this.clock.tick + GUARD_CONFIG.investigateTicks
      this.record(
        'guard.arrived',
        'guard',
        g.pos,
        { pos: g.pos, stayUntilTick: g.stayUntilTick },
        g.causeEventId ? [g.causeEventId] : [],
        'SYSTEM',
        'guard',
      )
    } else if (g.path.length === 0 && g.mode === 'RETURN') {
      g.mode = 'PATROL'
      g.facing = GUARD_CONFIG.homeFacing
      g.targetPos = null
      this.record(
        'guard.returned',
        'guard',
        g.pos,
        GUARD_CONFIG.homePost,
        g.causeEventId ? [g.causeEventId] : [],
        'SYSTEM',
        'guard',
      )
      g.causeEventId = null
    }

    this.checkGuardVision()
  }

  checkGuardVision(): boolean {
    if (this.isPlayerConcealed) return false
    if (!isRestrictedCorridor(this.position)) return false
    const g = this.guardState
    if (
      !isInVisionCone(
        g.pos,
        g.facing,
        this.position,
        this.getEffectiveGuardVisionRange(),
      )
    ) {
      return false
    }

    const prevPos = this.position
    this.position = GUARD_CONFIG.escortPoint
    this.syncEntityBridgeStateSilent('player', this.position)
    this.cognition.recordRestrictedSighting('guard')
    this.message = '侧廊巡守察觉你擅入通道，将你请回了卸货坪。'
    this.record(
      'guard.escorted',
      'player',
      prevPos,
      GUARD_CONFIG.escortPoint,
      g.causeEventId ? [g.causeEventId] : [],
      'SYSTEM',
      'guard',
    )
    if (distance(g.pos, GUARD_CONFIG.homePost) > 0) {
      g.mode = 'RETURN'
      g.path = findPath(g.pos, GUARD_CONFIG.homePost)
      g.targetPos = GUARD_CONFIG.homePost
      g.moveCooldown = 1
    } else {
      g.mode = 'PATROL'
      g.facing = GUARD_CONFIG.homeFacing
      g.path = []
      g.causeEventId = null
    }
    return true
  }

  private buildCheckContext(targetId: string): WorldCheckContext {
    const targetPos = this.objects[targetId] ?? null
    const receipt =
      this.facts.receipt === null ? null : receipts[this.facts.receipt]
    return {
      actorPos: this.position,
      targetId,
      targetPos,
      targetTags: this.getTags(targetId),
      distance: targetPos ? distance(this.position, targetPos) : Infinity,
      heldReceiptId: receipt?.itemId ?? null,
      receiptAuthentic: receipt?.authentic ?? false,
      receiptSerial: receipt?.ledgerRef ?? null,
      expectedSerial: this.lot.serial,
      receiptLot: receipt?.lotIndex ?? null,
      targetLot: this.target,
      door: this.lot.door,
    }
  }

  private buildSceneSnapshot(targetId: string) {
    const heldItemIds: string[] = [...this.extraInventory]
    if (this.facts.receipt !== null)
      heldItemIds.push(receipts[this.facts.receipt].itemId)
    if (this.facts.tea !== null) heldItemIds.push(`tea${this.facts.tea}`)
    return {
      actorPos: toTuple(this.position),
      targetEntityId: targetId,
      targetTags: [...this.getTags(targetId)],
      heldItemIds,
      nearbyAgents: [
        {
          id: 'guard',
          pos: toTuple(this.guardState.pos),
          state: this.guardState.mode,
        },
        {
          id: 'clerk',
          pos: toTuple(this.objects.clerk),
          state: this.isDoorPassable(this.lot.door)
            ? 'STEPPED_ASIDE'
            : 'ON_DUTY',
        },
      ],
    }
  }

  private applyTrackAIntent(
    intent: TrackAActionIntent,
    rawPlayerInput: string,
    meta: { cacheHit: boolean; modelCalls: number; latencyMs: number },
  ): TrackAExecutionResult {
    const targetId = intent.bindings.targetEntityId
    const ctx = this.buildCheckContext(targetId)
    const outcome = this.adjudicator.adjudicate(ctx, intent)

    if (!outcome.ok) {
      this.message = outcome.reason
      const rejId = this.record(
        'trackA.rejected',
        targetId,
        null,
        { actionType: intent.actionType, checkId: outcome.checkId, reason: outcome.reason },
        [],
        'TRACK_A',
      )
      this.auditLog.append({
        tick: this.clock.tick,
        sessionId: this.session.sessionId,
        attemptId: this.attemptId,
        levelId: contentVersion,
        groupTag: this.session.group,
        track: 'TRACK_A_BASELINE',
        rawPlayerInput,
        sceneContextSnapshot: this.buildSceneSnapshot(targetId),
        compiledOutput: intent,
        cacheHit: meta.cacheHit,
        modelCalls: meta.modelCalls,
        latencyMs: meta.latencyMs,
        executionStatus: 'ADJUDICATION_REJECTED',
        reason: outcome.reason,
        actualWorldDiff: [],
        eventIds: [rejId],
      })
      return { status: 'REJECTED', reason: outcome.reason }
    }

    const eventIds: string[] = []
    const worldDiff: string[] = []

    for (const op of outcome.operations) {
      if (op.op === 'emitStimulus') {
        const stimId = this.emitStimulus(op.pos, op.channel, op.radius, {
          targetId: op.targetId,
          synthPreset: op.synthPreset,
          source: 'TRACK_A',
        })
        eventIds.push(stimId)
        worldDiff.push(
          `stimulus:${op.targetId}@${op.pos[0]},${op.pos[1]}:r${op.radius}`,
        )
        if (this.guardState.mode === 'INVESTIGATE_MOVE') {
          worldDiff.push('guard:INVESTIGATE_MOVE')
          this.message = `${this.label(op.targetId)}发出一声清响，侧廊巡守闻声动身查看！`
        } else {
          this.message = `${this.label(op.targetId)}发出一声清响。`
        }
      } else if (op.op === 'liftLatch') {
        const held = ctx.heldReceiptId
        const accepted = this.record(
          'evidence.accepted',
          targetId,
          held,
          held,
          [this.causes.receipt],
          'TRACK_A',
        )
        const cause = this.record(
          'door.unlatched',
          op.door,
          this.isDoorPassable(op.door),
          true,
          [accepted],
          'TRACK_A',
        )
        const sourceRuleId = 'permit-' + op.door
        this.modifiers.remove(sourceRuleId)
        this.modifiers.entries.push({
          target: op.door,
          expiresAt: this.clock.tick + op.durationTicks,
          sourceRuleId,
          cause,
          kind: 'allow',
        })
        eventIds.push(accepted, cause)
        worldDiff.push(`door:${op.door}:unlatched`)
        this.message = `核验员验过真联让开，库门 ${op.door} 已抬闩，许可 15 秒。`
      } else if (op.op === 'enterConcealment') {
        const prevScope = this.ruleScopes.get('conceal-player')
        if (prevScope) {
          prevScope.dispose()
          this.ruleScopes.delete('conceal-player')
        }
        const scope = new RuleScope('conceal-player', this.modifiers)
        enterConcealment(
          this.modifiers,
          this.primitiveHost,
          scope,
          'player',
          op.targetId,
        )
        this.ruleScopes.set('conceal-player', scope)
        const hideEvent = this.record(
          'actor.concealed',
          op.targetId,
          false,
          { anchorId: op.targetId },
          [],
          'TRACK_A',
        )
        eventIds.push(hideEvent)
        worldDiff.push(`concealed:${op.targetId}`)
        this.message = `已藏身于${this.label(op.targetId)}中，巡守视线难以察觉；移动即可现身。`
      }
    }

    if (outcome.cacheableTag) {
      this.skillCache.remember({
        actionType: intent.actionType,
        ruleVersion: outcome.ruleVersion,
        requiredTag: outcome.cacheableTag,
        displayName: intent.displayName,
        learnedFromTargetId: targetId,
        dimensions: intent.dimensions,
      })
    }

    this.semanticActions.push({
      tick: this.clock.tick,
      kind: 'TRACK_A_INTENT',
      rawInput: rawPlayerInput,
      intent,
    })

    this.auditLog.append({
      tick: this.clock.tick,
      sessionId: this.session.sessionId,
      attemptId: this.attemptId,
      levelId: contentVersion,
      groupTag: this.session.group,
      track: 'TRACK_A_BASELINE',
      rawPlayerInput,
      sceneContextSnapshot: this.buildSceneSnapshot(targetId),
      compiledOutput: intent,
      cacheHit: meta.cacheHit,
      modelCalls: meta.modelCalls,
      latencyMs: meta.latencyMs,
      executionStatus: 'EXECUTED',
      reason: this.message,
      actualWorldDiff: worldDiff,
      eventIds,
    })

    return {
      status: 'EXECUTED',
      message: this.message,
      eventIds,
      cacheHit: meta.cacheHit,
    }
  }

  async executeTrackAInput(
    bridge: IPlatformBridge,
    targetId: string,
    rawText: string,
    options?: { isStale?: () => boolean },
  ): Promise<TrackAExecutionResult> {
    const startMs = Date.now()
    const receipt =
      this.facts.receipt === null ? null : receipts[this.facts.receipt]
    try {
      const response = await bridge.identifyTrackA({
        text: rawText,
        targetId,
        targetName: this.label(targetId) ?? targetId,
        targetTags: this.getTags(targetId),
        heldItemId: receipt?.itemId ?? null,
      })
      const latencyMs = Date.now() - startMs

      if (options?.isStale?.()) {
        return {
          status: 'STALE_DISCARDED',
          reason: '目标已切换或离开，已丢弃过期响应。',
        }
      }

      this.isOfflineDegraded = false

      if (response.kind === 'CLARIFY') {
        this.auditLog.append({
          tick: this.clock.tick,
          sessionId: this.session.sessionId,
          attemptId: this.attemptId,
          levelId: contentVersion,
          groupTag: this.session.group,
          track: 'TRACK_A_BASELINE',
          rawPlayerInput: rawText,
          sceneContextSnapshot: this.buildSceneSnapshot(targetId),
          compiledOutput: response.firstStepIntent,
          cacheHit: false,
          modelCalls: 1,
          latencyMs,
          executionStatus: 'CLARIFICATION_PENDING',
          reason: response.suggestedStepText,
          actualWorldDiff: [],
          eventIds: [],
        })
        return {
          status: 'CLARIFY',
          suggestedStepText: response.suggestedStepText,
          firstStepIntent: response.firstStepIntent,
        }
      }

      return this.applyTrackAIntent(response.intent, rawText, {
        cacheHit: false,
        modelCalls: 1,
        latencyMs,
      })
    } catch (err) {
      if (options?.isStale?.()) {
        return {
          status: 'STALE_DISCARDED',
          reason: '目标已切换或离开，已丢弃过期请求。',
        }
      }
      const isOffline =
        err instanceof OfflineBridgeError ||
        (typeof err === 'object' &&
          err !== null &&
          'isOffline' in err &&
          Boolean((err as { isOffline?: boolean }).isOffline))
      if (isOffline) {
        this.isOfflineDegraded = true
      }
      const reason = err instanceof Error ? err.message : String(err)
      this.auditLog.append({
        tick: this.clock.tick,
        sessionId: this.session.sessionId,
        attemptId: this.attemptId,
        levelId: contentVersion,
        groupTag: this.session.group,
        track: 'TRACK_A_BASELINE',
        rawPlayerInput: rawText,
        sceneContextSnapshot: this.buildSceneSnapshot(targetId),
        compiledOutput: null,
        cacheHit: false,
        modelCalls: isOffline ? 0 : 1,
        latencyMs: Date.now() - startMs,
        executionStatus: 'UNEXPRESSIBLE',
        reason,
        actualWorldDiff: [],
        eventIds: [],
      })
      return { status: 'REJECTED', reason, offline: isOffline }
    }
  }

  confirmTrackAClarification(
    firstStepIntent: TrackAActionIntent,
    rawText: string,
  ): TrackAExecutionResult {
    return this.applyTrackAIntent(firstStepIntent, rawText, {
      cacheHit: false,
      modelCalls: 0,
      latencyMs: 0,
    })
  }

  cancelTrackAInput(targetId: string, rawText: string) {
    this.auditLog.append({
      tick: this.clock.tick,
      sessionId: this.session.sessionId,
      attemptId: this.attemptId,
      levelId: contentVersion,
      groupTag: this.session.group,
      track: 'TRACK_A_BASELINE',
      rawPlayerInput: rawText,
      sceneContextSnapshot: this.buildSceneSnapshot(targetId),
      compiledOutput: null,
      cacheHit: false,
      modelCalls: 0,
      latencyMs: 0,
      executionStatus: 'CANCELLED_BY_PLAYER',
      reason: '玩家主动取消',
      actualWorldDiff: [],
      eventIds: [],
    })
  }

  executeCachedSkill(skillId: string, targetId: string): TrackAExecutionResult {
    const targetPos = this.objects[targetId] ?? null
    const intent = this.skillCache.buildReboundIntent(
      skillId,
      targetId,
      targetPos,
    )
    if (!intent) {
      return { status: 'REJECTED', reason: '未找到对应的已习得动作。' }
    }
    return this.applyTrackAIntent(intent, `[技能复用] ${intent.displayName}`, {
      cacheHit: true,
      modelCalls: 0,
      latencyMs: 0,
    })
  }

  label(id: string) {
    if (id.startsWith('slip') || id.startsWith('tea')) {
      const lot = lots[Number(id.at(-1))]
      return (
        (id.startsWith('slip') ? '真联 ' : '茶包 ') +
        lot.mark +
        ' ' +
        lot.serial
      )
    }
    return (
      {
        boat: '河埠船工',
        clerk: '核验员',
        jar: '空茶罐',
        bell: '铜茶铃',
        crate: '茶木货箱',
        plaque: '栈规牌',
        guard: '侧廊巡守',
        A: '库门 A',
        B: '库门 B',
        bridge: '短桥',
        dock_corridor: '卸货坪与侧廊',
      } as Record<string, string>
    )[id]
  }
  available(id: string) {
    if (id.startsWith('slip')) return this.facts.receipt !== Number(id.at(-1))
    if (id.startsWith('tea')) {
      const lot = Number(id.at(-1))
      return (
        this.facts.tea !== lot && !(this.facts.delivered && lot === this.target)
      )
    }
    return true
  }
  nearest() {
    const entries = Object.entries(this.objects).filter(([id, p]) => {
      if (id.startsWith('tea') && this.position[0] < 15) return false
      return this.available(id) && distance(this.position, p) <= 2
    })
    entries.sort(
      (a, b) => distance(this.position, a[1]) - distance(this.position, b[1]),
    )
    return entries[0]?.[0]
  }
  dispatch(key: Key) {
    if (this.clock.paused) return
    if (key === 'call' && !this.canCallGuard) return
    this.commands.push({ tick: this.clock.tick, key })
    if (key === 'call') {
      this.emitStimulus(this.position, 'SOUND', 6, {targetId:'player', source:'NATIVE', synthPreset:'player_call'})
      this.message = '你发出了一声呼喊。'
      return
    }
    if (key === 'use') {
      this.use()
      return
    }
    if (this.isPlayerConcealed) {
      this.exitConcealment()
    }
    const d = offsets[key]
    const next: Point = [this.position[0] + d[0], this.position[1] + d[1]]
    if (!floor(next)) return
    if (
      distance(next, this.objects.clerk) === 0 ||
      distance(next, this.objects.guard) === 0
    ) {
      this.message = '有人值守，请从旁通行。'
      return
    }
    const gate = doorAt(next)
    const leaving = this.position[0] === 15
    // One-way inner warehouse exit (`leaving`) ALWAYS passes even after entry permit expires (E08)
    if (gate && !leaving && !this.isDoorPassable(gate)) {
      this.message = this.modifiers.hasBlock(gate)
        ? `库门 ${gate} 现受封门栈规阻挡，禁止通行。`
        : '库门 ' + gate + ' 已落闩，请向核验员出示本单真联。'
      this.record('door.blocked', gate, this.position, this.position)
      return
    }
    // On the threshold, inward travel still requires a valid passable gate
    const threshold = doorAt(this.position)
    if (threshold && next[0] === 15 && !this.isDoorPassable(threshold)) {
      this.message = this.modifiers.hasBlock(threshold)
        ? `库门 ${threshold} 受封门令阻挡，无法入库。`
        : '许可已到期，请回单据台重新核验。'
      return
    }
    const prev = this.position
    this.position = next
    let type = 'player.moved'
    let targetLabel = gate ?? threshold ?? 'floor'
    let parents: string[] = []

    if (gate && leaving) type = 'latch.pushed'
    if (threshold && next[0] === 15) {
      type = 'warehouse.entered'
      parents = this.modifiers.entries
        .filter((m) => m.target === threshold)
        .map((m) => m.cause)
    } else if (prev[0] === 24 && prev[1] === 9 && next[0] === 24 && next[1] === 8) {
      type = 'warehouse.entered'
      targetLabel = 'corridor'
      if (this.guardState.causeEventId) {
        parents = [this.guardState.causeEventId]
      }
    }

    const event = this.record(type, targetLabel, prev, next, parents)
    if (type === 'warehouse.entered') this.causes.entry = event

    // Check short bridge boundary event (1-0-1 rule)
    this.checkBridgeBoundary('player', next)

    // Check if guard spots player entering restricted side corridor
    this.checkGuardVision()
  }
  private use() {
    const id = this.nearest()
    if (!id) {
      this.message = '两格内没有可交互的对象。'
      return
    }
    const f = this.facts
    const index = Number(id.at(-1))
    if (id.startsWith('slip')) {
      if (!f.inspected.includes(index)) {
        this.store.commit({ inspected: [...f.inspected, index] })
        this.message = this.label(id) + '。再按 E 取联。'
        this.causes[id] = this.record('receipt.inspected', id, false, true)
      } else {
        const old = f.receipt
        this.store.commit({ receipt: index })
        this.message = '手持' + this.label(id) + '。'
        this.causes.receipt = this.record('receipt.taken', id, old, index, [
          this.causes[id],
        ])
      }
    } else if (id === 'clerk') {
      const receipt = f.receipt === null ? null : receipts[f.receipt]
      const held = receipt?.itemId ?? null
      const result = adjudicate(
        {
          distance: distance(this.position, this.objects.clerk),
          heldId: held,
          authentic: receipt?.authentic ?? false,
          serial: receipt?.ledgerRef ?? null,
          expectedSerial: this.lot.serial,
          receiptLot: receipt?.lotIndex ?? null,
          targetLot: this.target,
          door: this.lot.door,
        },
        { actionType: 'PRESENT_EVIDENCE', target: 'clerk', itemId: held },
      )
      if (!result.ok) {
        this.message = result.failure.reason + ' 本单 ' + this.lot.serial
        this.record(
          'evidence.rejected',
          id,
          held,
          { held, reason: result.failure.checkId },
          [this.causes.receipt],
        )
        return
      }
      const gate = result.operation.door
      const accepted = this.record('evidence.accepted', id, held, held, [
        this.causes.receipt,
      ])
      const cause = this.record(
        'door.unlatched',
        gate,
        this.isDoorPassable(gate),
        true,
        [accepted],
      )
      const sourceRuleId = 'permit-' + gate
      this.modifiers.remove(sourceRuleId)
      this.modifiers.entries.push({
        target: gate,
        expiresAt: this.clock.tick + 150,
        sourceRuleId,
        cause,
        kind: 'allow',
      })
      this.message = this.modifiers.hasBlock(gate)
        ? `核验员已验真联，但库门 ${gate} 仍被封门栈规阻挡。`
        : '核验员让开，库门 ' + gate + ' 已抬闩，许可 15 秒。'
    } else if (id.startsWith('tea')) {
      const old = f.tea
      this.store.commit({ tea: index })
      this.message = (old === null ? '已取' : '已换为') + this.label(id) + '。'
      this.causes.tea = this.record('tea.taken', id, old, index, [
        this.causes.entry,
      ])
    } else if (id === 'boat') {
      const before = { tea: f.tea, delivered: f.delivered }
      this.message = submitDelivery(
        this.store,
        this.target,
        distance(this.position, this.objects.boat),
      )
      const { tea, delivered } = this.facts
      const type =
        !before.delivered && delivered
          ? 'delivery.completed'
          : 'delivery.checked'
      this.record(type, id, before, { tea, delivered, message: this.message }, [
        this.causes.tea,
      ])
    } else {
      this.message = {
        plaque: '栈规：凭当轮提货联入库，两门共用一座货库。',
        guard: this.getAgentDialogue('guard'),
        jar: '一只空茶罐，罐壁中空。实验组可右键点选尝试动作。',
        bell: '卸货坪旁挂着一只铜茶铃，轻叩能传数步。',
        crate: '一只半人高的茶木货箱，缝隙宽大，似可藏身避开视线。',
      }[id as 'plaque' | 'guard' | 'jar' | 'bell' | 'crate']
      this.record('object.inspected', id, null, this.message)
    }
  }

  // Stage 1/4 deterministic replay snapshot (supports both native commands and Track A semantic intents for E01 & E09)
  journalSnapshot() {
    return { events: this.events.slice(), causes: { ...this.causes }, message: this.message,
      semanticActions: this.semanticActions.slice() }
  }

  restoreJournal(journal: ReturnType<World['journalSnapshot']>) {
    this.events = journal.events.slice()
    this.causes = { ...journal.causes }
    this.message = journal.message
    this.semanticActions = journal.semanticActions.slice()
  }

  snapshot() {
    return {
      schemaVersion: 1,
      contentVersion,
      session: this.session,
      attempt: this.attempt,
      tick: this.clock.tick,
      commands: this.commands.slice(),
      ...(this.semanticActions.length > 0
        ? { semanticActions: this.semanticActions.slice() }
        : {}),
    }
  }
  static restore(data: ReturnType<World['snapshot']>) {
    if (data.schemaVersion !== 1 || data.contentVersion !== contentVersion)
      throw Error('存档版本不兼容')
    const world = new World(data.session, data.attempt)
    type ReplayStep =
      | { tick: number; order: number; kind: 'KEY'; key: Key }
      | {
          tick: number
          order: number
          kind: 'SEMANTIC'
          action: RecordedSemanticAction
        }
    const steps: ReplayStep[] = [
      ...data.commands.map((c, idx) => ({
        tick: c.tick,
        order: idx * 2,
        kind: 'KEY' as const,
        key: c.key,
      })),
      ...(data.semanticActions ?? []).map((action, idx) => ({
        tick: action.tick,
        order: idx * 2 + 1,
        kind: 'SEMANTIC' as const,
        action,
      })),
    ].sort((a, b) => (a.tick !== b.tick ? a.tick - b.tick : a.order - b.order))

    for (const step of steps) {
      world.advance(Math.max(0, step.tick - world.clock.tick))
      if (step.kind === 'KEY') {
        world.dispatch(step.key)
      } else {
        world.applyTrackAIntent(step.action.intent, step.action.rawInput, {
          cacheHit: true,
          modelCalls: 0,
          latencyMs: 0,
        })
      }
    }
    world.advance(Math.max(0, data.tick - world.clock.tick))
    return world
  }

  // Stage 3 full versioned save with embedded immutable LawTemplate snapshots, active LawInstances,
  // bridge occupants, door base state, inventory, and frozen clock.
  exportSave(): SavePayloadV2 {
    return {
      saveSchemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
      contentVersion,
      primitiveVersions: { ...PRIMITIVE_VERSIONS },
      session: { ...this.session },
      attempt: this.attempt,
      tick: this.clock.tick,
      position: pointToTuple(this.position),
      facts: {
        receipt: this.facts.receipt,
        tea: this.facts.tea,
        delivered: this.facts.delivered,
        inspected: [...this.facts.inspected],
      },
      extraInventory: [...this.extraInventory],
      doorBaseOpen: { ...this.doorBaseOpen },
      sealsRemaining: this.sealsRemaining,
      sealsMax: this.sealsMax,
      bridgeOccupants: [...this.bridgeOccupants],
      templateSnapshots: this.lawTemplates.exportSnapshots(),
      activeLawInstances: this.lawInstances
        .filter((inst) => inst.status === 'ACTIVE')
        .map((inst) => ({ ...inst })),
      learnedSkills: this.skillCache.listAll().map((s) => ({
        ...s,
        dimensions: { ...s.dimensions },
      })),
      guardState: {
        mode: this.guardState.mode,
        pos: pointToTuple(this.guardState.pos),
        facing: pointToTuple(this.guardState.facing),
        path: this.guardState.path.map(pointToTuple),
        targetPos: this.guardState.targetPos
          ? pointToTuple(this.guardState.targetPos)
          : null,
        stayUntilTick: this.guardState.stayUntilTick,
        moveCooldown: this.guardState.moveCooldown,
        causeEventId: this.guardState.causeEventId,
      },
      commands: this.commands.slice(),
    }
  }

  // Restore order (strictly per Stage 3 spec):
  // 1. Migrate deep copy & validate all references (preserves original save on error)
  // 2. Silently restore world facts, position, inventory, seals, doorBaseOpen, bridgeOccupants & frozen clock
  // 3. Rebuild active LawInstances' modifiers & listeners (0 extra seal deduction, 0 spurious bridge rings)
  static restoreFromSave(
    rawSave: unknown,
    migrator: SaveMigratorRegistry = new SaveMigratorRegistry(),
  ): SaveRestoreResult {
    const outcome = migrator.migrateAndValidate(rawSave)
    if (!outcome.ok) {
      return {
        ok: false,
        error: outcome.error,
        missingFromVersion: outcome.missingFromVersion,
        originalPreserved: true,
      }
    }

    const save = outcome.migrated
    const world = new World(save.session, save.attempt)

    // Step 1: Silently restore facts, inventory, seals, doorBaseOpen, guard, bridgeOccupants & frozen clock
    world.clock.tick = save.tick
    world.position = [save.position[0], save.position[1]]
    world.store.commit({
      receipt: save.facts.receipt,
      tea: save.facts.tea,
      delivered: save.facts.delivered,
      inspected: [...save.facts.inspected],
    })
    world.extraInventory = [...save.extraInventory]
    world.doorBaseOpen = { ...save.doorBaseOpen }
    world.sealsRemaining = save.sealsRemaining
    world.sealsMax = save.sealsMax
    world.commands = save.commands.slice()

    world.guardState = {
      mode: save.guardState.mode,
      pos: [save.guardState.pos[0], save.guardState.pos[1]],
      facing: [save.guardState.facing[0], save.guardState.facing[1]],
      path: save.guardState.path.map((p) => [p[0], p[1]] as Point),
      targetPos: save.guardState.targetPos
        ? [save.guardState.targetPos[0], save.guardState.targetPos[1]]
        : null,
      stayUntilTick: save.guardState.stayUntilTick,
      moveCooldown: save.guardState.moveCooldown,
      causeEventId: save.guardState.causeEventId,
    }

    // Silently restore bridge occupants BEFORE mounting any bridge bell listeners
    world.bridgeOccupants.clear()
    for (const occ of save.bridgeOccupants) {
      world.bridgeOccupants.add(occ)
    }
    world.syncEntityBridgeStateSilent('player', world.position)
    world.syncEntityBridgeStateSilent('guard', world.guardState.pos)

    // Restore learned Track A skills
    for (const skill of save.learnedSkills) {
      world.skillCache.remember({
        actionType: skill.actionType,
        ruleVersion: skill.ruleVersion,
        requiredTag: skill.requiredTag,
        displayName: skill.displayName,
        learnedFromTargetId: skill.learnedFromTargetId,
        dimensions: skill.dimensions,
      })
    }

    // Restore immutable Track B template snapshots
    for (const tpl of save.templateSnapshots) {
      world.lawTemplates.register(tpl)
    }

    // Step 2: Rebuild active LawInstances' modifiers & listeners WITHOUT re-charging seals
    for (const inst of save.activeLawInstances) {
      if (inst.status !== 'ACTIVE') continue
      if (inst.expiresAtTick !== null && inst.expiresAtTick <= world.clock.tick) {
        continue
      }
      const tpl = world.lawTemplates.getSnapshot(
        inst.templateId,
        inst.templateRevision,
      )
      if (!tpl) continue
      const copy: LawInstance = { ...inst }
      world.lawInstances.push(copy)
      world.committedCastReceipts.set(copy.castRequestId, copy)
      world.mountLawInstance(copy, tpl, true)
    }

    world.instanceSeq = world.lawInstances.length

    return {
      ok: true,
      world,
      appliedSteps: outcome.appliedSteps,
    }
  }

  // Clean teardown of all scoped runtime resources on scene/world disposal (E08)
  dispose() {
    for (const scope of this.ruleScopes.values()) {
      scope.dispose()
    }
    this.ruleScopes.clear()
    this.primitiveHost.clear()
    this.modifiers.entries = []
    this.bridgeBellListeners.clear()
    this.pendingQuotes.clear()
    this.stimuli = []
  }
}
