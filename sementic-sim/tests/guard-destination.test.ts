import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { World } from '../src/engine/world'
import {
  MockPlatformBridge,
  createLivePlatformBridge,
} from '../src/platform/bridge'
import { bindSchedule } from '../src/semantic/schedule'
import { anchors, anchorAt } from '../src/content/m1-validation-level/anchors'
import { createSemanticProxyRouter } from '../server-proxy/geminiRouter'

const generateContent = vi.hoisted(() => vi.fn())
vi.mock('@google/genai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@google/genai')>()),
  GoogleGenAI: class {
    models = { generateContent }
  },
}))

describe('短桥相对地点调度', () => {
  const clause = '我发出叫声，吸引侧廊守卫过来查看'
  let server: Server
  let api: string
  beforeAll(async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-only')
    generateContent.mockResolvedValue({
      text: JSON.stringify({
        status: 'COMPILED',
        title: '查看声源',
        domain: 'SCHEDULE_OVERRIDE',
        effectOp: 'agent_patch_schedule',
        effectDesc: '巡守前往凹间',
        triggerDesc: '立即生效',
      }),
    })
    const app = express()
    app.use(express.json())
    app.use('/api/semantic', createSemanticProxyRouter())
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    api =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/api/semantic'
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    )
  })
  it.each(['mock', 'proxy'])(
    '%s 从条款、确认卡到实际到达引用同一个锚点',
    async (route) => {
      const world = new World({
        sessionId: 'bridge-call',
        group: 'EXPERIMENTAL',
        seed: 42,
        round: 1,
      })
      world.position = [10, 12]
      const bridge =
        route === 'mock'
          ? new MockPlatformBridge()
          : createLivePlatformBridge(api)
      const draft = await world.draftLaw(bridge, clause, 'A', {
        triggerZoneId: 'short_bridge',
      })
      expect(draft.ok).toBe(true)
      if (!draft.ok) throw Error(draft.reason)
      expect(world.lawTemplates.exportSnapshots()[0].schedule?.effect).toEqual({
        op: 'SET_GOAL',
        destinationAnchorId: 'short_bridge',
      })
      expect(draft.quote.effectDesc).toContain('短桥')
      expect(draft.quote.effectDesc).not.toContain('凹间')
      expect(draft.quote.triggerDesc).toContain('在短桥发出声响后触发')
      if (route === 'proxy') {
        expect(
          JSON.parse(generateContent.mock.lastCall![0].contents),
        ).toMatchObject({
          playerCurrentAnchorId: 'short_bridge',
          triggerZoneId: 'short_bridge',
        })
      }
      expect(world.confirmLawCast(draft.quote.castRequestId).ok).toBe(true)
      world.advance(5)
      expect(world.guardState.mode).toBe('PATROL')
      world.emitStimulus([2, 5], 'SOUND', 1, {
        targetId: 'player',
        source: 'NATIVE',
      })
      expect(world.guardState.mode).toBe('PATROL')
      world.emitStimulus(world.position, 'SOUND', 1, { targetId: 'jar' })
      expect(world.guardState.mode).toBe('PATROL')
      const saved = World.restoreFromSave(world.exportSave())
      if (!saved.ok) throw Error(saved.error)
      const resumed = saved.world
      resumed.dispatch('call')
      expect(resumed.guardState.targetPos).toEqual(anchors.short_bridge.point)
      expect(resumed.guardState.pos).not.toEqual(anchors.short_bridge.point)
      resumed.advance(60)
      expect(resumed.guardState.pos).toEqual(anchors.short_bridge.point)
      expect(resumed.events.some((e) => e.type === 'guard.moved')).toBe(true)
      expect(resumed.events.some((e) => e.type === 'guard.arrived')).toBe(true)
      expect(resumed.canCallGuard).toBe(false)
    },
  )

  it.each(['过来', '到这里', '来我这边', '过来查看'])(
    '%s 优先绑定明确触发区，否则使用当前地点',
    (word) => {
      const text = '让守卫' + word
      expect(
        bindSchedule(text, { playerCurrentAnchorId: 'pier' }).effect
          .destinationAnchorId,
      ).toBe('pier')
      expect(
        bindSchedule(text, {
          playerCurrentAnchorId: 'pier',
          triggerZoneId: 'short_bridge',
        }).effect.destinationAnchorId,
      ).toBe('short_bridge')
      expect(() => bindSchedule(text, {})).toThrow()
    },
  )
  it('缺少目的地时拒绝报价，明确的地点可以独立绑定', async () => {
    const w = new World({
      sessionId: 'no-default',
      group: 'EXPERIMENTAL',
      seed: 42,
      round: 1,
    })
    const bridge = new MockPlatformBridge()
    expect((await w.draftLaw(bridge, '让巡守离岗去休息', 'A')).ok).toBe(false)
    for (const [id, name] of [
      ['pier', '河埠'],
      ['short_bridge', '短桥'],
    ] as const) {
      const d = await w.draftLaw(bridge, '让巡守去' + name, 'guard')
      expect(d.ok && d.quote.effectDesc.includes(name)).toBe(true)
      expect(anchorAt(anchors[id].point)).toBe(id)
    }
    expect(() =>
      bindSchedule('我在北塔发出叫声，让守卫过来', {
        triggerZoneId: 'short_bridge',
      }),
    ).toThrow()
    expect(w.lawTemplates.exportSnapshots()).toHaveLength(2)
  })
})
