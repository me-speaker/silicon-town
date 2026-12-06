import type { CachedSkillView } from '../ui/contracts'
import {
  defaultDimensions,
  type TrackAActionIntent,
} from './actions'
import type { Point } from '../content/m1-validation-level/level'

export interface CachedSkillEntry {
  skillId: string
  actionType: TrackAActionIntent['actionType']
  ruleVersion: number
  requiredTag: string
  displayName: string
  hotkey: string
  learnedFromTargetId: string
  dimensions: TrackAActionIntent['dimensions']
}

export class TrackASkillCache {
  private readonly entries = new Map<string, CachedSkillEntry>()
  private nextHotkeyIndex = 1

  remember(params: {
    actionType: TrackAActionIntent['actionType']
    ruleVersion: number
    requiredTag: string
    displayName: string
    learnedFromTargetId: string
    dimensions: TrackAActionIntent['dimensions']
  }): CachedSkillEntry {
    const key = `${params.actionType}:${params.requiredTag}`
    const existing = this.entries.get(key)
    if (existing) {
      return existing
    }
    const hotkey = String(this.nextHotkeyIndex++)
    const entry: CachedSkillEntry = {
      skillId: key,
      actionType: params.actionType,
      ruleVersion: params.ruleVersion,
      requiredTag: params.requiredTag,
      displayName: params.displayName,
      hotkey,
      learnedFromTargetId: params.learnedFromTargetId,
      dimensions: params.dimensions,
    }
    this.entries.set(key, entry)
    return entry
  }

  getById(skillId: string): CachedSkillEntry | undefined {
    return this.entries.get(skillId)
  }

  getSkillsForTarget(targetTags: readonly string[]): CachedSkillView[] {
    const out: CachedSkillView[] = []
    for (const entry of this.entries.values()) {
      if (targetTags.includes(entry.requiredTag)) {
        out.push({
          skillId: entry.skillId,
          displayName: entry.displayName,
          hotkey: entry.hotkey,
        })
      }
    }
    return out
  }

  // Rebinds a cached skill to a new target with ZERO model calls.
  // Output still goes through Adjudicator mandatory checks!
  buildReboundIntent(
    skillId: string,
    targetId: string,
    targetPos: Point | null,
  ): TrackAActionIntent | null {
    const entry = this.entries.get(skillId)
    if (!entry) return null
    return {
      intentId: `cached:${entry.skillId}:${targetId}`,
      actionType: entry.actionType,
      displayName: entry.displayName,
      bindings: {
        targetEntityId: targetId,
        ...(targetPos ? { targetPos: [targetPos[0], targetPos[1]] } : {}),
      },
      dimensions:
        entry.dimensions ??
        defaultDimensions(entry.displayName, '重用已习得动作，须重验距离与标签'),
    }
  }

  listAll(): CachedSkillEntry[] {
    return [...this.entries.values()]
  }

  clear() {
    this.entries.clear()
    this.nextHotkeyIndex = 1
  }
}
