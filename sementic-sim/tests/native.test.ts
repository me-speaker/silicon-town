import { describe, it, expect } from 'vitest'
import { World, type Key, type Group } from '../src/engine/world'
import { MockPlatformBridge, WebPlatformBridge } from '../src/platform/bridge'
import { adjudicate } from '../src/semantic/evidence'
import { submitDelivery } from '../src/engine/delivery'
import { FactStore, ModifierStack, RuleScope } from '../src/semantic/state'
import { initialFacts } from '../src/content/m1-validation-level/level'
const start = (group: Group = 'CONTROL', round: 1 | 2 = 1) =>
  new World({ sessionId: 'fixture', seed: 42, group, round })
function press(w: World, key: Key, n = 1) {
  for (let i = 0; i < n; i++) {
    w.advance()
    w.dispatch(key)
  }
}
function walk(w: World, x: number, y: number) {
  const [a, b] = w.position
  press(w, x > a ? 'right' : 'left', Math.abs(x - a))
  press(w, y > b ? 'down' : 'up', Math.abs(y - b))
  expect(w.position).toEqual([x, y])
}
function verify(w: World) {
  walk(w, 11, 5)
  press(w, 'use')
}
function takeReceipt(w: World, y: number) {
  walk(w, 7, y)
  press(w, 'use', 2)
}
function warehouse(w: World) {
  walk(w, 11, 3)
  walk(w, 17, 3)
  expect(w.events.some((e) => e.type === 'warehouse.entered')).toBe(true)
}
function returnToBoat(w: World) {
  walk(w, w.position[0], 3)
  walk(w, 3, 3)
  walk(w, 3, 5)
  press(w, 'use')
}
function replay(group: Group) {
  const w = start(group)
  takeReceipt(w, 3)
  verify(w)
  warehouse(w)
  walk(w, 22, 4)
  press(w, 'use')
  w.advance(151)
  expect(w.modifiers.allows('A')).toBe(false)
  returnToBoat(w)
  expect(w.facts.delivered).toBe(false)
  expect(w.message).toMatch(/乙-17.*甲-04/)
  verify(w)
  warehouse(w)
  walk(w, 17, 4)
  press(w, 'use')
  returnToBoat(w)
  press(w, 'use')
  return w
}
describe('E01 原生取货', () => {
  it.each(['CONTROL', 'EXPERIMENTAL'] as const)(
    '%s 错货换回、内栓退出、一次结算、确定性重演',
    (group) => {
      const w = replay(group)
      expect(w.facts.tea).toBeNull()
      expect(w.facts.delivered).toBe(true)
      const completion = w.events.filter((e) => e.type === 'delivery.completed')
      expect(completion).toHaveLength(1)
      const ancestors = new Set<string>()
      function trace(id: string) {
        if (ancestors.has(id)) return
        ancestors.add(id)
        const e = w.events.find((e) => e.eventId === id)!
        e.upstreamEventIds.forEach(trace)
      }
      trace(completion[0].eventId)
      const types = w.events
        .filter((e) => ancestors.has(e.eventId))
        .map((e) => e.type)
      expect(types).toEqual(
        expect.arrayContaining([
          'receipt.inspected',
          'evidence.accepted',
          'door.unlatched',
          'warehouse.entered',
          'tea.taken',
        ]),
      )
      expect(replay(group).events).toEqual(w.events)
      expect(
        World.restore(JSON.parse(JSON.stringify(w.snapshot()))).events,
      ).toEqual(w.events)
    },
  )
  it('交付系统独立拒绝越距提交', () => {
    const store = new FactStore({ ...initialFacts, tea: 0 })
    submitDelivery(store, 0, 3)
    expect(store.values).toMatchObject({ tea: 0, delivered: false })
  })
})
it('短桥通卸货坪和凹间，侧廊两端均可接近巡守', () => {
  const w = start()
  walk(w, 3, 12)
  walk(w, 10, 12)
  press(w, 'use')
  expect(w.message).toContain('凭当轮提货联')
  walk(w, 24, 12)
  press(w, 'up')
  expect(w.position).toEqual([24, 12])
  walk(w, 24, 13)
  walk(w, 26, 13)
  press(w, 'use')
  expect(w.message).toContain('空茶罐')
  walk(w, 24, 12)
  walk(w, 3, 12)
  walk(w, 3, 5)
  takeReceipt(w, 3)
  verify(w)
  warehouse(w)
  walk(w, 24, 10)
  press(w, 'down')
  expect(w.position).toEqual([24, 10])
})

describe('E02 原生裁决前置', () => {
  it('无凭证、他单真联、本单真联', () => {
    const w = start()
    verify(w)
    expect(w.message).toContain('没有')
    takeReceipt(w, 6)
    verify(w)
    expect(w.message).toContain('单号')
    expect(w.facts.receipt).toBe(1)
    expect(w.modifiers.entries).toHaveLength(0)
    walk(w, 11, 3)
    walk(w, 13, 3)
    press(w, 'right')
    expect(w.position).toEqual([13, 3])
    takeReceipt(w, 3)
    verify(w)
    expect(w.modifiers.allows('A')).toBe(true)
    expect(w.modifiers.allows('B')).toBe(false)
  })
  it('第二轮核验后可经 B 进出同一货库', () => {
    const w = start('CONTROL', 2)
    takeReceipt(w, 6)
    verify(w)
    walk(w, 11, 7)
    walk(w, 17, 7)
    expect(w.modifiers.allows('A')).toBe(false)
    w.advance(150)
    walk(w, 11, 7)
  })
  it('模型传输共用校验器，意图不能替代引擎必检', async () => {
    const input = { target: 'clerk', text: '出示提货联', itemId: 'slip0' }
    const mock = new MockPlatformBridge()
    const intent = await mock.identify(input)
    expect(await mock.identify(input)).toEqual(intent)
    await expect(
      new WebPlatformBridge(async () => ({
        ...intent,
        success: true,
      })).identify(input),
    ).rejects.toThrow()
    const base = {
      distance: 1,
      heldId: 'slip0',
      authentic: true,
      serial: '甲-04',
      expectedSerial: '甲-04',
      receiptLot: 0,
      targetLot: 0,
      door: 'A',
    }
    for (const patch of [
      { distance: 3 },
      { heldId: 'slip1' },
      { authentic: false },
      { serial: '乙-17' },
      { targetLot: 1 },
    ]) {
      expect(adjudicate({ ...base, ...patch }, intent).ok).toBe(false)
    }
  })
  it('面板暂停输入与许可，作用域清理仅影响属主', () => {
    const w = start()
    takeReceipt(w, 3)
    verify(w)
    const tick = w.clock.tick
    w.clock.setPanel('input', true)
    w.clock.setPanel('quote', true)
    w.clock.setPanel('input', false)
    w.advance(500)
    w.dispatch('down')
    expect(w.position).toEqual([11, 5])
    expect(w.clock.tick).toBe(tick)
    w.clock.setPanel('quote', false)
    w.advance(150)
    expect(w.modifiers.entries).toHaveLength(0)
    expect(w.facts.receipt).toBe(0)
    const stack = new ModifierStack()
    stack.entries = ['a', 'b'].map((sourceRuleId) => ({
      sourceRuleId,
      target: 'A',
      expiresAt: 1,
      cause: 'e',
    }))
    new RuleScope('a', stack).dispose()
    expect(stack.entries.map((m) => m.sourceRuleId)).toEqual(['b'])
  })
})
