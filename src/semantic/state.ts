export class GameClock {
  tick = 0 // one tick = 100 ms of active play
  private panels = new Set<string>()
  get paused() {
    return this.panels.size > 0
  }
  setPanel(id: string, open: boolean) {
    if (open) this.panels.add(id)
    else this.panels.delete(id)
  }
  advance(steps = 1) {
    if (!Number.isSafeInteger(steps) || steps < 0)
      throw new RangeError('Invalid tick count')
    if (!this.paused) this.tick += steps
  }
}

export class FactStore<T extends object> {
  private current: Readonly<T>
  constructor(initial: T) {
    this.current = Object.freeze({ ...initial })
  }
  get values() {
    return this.current
  }
  commit(patch: Partial<T>) {
    this.current = Object.freeze({ ...this.current, ...patch })
  }
}

export type ModifierKind =
  | 'allow'
  | 'block'
  | 'moveSpeedMul'
  | 'perceptionMul'
  | 'scheduleOverride'
  | 'silentSteps'
  | 'forbidAgent'
  | 'concealed'
  | 'lightRadius'
  | 'surfaceLayer'
  | 'postFx'
  | 'zoneRule'

export type Modifier = {
  sourceRuleId: string
  target: string
  expiresAt: number // Infinity or Number.MAX_SAFE_INTEGER for UNTIL_DISPELLED
  cause: string
  kind?: ModifierKind // defaults to 'allow' for Stage 1 compatibility
  value?: boolean | number | string
  priority?: number
}

export class ModifierStack {
  entries: Modifier[] = []

  // Door passage reduction (v2.3 precedence):
  // 1. Any active 'block' modifier wins (封门优先)
  // 2. Any active 'allow' (or default Stage 1 permit) grants passage
  // 3. Fallback to baseOpen (基础门态)
  resolveDoorPassable(target: string, baseOpen = false): boolean {
    const relevant = this.entries.filter(
      (m) =>
        m.target === target &&
        (m.kind === undefined || m.kind === 'allow' || m.kind === 'block'),
    )
    if (relevant.some((m) => m.kind === 'block')) return false
    if (relevant.some((m) => m.kind === undefined || m.kind === 'allow'))
      return true
    return baseOpen
  }

  hasBlock(target: string): boolean {
    return this.entries.some((m) => m.target === target && m.kind === 'block')
  }

  allows(target: string, baseOpen = false): boolean {
    return this.resolveDoorPassable(target, baseOpen)
  }

  reduceNumeric(
    target: string,
    kind: 'moveSpeedMul' | 'perceptionMul' | 'lightRadius',
    baseValue: number,
  ): number {
    let acc = baseValue
    for (const m of this.entries) {
      if (m.target === target && m.kind === kind && typeof m.value === 'number') {
        acc =
          kind === 'moveSpeedMul' || kind === 'perceptionMul'
            ? acc * m.value
            : acc + m.value
      }
    }
    return acc
  }

  hasBoolean(
    target: string,
    kind: 'concealed' | 'scheduleOverride' | 'silentSteps' | 'forbidAgent',
  ): boolean {
    return this.entries.some(
      (m) => m.target === target && m.kind === kind && Boolean(m.value),
    )
  }

  getByKind(kind: ModifierKind): Modifier[] {
    return this.entries.filter((m) => m.kind === kind)
  }

  remove(sourceRuleId: string) {
    this.entries = this.entries.filter((m) => m.sourceRuleId !== sourceRuleId)
  }
}

export class RuleScope {
  private readonly cleanups: Array<() => void> = []

  constructor(
    readonly id: string,
    private stack: ModifierStack,
  ) {}

  addCleanup(fn: () => void) {
    this.cleanups.push(fn)
  }

  dispose() {
    this.stack.remove(this.id)
    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop()
      fn?.()
    }
  }
}
