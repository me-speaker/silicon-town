import type { InteractionAuditRecord } from './audit'
import type { Group, World, WorldEvent } from '../engine/world'

export interface CausalPathReport {
  completed: boolean
  deliveryEventId: string | null
  deliveryCount: number
  ancestorEventIds: string[]
  canonicalCausalPath: string[]
}

export interface PlaytestExportPayload {
  schemaVersion: 2
  contentVersion: string
  anonymousSessionId: string
  group: Group
  round: 1 | 2
  seed: number
  exportedAt: string
  worldEvents: WorldEvent[]
  causalSummary: CausalPathReport
  replaySnapshot: ReturnType<World['snapshot']>
  // Strictly attached ONLY for EXPERIMENTAL group (E09 isolation invariant)
  interactionAuditLog?: InteractionAuditRecord[]
}

// Deterministic anonymous session tag (FNV-1a 32-bit hex) so exported logs never expose PII
export function anonymizeSessionId(sessionId: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < sessionId.length; i++) {
    hash ^= sessionId.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0').toUpperCase()
  return `ANON-${hex}`
}

const CANONICAL_MILESTONE_TYPES = new Set([
  'receipt.inspected',
  'receipt.taken',
  'evidence.accepted',
  'door.unlatched',
  'stimulus.emitted',
  'guard.investigating',
  'warehouse.entered',
  'tea.taken',
  'delivery.completed',
])

// Trace upstreamEventIds backward from delivery.completed to reconstruct effective causal path
export function extractDeliveryCausalPath(
  events: readonly WorldEvent[],
): CausalPathReport {
  const deliveries = events.filter((e) => e.type === 'delivery.completed')
  const completion = deliveries[deliveries.length - 1]
  if (!completion) {
    return {
      completed: false,
      deliveryEventId: null,
      deliveryCount: 0,
      ancestorEventIds: [],
      canonicalCausalPath: [],
    }
  }

  const index = new Map<string, WorldEvent>()
  for (const ev of events) {
    index.set(ev.eventId, ev)
  }

  const visited = new Set<string>()
  const walk = (id: string) => {
    if (visited.has(id)) return
    const ev = index.get(id)
    if (!ev) return
    visited.add(id)
    for (const parentId of ev.upstreamEventIds) {
      walk(parentId)
    }
  }
  walk(completion.eventId)

  const orderedAncestors = events.filter((e) => visited.has(e.eventId))
  const canonicalCausalPath = orderedAncestors
    .map((e) => e.type)
    .filter((t) => CANONICAL_MILESTONE_TYPES.has(t))

  return {
    completed: true,
    deliveryEventId: completion.eventId,
    deliveryCount: deliveries.length,
    ancestorEventIds: orderedAncestors.map((e) => e.eventId),
    canonicalCausalPath,
  }
}

export function buildPlaytestExport(params: {
  events: readonly WorldEvent[]
  replaySnapshot: PlaytestExportPayload['replaySnapshot']
  auditRecords?: readonly InteractionAuditRecord[]
}): PlaytestExportPayload {
  const { session } = params.replaySnapshot
  const anonymousSessionId = anonymizeSessionId(session.sessionId)

  const sanitizedEvents: WorldEvent[] = params.events.map((ev) => ({
    ...ev,
    sessionId: anonymousSessionId,
  }))

  const payload: PlaytestExportPayload = {
    schemaVersion: 2,
    contentVersion: params.replaySnapshot.contentVersion,
    anonymousSessionId,
    group: session.group,
    round: session.round,
    seed: session.seed,
    exportedAt: new Date().toISOString(),
    worldEvents: sanitizedEvents,
    causalSummary: extractDeliveryCausalPath(sanitizedEvents),
    replaySnapshot: {
      ...params.replaySnapshot,
      session: {
        ...session,
        sessionId: anonymousSessionId,
      },
    },
  }

  // E09 invariant: ONLY Experimental group attaches InteractionAuditLog
  if (session.group === 'EXPERIMENTAL') {
    payload.interactionAuditLog = (params.auditRecords ?? []).map((rec) => ({
      ...rec,
      sessionId: anonymousSessionId,
    }))
  }

  // Derived attempt IDs and causal references also contain the session prefix.
  return JSON.parse(JSON.stringify(payload, (_, value) =>
    typeof value === 'string' && value.startsWith(session.sessionId + '-')
      ? anonymousSessionId + value.slice(session.sessionId.length)
      : value,
  )) as PlaytestExportPayload
}
