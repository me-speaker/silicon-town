import type { Point } from '../content/m1-validation-level/level'

export interface HeardStimulusMemory {
  tick: number
  channel: 'SOUND'
  pos: Point
  sourceObjectId: string | null
  witnessedActor: boolean
  suspectedActor: string | null
}

export interface AgentBeliefSnapshot {
  agentId: 'guard' | 'clerk'
  role: string
  heardStimuli: readonly HeardStimulusMemory[]
  witnessedPlayerAtRestricted: boolean
  witnessedPlayerKnock: boolean
  informedEvents: readonly string[]
}

interface MutableAgentBelief {
  agentId: 'guard' | 'clerk'
  role: string
  heardStimuli: HeardStimulusMemory[]
  witnessedPlayerAtRestricted: boolean
  witnessedPlayerKnock: boolean
  informedEvents: string[]
}

// Strictly isolated per-NPC subjective cognition store.
// NEVER reads objective FactStore or global WorldEvent log to prevent omniscient leaks.
export class AgentCognitionStore {
  private readonly beliefs = new Map<'guard' | 'clerk', MutableAgentBelief>()

  constructor() {
    this.reset()
  }

  reset() {
    this.beliefs.clear()
    this.beliefs.set('guard', {
      agentId: 'guard',
      role: '侧廊巡守',
      heardStimuli: [],
      witnessedPlayerAtRestricted: false,
      witnessedPlayerKnock: false,
      informedEvents: [],
    })
    this.beliefs.set('clerk', {
      agentId: 'clerk',
      role: '柜台核验员',
      heardStimuli: [],
      witnessedPlayerAtRestricted: false,
      witnessedPlayerKnock: false,
      informedEvents: [],
    })
  }

  recordHeardStimulus(
    agentId: 'guard' | 'clerk',
    entry: {
      tick: number
      pos: Point
      witnessedActor: boolean
      sourceObjectId: string | null
      actorId: string | null
    },
  ) {
    const belief = this.beliefs.get(agentId)
    if (!belief) return
    belief.heardStimuli.push({
      tick: entry.tick,
      channel: 'SOUND',
      pos: entry.pos,
      // Only identify the exact object or actor if visually witnessed
      sourceObjectId: entry.witnessedActor ? entry.sourceObjectId : null,
      witnessedActor: entry.witnessedActor,
      suspectedActor: entry.witnessedActor ? entry.actorId : null,
    })
    if (entry.witnessedActor && entry.actorId === 'player') {
      belief.witnessedPlayerKnock = true
    }
  }

  recordRestrictedSighting(agentId: 'guard' | 'clerk') {
    const belief = this.beliefs.get(agentId)
    if (!belief) return
    belief.witnessedPlayerAtRestricted = true
  }

  getSnapshot(agentId: 'guard' | 'clerk'): AgentBeliefSnapshot {
    const belief = this.beliefs.get(agentId)!
    return {
      agentId: belief.agentId,
      role: belief.role,
      heardStimuli: belief.heardStimuli.map((s) => ({ ...s })),
      witnessedPlayerAtRestricted: belief.witnessedPlayerAtRestricted,
      witnessedPlayerKnock: belief.witnessedPlayerKnock,
      informedEvents: [...belief.informedEvents],
    }
  }

  // Dialogue strictly generated from this NPC's private belief snapshot only.
  generateDialogue(agentId: 'guard' | 'clerk'): string {
    const b = this.beliefs.get(agentId)!
    if (agentId === 'guard') {
      if (b.witnessedPlayerKnock) {
        return '方才亲眼见你在那边弄出响动，别在侧廊附近生事。'
      }
      if (b.heardStimuli.length > 0) {
        const latest = b.heardStimuli[b.heardStimuli.length - 1]
        return `方才（${latest.pos[0]},${latest.pos[1]}）方向传来一声响动，不知是什么动静，我得过去查看一番。`
      }
      if (b.witnessedPlayerAtRestricted) {
        return '侧廊是货库后道，闲杂人等请留在卸货坪。'
      }
      return '侧廊值守无事，请勿擅入货库通道。'
    }

    // Clerk only knows what clerk witnessed or was explicitly told
    if (b.witnessedPlayerKnock || b.heardStimuli.length > 0) {
      return '方才听闻响动，但正门仍须按单核验真联。'
    }
    return '我一直在单据台值守核验，后头有无动静并不知晓。请出示本单提货联。'
  }
}
