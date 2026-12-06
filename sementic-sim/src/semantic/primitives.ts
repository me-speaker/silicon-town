import { distance, type Point } from '../content/m1-validation-level/level'
import { ModifierStack, RuleScope } from './state'

// Executable, RuleScope-managed L1 Primitive Fixtures for the remaining 5 v2.3 primitives:
// 1. actor.enterConcealment
// 2. actor.applyLocomotionMod
// 3. world.applySurfaceLayer
// 4. world.applyLightMod
// 5. fx.mountPresetEffect

export interface ConcealmentState {
  sourceRuleId: string
  actorId: string
  anchorId: string
  slitViewAngleDeg: number
  dampenAudioMul: number
  concealmentTags: string[]
}

export interface SurfaceLayerRecord {
  sourceRuleId: string
  pos: Point
  radius: number
  kind: 'WATER_PUDDLE' | 'TEA_DUST' | 'OIL_SLICK'
  speedMul: number
  recordsFootprints: boolean
  footprints: Array<{ actorId: string; pos: Point; tick: number }>
}

export type PostFxPresetId = 'ink_mist' | 'lantern_warmth' | 'slit_vignette' | 'dusk_tint'

export interface ActivePostFxRecord {
  sourceRuleId: string
  target: 'CAMERA' | 'ACTOR'
  presetId: PostFxPresetId
  intensity: number
  blurRadius: number
}

export class L1PrimitiveFixtureHost {
  readonly concealments = new Map<string, ConcealmentState>()
  readonly surfaceLayers = new Map<string, SurfaceLayerRecord>()
  readonly postFx = new Map<string, ActivePostFxRecord>()

  // Query effective actor concealment
  isConcealed(stack: ModifierStack, actorId: string): boolean {
    return (
      stack.hasBoolean(actorId, 'concealed') && this.concealments.has(actorId)
    )
  }

  // Query effective actor speed multiplier (combines locomotion mods + surface layers)
  getEffectiveSpeedMul(
    stack: ModifierStack,
    actorId: string,
    actorPos: Point,
  ): number {
    let mul = stack.reduceNumeric(actorId, 'moveSpeedMul', 1)
    for (const layer of this.surfaceLayers.values()) {
      if (distance(actorPos, layer.pos) <= layer.radius) {
        mul *= layer.speedMul
      }
    }
    return mul
  }

  // Query coupled footstep noise radius multiplier
  getEffectiveFootstepNoiseRadius(
    stack: ModifierStack,
    actorId: string,
    baseRadius: number,
  ): number {
    const concealment = this.concealments.get(actorId)
    const speedMul = stack.reduceNumeric(actorId, 'moveSpeedMul', 1)
    const damp = concealment ? concealment.dampenAudioMul : 1
    return Number((baseRadius * Math.max(0.25, speedMul) * damp).toFixed(2))
  }

  // Record actor step over any active surface layer
  stepActorOnSurfaces(actorId: string, pos: Point, tick: number): string[] {
    const triggered: string[] = []
    for (const layer of this.surfaceLayers.values()) {
      if (distance(pos, layer.pos) <= layer.radius) {
        triggered.push(layer.sourceRuleId)
        if (layer.recordsFootprints) {
          layer.footprints.push({ actorId, pos, tick })
        }
      }
    }
    return triggered
  }

  // Query effective vision range after light modifiers
  getEffectiveLightVision(
    stack: ModifierStack,
    zoneOrTargetId: string,
    baseVisionRange: number,
  ): number {
    const raw = stack.reduceNumeric(zoneOrTargetId, 'lightRadius', baseVisionRange)
    return Math.max(1, raw)
  }

  clear() {
    this.concealments.clear()
    this.surfaceLayers.clear()
    this.postFx.clear()
  }
}

// L1 Primitive #1: actor.enterConcealment
export function enterConcealment(
  stack: ModifierStack,
  host: L1PrimitiveFixtureHost,
  scope: RuleScope,
  actorId: string,
  anchorId: string,
  cfg: {
    slitViewAngleDeg?: number
    dampenAudioMul?: number
    concealmentTags?: string[]
  } = {},
): ConcealmentState {
  const state: ConcealmentState = {
    sourceRuleId: scope.id,
    actorId,
    anchorId,
    slitViewAngleDeg: Math.max(15, Math.min(120, cfg.slitViewAngleDeg ?? 45)),
    dampenAudioMul: Math.max(0.1, Math.min(1, cfg.dampenAudioMul ?? 0.4)),
    concealmentTags: cfg.concealmentTags ?? ['hidden_in_container'],
  }

  stack.entries.push(
    {
      sourceRuleId: scope.id,
      target: actorId,
      expiresAt: Number.MAX_SAFE_INTEGER,
      cause: `concealment:${anchorId}`,
      kind: 'concealed',
      value: true,
    },
    {
      sourceRuleId: scope.id,
      target: actorId,
      expiresAt: Number.MAX_SAFE_INTEGER,
      cause: `concealment:${anchorId}`,
      kind: 'moveSpeedMul',
      value: 0,
    },
  )
  host.concealments.set(actorId, state)
  scope.addCleanup(() => {
    if (host.concealments.get(actorId)?.sourceRuleId === scope.id) {
      host.concealments.delete(actorId)
    }
  })
  return state
}

// L1 Primitive #2: actor.applyLocomotionMod
export function applyLocomotionMod(
  stack: ModifierStack,
  scope: RuleScope,
  actorId: string,
  cfg: {
    speedMul: number
    cause?: string
    expiresAtTick?: number
  },
) {
  const clampedMul = Math.max(0.2, Math.min(2.0, cfg.speedMul))
  stack.entries.push({
    sourceRuleId: scope.id,
    target: actorId,
    expiresAt: cfg.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
    cause: cfg.cause ?? 'locomotion_mod',
    kind: 'moveSpeedMul',
    value: clampedMul,
  })
  return { actorId, speedMul: clampedMul }
}

// L1 Primitive #3: world.applySurfaceLayer
export function applySurfaceLayer(
  stack: ModifierStack,
  host: L1PrimitiveFixtureHost,
  scope: RuleScope,
  pos: Point,
  shape: { radius: number },
  cfg: {
    kind: SurfaceLayerRecord['kind']
    speedMul?: number
    recordsFootprints?: boolean
    expiresAtTick?: number
  },
): SurfaceLayerRecord {
  const record: SurfaceLayerRecord = {
    sourceRuleId: scope.id,
    pos,
    radius: Math.max(0, Math.min(6, shape.radius)),
    kind: cfg.kind,
    speedMul: Math.max(0.3, Math.min(1.5, cfg.speedMul ?? 0.7)),
    recordsFootprints: cfg.recordsFootprints ?? true,
    footprints: [],
  }
  stack.entries.push({
    sourceRuleId: scope.id,
    target: `surface:${pos[0]},${pos[1]}`,
    expiresAt: cfg.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
    cause: `surface:${cfg.kind}`,
    kind: 'surfaceLayer',
    value: cfg.kind,
  })
  host.surfaceLayers.set(scope.id, record)
  scope.addCleanup(() => {
    host.surfaceLayers.delete(scope.id)
  })
  return record
}

// L1 Primitive #4: world.applyLightMod
export function applyLightMod(
  stack: ModifierStack,
  scope: RuleScope,
  targetId: string,
  cfg: {
    radiusDelta: number
    cause?: string
    expiresAtTick?: number
  },
) {
  const clampedDelta = Math.max(-5, Math.min(5, cfg.radiusDelta))
  stack.entries.push({
    sourceRuleId: scope.id,
    target: targetId,
    expiresAt: cfg.expiresAtTick ?? Number.MAX_SAFE_INTEGER,
    cause: cfg.cause ?? 'light_mod',
    kind: 'lightRadius',
    value: clampedDelta,
  })
  return { targetId, radiusDelta: clampedDelta }
}

// L1 Primitive #5: fx.mountPresetEffect
export function mountPresetEffect(
  stack: ModifierStack,
  host: L1PrimitiveFixtureHost,
  scope: RuleScope,
  target: 'CAMERA' | 'ACTOR',
  presetId: PostFxPresetId,
  params: { intensity?: number; blurRadius?: number } = {},
): ActivePostFxRecord {
  // Clamp numeric shader parameters strictly to safe bounds
  const record: ActivePostFxRecord = {
    sourceRuleId: scope.id,
    target,
    presetId,
    intensity: Math.max(0, Math.min(1, params.intensity ?? 0.6)),
    blurRadius: Math.max(0, Math.min(8, params.blurRadius ?? 2)),
  }
  stack.entries.push({
    sourceRuleId: scope.id,
    target,
    expiresAt: Number.MAX_SAFE_INTEGER,
    cause: `postfx:${presetId}`,
    kind: 'postFx',
    value: presetId,
  })
  host.postFx.set(scope.id, record)
  scope.addCleanup(() => {
    host.postFx.delete(scope.id)
  })
  return record
}
