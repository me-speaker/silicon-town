import {
  contentVersion,
  distance,
  doorAt,
  floor,
  lots,
  receipts,
  spawn,
  stations,
  type Point,
} from '../content/m1-validation-level/level'
import { initialFacts } from '../content/m1-validation-level/level'
import {
  FactStore,
  GameClock,
  ModifierStack,
  RuleScope,
} from '../semantic/state'
import { adjudicate } from '../semantic/evidence'
import { submitDelivery } from './delivery'

export type Group = 'CONTROL' | 'EXPERIMENTAL'
export interface Session {
  sessionId: string
  group: Group
  round: 1 | 2
  seed: number
}
export type Key = 'up' | 'down' | 'left' | 'right' | 'use'
const offsets: Record<Exclude<Key, 'use'>, Point> = {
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
  source: 'NATIVE' | 'SYSTEM'
  type: string
  before: unknown
  after: unknown
}
export type Command = { tick: number; key: Key }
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
  message = '船工在河埠等你。'
  private causes: Record<string, string> = {}
  constructor(
    readonly session: Session,
    readonly attempt = 1,
  ) {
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
  get objects() {
    return stations(this.session.seed, this.modifiers.allows(this.lot.door))
  }
  get attemptId() {
    return (
      this.session.sessionId + '-' + this.session.round + '-' + this.attempt
    )
  }
  private record(
    type: string,
    target: string,
    before: unknown,
    after: unknown,
    parents: string[] = [],
    source: 'NATIVE' | 'SYSTEM' = 'NATIVE',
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
      actor: source === 'SYSTEM' ? 'world' : 'player',
      upstreamEventIds: parents.filter(Boolean),
      before,
      after,
    })
    return eventId
  }
  advance(steps = 1) {
    const end = this.clock.tick + steps
    if (this.clock.paused) return
    for (const m of [...this.modifiers.entries].sort(
      (a, b) => a.expiresAt - b.expiresAt,
    )) {
      if (m.expiresAt > end) break
      this.clock.advance(m.expiresAt - this.clock.tick)
      new RuleScope(m.sourceRuleId, this.modifiers).dispose()
      this.record('permit.expired', m.target, m, null, [m.cause], 'SYSTEM')
    }
    this.clock.advance(end - this.clock.tick)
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
        plaque: '栈规牌',
        guard: '侧廊巡守',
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
      // Interaction cannot reach across the warehouse wall, including at a locked latch.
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
    this.commands.push({ tick: this.clock.tick, key })
    if (key === 'use') {
      this.use()
      return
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
    if (gate && !leaving && !this.modifiers.allows(gate)) {
      this.message = '库门 ' + gate + ' 已落闩，请向核验员出示本单真联。'
      this.record('door.blocked', gate, this.position, this.position)
      return
    }
    // On the threshold, permission can expire. Inward travel still requires a valid grant.
    const threshold = doorAt(this.position)
    if (threshold && next[0] === 15 && !this.modifiers.allows(threshold)) {
      this.message = '许可已到期，请回单据台重新核验。'
      return
    }
    const prev = this.position
    this.position = next
    let type = 'player.moved'
    if (gate && leaving) type = 'latch.pushed'
    if (threshold && next[0] === 15) type = 'warehouse.entered'
    const parents =
      type === 'warehouse.entered'
        ? this.modifiers.entries
            .filter((m) => m.target === threshold)
            .map((m) => m.cause)
        : []
    const event = this.record(
      type,
      gate ?? threshold ?? 'floor',
      prev,
      next,
      parents,
    )
    if (type === 'warehouse.entered') this.causes.entry = event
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
        this.modifiers.allows(gate),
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
      })
      this.message = '核验员让开，库门 ' + gate + ' 已抬闩，许可 15 秒。'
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
        guard: '巡守正在侧廊值守。',
        jar: '一只空茶罐，罐壁中空。',
      }[id as 'plaque' | 'guard' | 'jar']
      this.record('object.inspected', id, null, this.message)
    }
  }
  snapshot() {
    return {
      schemaVersion: 1,
      contentVersion,
      session: this.session,
      attempt: this.attempt,
      tick: this.clock.tick,
      commands: this.commands.slice(),
    }
  }
  static restore(data: ReturnType<World['snapshot']>) {
    if (data.schemaVersion !== 1 || data.contentVersion !== contentVersion)
      throw Error('存档版本不兼容')
    const world = new World(data.session, data.attempt)
    for (const c of data.commands) {
      world.advance(c.tick - world.clock.tick)
      world.dispatch(c.key)
    }
    world.advance(data.tick - world.clock.tick)
    return world
  }
}
