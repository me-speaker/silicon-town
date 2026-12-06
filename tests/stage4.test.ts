import { describe, expect, it } from 'vitest'
import { World, type Key } from '../src/engine/world'
import {
  createLivePlatformBridge,
  MockPlatformBridge,
  OfflineBridgeError,
} from '../src/platform/bridge'
import {
  buildPlaytestExport,
  extractDeliveryCausalPath,
} from '../src/semantic/export'
import { TrackASkillCache } from '../src/semantic/cache'
import { TrackBLawTemplateCache } from '../src/semantic/laws'
import {
  GUARD_CONFIG,
  ROUND_VARIANTS,
  stations,
} from '../src/content/m1-validation-level/level'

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

describe('M1 阶段 4 验收（E09 两组计数、变体冻结、藏身货箱与云端代理降级）', () => {
  it('E09：A 组原生举证与 B 组自然语言举证同初态归出同一因果路径、均可回放完成、且仅 B 组附带审计日志', async () => {
    const seed = 42
    const bridge = new MockPlatformBridge()

    // --- A 组（对照组 CONTROL）：原生键盘操作举证取茶交付 ---
    const worldA = new World({
      sessionId: 'player-a-secret-id',
      group: 'CONTROL',
      round: 1,
      seed,
    })
    walk(worldA, 7, 3)
    press(worldA, 'use', 2) // 查验并拿起 slip0
    walk(worldA, 11, 5)
    press(worldA, 'use') // 原生出示真联
    walk(worldA, 11, 3)
    walk(worldA, 17, 3) // 进入货库
    walk(worldA, 17, 4)
    press(worldA, 'use') // 拿取水纹茶包 tea0
    walk(worldA, 17, 3)
    walk(worldA, 3, 3)
    walk(worldA, 3, 5)
    press(worldA, 'use') // 交回船边
    expect(worldA.facts.delivered).toBe(true)

    // --- B 组（实验组 EXPERIMENTAL）：完全相同初态，用自然语言“把我的提货联给他看”举证 ---
    const worldB = new World({
      sessionId: 'player-b-secret-id',
      group: 'EXPERIMENTAL',
      round: 1,
      seed,
    })
    walk(worldB, 7, 3)
    press(worldB, 'use', 2)
    walk(worldB, 11, 5)
    const trackARes = await worldB.executeTrackAInput(
      bridge,
      'clerk',
      '把我的提货联给他看',
    )
    expect(trackARes.status).toBe('EXECUTED')
    walk(worldB, 11, 3)
    walk(worldB, 17, 3)
    walk(worldB, 17, 4)
    press(worldB, 'use')
    walk(worldB, 17, 3)
    walk(worldB, 3, 3)
    walk(worldB, 3, 5)
    press(worldB, 'use')
    expect(worldB.facts.delivered).toBe(true)

    // 构建匿名试玩导出包
    const exportA = buildPlaytestExport({
      events: worldA.events,
      replaySnapshot: worldA.snapshot(),
      auditRecords: worldA.auditLog.all,
    })
    const exportB = buildPlaytestExport({
      events: worldB.events,
      replaySnapshot: worldB.snapshot(),
      auditRecords: worldB.auditLog.all,
    })

    // 1. 匿名场次代号保护
    expect(exportA.anonymousSessionId).toMatch(/^ANON-[0-9A-F]{8}$/)
    expect(exportB.anonymousSessionId).toMatch(/^ANON-[0-9A-F]{8}$/)
    expect(exportA.anonymousSessionId).not.toContain('player-a')
    expect(exportB.anonymousSessionId).not.toContain('player-b')

    // 2. 两组世界事件逆查归出完全一致的有效因果路径
    const pathA = extractDeliveryCausalPath(exportA.worldEvents)
    const pathB = extractDeliveryCausalPath(exportB.worldEvents)
    expect(pathA.completed).toBe(true)
    expect(pathB.completed).toBe(true)
    expect(pathA.canonicalCausalPath).toEqual([
      'receipt.inspected',
      'receipt.taken',
      'evidence.accepted',
      'door.unlatched',
      'warehouse.entered',
      'tea.taken',
      'delivery.completed',
    ])
    expect(pathB.canonicalCausalPath).toEqual(pathA.canonicalCausalPath)

    // 3. 两份记录均可确定性回放到目标完成（无需再调大模型）
    const replayedA = World.restore(
      JSON.parse(JSON.stringify(exportA.replaySnapshot)),
    )
    const replayedB = World.restore(
      JSON.parse(JSON.stringify(exportB.replaySnapshot)),
    )
    expect(replayedA.facts.delivered).toBe(true)
    expect(replayedB.facts.delivered).toBe(true)

    // 4. 严格分组隔离：仅实验组（B 组）附带 InteractionAuditLog，对照组（A 组）不包含
    expect(exportA.interactionAuditLog).toBeUndefined()
    expect(exportB.interactionAuditLog).toBeDefined()
    expect(exportB.interactionAuditLog!.length).toBeGreaterThanOrEqual(1)
    expect(exportB.interactionAuditLog![0].rawPlayerInput).toBe(
      '把我的提货联给他看',
    )
    expect(exportB.interactionAuditLog![0].executionStatus).toBe('EXECUTED')
    expect(exportB.interactionAuditLog![0].modelCalls).toBe(1)
  })

  it('冻结两轮同构变体与重试本轮机制：对照组与实验组初态一致，重试重置世界状态但保留已习得技能与模板', async () => {
    expect(ROUND_VARIANTS[1].targetDoor).toBe('A')
    expect(ROUND_VARIANTS[2].targetDoor).toBe('B')
    expect(ROUND_VARIANTS[1].targetSerial).not.toBe(ROUND_VARIANTS[2].targetSerial)
    expect(ROUND_VARIANTS[1].primaryResonator).not.toBe(
      ROUND_VARIANTS[2].primaryResonator,
    )
    expect(ROUND_VARIANTS[1].nativeActions).toEqual(
      ROUND_VARIANTS[2].nativeActions,
    )

    // 对照组与实验组同种子加载完全相同的初态站位
    const ctrl = new World({ sessionId: 's', group: 'CONTROL', round: 2, seed: 7 })
    const exp = new World({
      sessionId: 's',
      group: 'EXPERIMENTAL',
      round: 2,
      seed: 7,
    })
    expect(ctrl.objects).toEqual(exp.objects)
    expect(ctrl.lot).toEqual(exp.lot)
    expect(stations(7, false)).toHaveProperty('crate')

    // 重试本轮：独立 attemptId，重置门态/库存/印记/刻度，保留已习得技能与法则模板
    const sharedSkills = new TrackASkillCache()
    const sharedTemplates = new TrackBLawTemplateCache()
    const bridge = new MockPlatformBridge()

    const attempt1 = new World(
      { sessionId: 'retry-s', group: 'EXPERIMENTAL', round: 1, seed: 42 },
      1,
      sharedSkills,
      sharedTemplates,
    )
    walk(attempt1, 3, 12)
    walk(attempt1, 25, 12)
    walk(attempt1, 25, 13)
    await attempt1.executeTrackAInput(bridge, 'jar', '敲一下空茶罐')
    const draft = await attempt1.draftLaw(bridge, '封门15秒', 'A')
    expect(draft.ok).toBe(true)
    if (draft.ok) attempt1.confirmLawCast(draft.quote.castRequestId)
    expect(attempt1.sealsRemaining).toBe(2)

    attempt1.dispose()
    const attempt2 = new World(
      attempt1.session,
      attempt1.attempt + 1,
      sharedSkills,
      sharedTemplates,
    )
    expect(attempt2.attemptId).not.toBe(attempt1.attemptId)
    expect(attempt2.clock.tick).toBe(0)
    expect(attempt2.sealsRemaining).toBe(4)
    expect(attempt2.modifiers.entries).toHaveLength(0)
    expect(attempt2.facts.receipt).toBeNull()
    expect(attempt2.facts.tea).toBeNull()
    expect(attempt2.getCachedSkillsFor('bell')).toHaveLength(1)
    expect(attempt2.getSavedTemplateViews()).toHaveLength(1)
  })

  it('主地图卸货坪茶木货箱挂接 hideable 标签：可轨一藏身躲避视线、移动自动现身并固化技能', async () => {
    const bridge = new MockPlatformBridge()
    const world = new World({
      sessionId: 'hide-test',
      group: 'EXPERIMENTAL',
      round: 1,
      seed: 42,
    })

    // 走到卸货坪茶木货箱旁 [19, 13]
    walk(world, 3, 12)
    walk(world, 19, 12)
    walk(world, 19, 13)
    expect(world.getTags('crate')).toContain('hideable')

    const hideRes = await world.executeTrackAInput(bridge, 'crate', '躲进货箱里')
    expect(hideRes.status).toBe('EXECUTED')
    expect(world.isPlayerConcealed).toBe(true)
    expect(world.getCachedSkillsFor('crate')).toHaveLength(1)

    // 藏身状态下巡守视线不会将玩家请回
    world.position = [24, 10]
    world.guardState.pos = [24, 12]
    world.guardState.facing = [0, -1]
    expect(world.checkGuardVision()).toBe(false)

    // 玩家移动时自动退出藏身状态并释放 RuleScope
    world.position = [19, 13]
    world.dispatch('left')
    expect(world.isPlayerConcealed).toBe(false)
    expect(world.position).toEqual([18, 13])
  })

  it('WebPlatformBridge 对接代理的断网降级、恢复重试、共用 Zod 拦截及 FAST_CHAT 私有认知隔离', async () => {
    // 1. 模拟服务端 503 断连 -> 自动触发 OfflineBridgeError 与 isOfflineDegraded
    let failNext = true
    const capturedRequests: Array<{ url: string; body: unknown }> = []
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) : null
      capturedRequests.push({ url, body })
      if (failNext) {
        return new Response(
          JSON.stringify({
            error: '模型服务暂不可达',
            code: 'UPSTREAM_UNAVAILABLE',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/npc-chat')) {
        return new Response(
          JSON.stringify({ reply: '方才只听见东面传来一声轻响，并未见人影。' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      // Return malformed schema to prove live bridge enforces the same Zod validator
      return new Response(
        JSON.stringify({ kind: 'INTENT', intent: { badField: true } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const liveBridge = createLivePlatformBridge('/api/semantic', 5000, fakeFetch)
    const world = new World({
      sessionId: 'proxy-test',
      group: 'EXPERIMENTAL',
      round: 1,
      seed: 42,
    })

    // 断连进入降级冻结
    const offlineAttempt = await world.executeTrackAInput(
      liveBridge,
      'jar',
      '敲一下罐子',
    )
    expect(offlineAttempt.status).toBe('REJECTED')
    if (offlineAttempt.status === 'REJECTED') {
      expect(offlineAttempt.offline).toBe(true)
    }
    expect(world.isOfflineDegraded).toBe(true)

    // 恢复在线后：FAST_CHAT 仅注入 NPC 私有认知，不包含任何客观 FactStore
    failNext = false
    world.cognition.recordHeardStimulus('guard', {
      tick: 10,
      pos: [26, 13],
      witnessedActor: false,
      sourceObjectId: 'jar',
      actorId: null,
    })
    const npcReply = await world.chatWithAgent(
      liveBridge,
      'guard',
      '你刚才听到什么了？',
    )
    expect(npcReply).toContain('轻响')
    expect(world.isOfflineDegraded).toBe(false)

    const npcReq = capturedRequests.find((r) => r.url.endsWith('/npc-chat'))!
    expect(npcReq).toBeDefined()
    expect(npcReq.body).not.toHaveProperty('facts')
    expect(npcReq.body).not.toHaveProperty('receipt')
    expect(npcReq.body).toHaveProperty('beliefSnapshot.agentId', 'guard')
    expect(GUARD_CONFIG.homePost).toEqual([24, 11])

    // 服务端返回非法结构时，客户端 WebPlatformBridge 共用 Zod 校验器严格拒绝
    await expect(
      liveBridge.identifyTrackA({
        text: '敲罐子',
        targetId: 'jar',
        targetName: '空茶罐',
        targetTags: ['resonator'],
        heldItemId: null,
      }),
    ).rejects.toThrow()

    // 明确验证 OfflineBridgeError 类型
    liveBridge.setOffline(true)
    await expect(
      liveBridge.compileTrackB({
        rawClause: '封门15秒',
        targetId: 'A',
        targetName: '库门 A',
        targetTags: ['door'],
      }),
    ).rejects.toBeInstanceOf(OfflineBridgeError)
  })
})
