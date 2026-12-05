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
export type Modifier = {
  sourceRuleId: string
  target: string
  expiresAt: number
  cause: string
}
export class ModifierStack {
  entries: Modifier[] = []
  allows(target: string) {
    return this.entries.some((m) => m.target === target)
  }
  remove(sourceRuleId: string) {
    this.entries = this.entries.filter((m) => m.sourceRuleId !== sourceRuleId)
  }
}
export class RuleScope {
  constructor(
    readonly id: string,
    private stack: ModifierStack,
  ) {}
  dispose() {
    this.stack.remove(this.id)
  }
}
