import type { Point } from '../content/m1-validation-level/level'
import type { TrackAActionIntent } from './actions'
import type { LawQuoteEchoView } from '../ui/contracts'
import type { LawTemplate } from './laws'

export type AuditExecutionStatus =
  | 'EXECUTED'
  | 'ADJUDICATION_REJECTED'
  | 'UNEXPRESSIBLE'
  | 'CANCELLED_BY_PLAYER'
  | 'CLARIFICATION_PENDING'

export interface InteractionAuditRecord {
  recordId: string
  timestamp: number
  tick: number
  sessionId: string
  attemptId: string
  levelId: string
  groupTag: 'CONTROL' | 'EXPERIMENTAL'
  track: 'TRACK_A_BASELINE' | 'TRACK_B_LAW'
  rawPlayerInput: string
  sceneContextSnapshot: {
    actorPos: [number, number]
    targetEntityId: string
    targetTags: string[]
    heldItemIds: string[]
    nearbyAgents: Array<{ id: string; pos: [number, number]; state: string }>
  }
  compiledOutput: TrackAActionIntent | LawTemplate | LawQuoteEchoView | null
  cacheHit: boolean
  modelCalls: number
  latencyMs: number
  executionStatus: AuditExecutionStatus
  reason: string
  actualWorldDiff: string[]
  eventIds: string[]
}

export class InteractionAuditLog {
  private readonly records: InteractionAuditRecord[] = []

  append(
    input: Omit<InteractionAuditRecord, 'recordId' | 'timestamp'>,
  ): InteractionAuditRecord {
    const record: InteractionAuditRecord = {
      recordId: `audit-${this.records.length + 1}`,
      timestamp: Date.now(),
      ...input,
    }
    this.records.push(record)
    return record
  }

  get all(): readonly InteractionAuditRecord[] {
    return this.records
  }

  clear() {
    this.records.length = 0
  }
}

export function toTuple(p: Point): [number, number] {
  return [p[0], p[1]]
}
