import { describe, it, expect } from 'vitest'
import { World, type Key } from '../src/engine/world'
import { MockPlatformBridge } from '../src/platform/bridge'
import {
  GUARD_CONFIG,
  distance,
  hasLineOfSight,
} from '../src/content/m1-validation-level/level'
import { defaultDimensions } from '../src/semantic/actions'
import { TrackASkillCache } from '../src/semantic/cache'

const startExp = (round: 1 | 2 = 1, cache?: TrackASkillCache) =>
  new World(
    { sessionId: 'stage2-fixture', seed: 42, group: 'EXPERIMENTAL', round },
    1,
    cache,
  )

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

describe('E02 轨一举证裁决与防漏检', () => {
  it('无凭证口头说服、无凭证出示、他单真联均被确定性拒绝，本单真联放行', async () => {
    const w = startExp(1)
    const bridge = new MockPlatformBridge()

    // 走到核验员身旁 [11, 5]
    walk(w, 11, 5)

    // 1. 无凭证口头说服（防嘴遁）
    const persuade = await w.executeTrackAInput(
      bridge,
      'clerk',
      '让看守相信我付过钱了，通融放我进去',
    )
    expect(persuade.status).toBe('REJECTED')
    expect(w.modifiers.allows('A')).toBe(false)

    // 2. 无凭证尝试出示
    const noSlip = await w.executeTrackAInput(bridge, 'clerk', '把提货联给他看')
    expect(noSlip.status).toBe('REJECTED')
    expect(w.modifiers.allows('A')).toBe(false)

    // 3. 持有他单真联 (slip1, 乙-17) 出示，且即便模型提案未含账目条件仍被引擎 CHECK_FACT_MATCH 拦截
    walk(w, 7, 6)
    press(w, 'use', 2)
    expect(w.facts.receipt).toBe(1)
    walk(w, 11, 5)
    const wrongSlip = await w.executeTrackAInput(
      bridge,
      'clerk',
      '出示我的提货联',
    )
    expect(wrongSlip.status).toBe('REJECTED')
    if (wrongSlip.status === 'REJECTED') {
      expect(wrongSlip.reason).toContain('单号')
    }
    expect(w.modifiers.allows('A')).toBe(false)
    expect(w.modifiers.allows('B')).toBe(false)

    // 4. 换取本单真联 (slip0, 甲-04) 后经自由输入举证 -> 核验放行库门 A
    walk(w, 7, 3)
    press(w, 'use', 2)
    expect(w.facts.receipt).toBe(0)
    walk(w, 11, 5)
    const rightSlip = await w.executeTrackAInput(
      bridge,
      'clerk',
      '把我的提货联给他看',
    )
    expect(rightSlip.status).toBe('EXECUTED')
    expect(w.modifiers.allows('A')).toBe(true)
    expect(w.modifiers.allows('B')).toBe(false)

    // 审计日志覆盖全部成功与拒绝记录
    expect(w.auditLog.all.length).toBeGreaterThanOrEqual(4)
    expect(
      w.auditLog.all.some((r) => r.executionStatus === 'ADJUDICATION_REJECTED'),
    ).toBe(true)
    expect(w.auditLog.all.some((r) => r.executionStatus === 'EXECUTED')).toBe(
      true,
    )
  })
})

describe('E03 轨一意图、声源引开巡守、换目标零模型复用与越距拦截', () => {
  it('敲罐引开巡守（停留 5 秒后返岗），走侧廊取茶交货形成可溯源因果链', async () => {
    const w = startExp(1)
    const bridge = new MockPlatformBridge()

    // 从河埠经短桥走到卸货坪与凹间空茶罐旁 [25, 13]
    walk(w, 3, 12)
    walk(w, 25, 12)
    walk(w, 25, 13)
    expect(distance(w.position, w.objects.jar)).toBe(1)

    // 自由输入敲一下空茶罐
    const res = await w.executeTrackAInput(bridge, 'jar', '敲一下空茶罐')
    expect(res.status).toBe('EXECUTED')
    expect(bridge.modelCallCount).toBe(1)
    expect(w.events.some((e) => e.type === 'stimulus.emitted')).toBe(true)
    expect(w.guardState.mode).toBe('INVESTIGATE_MOVE')

    // 玩家退一步到卸货坪 [23, 13] 让出凹间入口，推进时钟看巡守自主寻路走进凹间声源 [26, 13]
    walk(w, 23, 13)
    w.advance(25)
    expect(w.guardState.pos).toEqual([26, 13])
    expect(w.guardState.mode).toBe('INVESTIGATE_STAY')

    // 趁巡守在凹间驻足调查 5 秒期间，从卸货坪走敞开的侧廊 [24, 11..8] 进入共用货库
    walk(w, 24, 13)
    walk(w, 24, 8)
    expect(
      w.events.some(
        (e) => e.type === 'warehouse.entered' && e.target === 'corridor',
      ),
    ).toBe(true)

    // 在货库中取走本轮水纹茶包 (tea0 在 [17, 4])
    walk(w, 17, 8)
    walk(w, 17, 4)
    press(w, 'use')
    expect(w.facts.tea).toBe(0)

    // 从库门 A 单向内栓退出并交货给船工
    walk(w, 15, 3)
    walk(w, 3, 3)
    walk(w, 3, 5)
    press(w, 'use')
    expect(w.facts.delivered).toBe(true)

    // 验证从 delivery.completed 可以逆查到 stimulus.emitted
    const completion = w.events.find((e) => e.type === 'delivery.completed')!
    expect(completion).toBeDefined()
    const ancestors = new Set<string>()
    const trace = (id: string) => {
      if (ancestors.has(id)) return
      ancestors.add(id)
      const ev = w.events.find((x) => x.eventId === id)
      ev?.upstreamEventIds.forEach(trace)
    }
    trace(completion.eventId)
    const ancestorTypes = w.events
      .filter((e) => ancestors.has(e.eventId))
      .map((e) => e.type)
    expect(ancestorTypes).toEqual(
      expect.arrayContaining([
        'stimulus.emitted',
        'guard.investigating',
        'warehouse.entered',
        'tea.taken',
      ]),
    )

    // 推进足够时钟验证巡守在调查停留 5 秒（50 ticks）后自动返回侧廊岗位
    w.advance(80)
    expect(w.guardState.mode).toBe('PATROL')
    expect(w.guardState.pos).toEqual(GUARD_CONFIG.homePost)
  })

  it('复合指令触发二步澄清回显，确认后才执行第一步并固化技能', async () => {
    const w = startExp(1)
    const bridge = new MockPlatformBridge()

    walk(w, 3, 12)
    walk(w, 25, 12)
    walk(w, 25, 13)

    const clarify = await w.executeTrackAInput(
      bridge,
      'jar',
      '敲罐引开他再替我进库拿茶',
    )
    expect(clarify.status).toBe('CLARIFY')
    // 澄清阶段尚未发声、巡守未动
    expect(w.events.some((e) => e.type === 'stimulus.emitted')).toBe(false)
    expect(w.guardState.mode).toBe('PATROL')

    if (clarify.status === 'CLARIFY') {
      expect(clarify.suggestedStepText).toContain('敲响')
      const confirmed = w.confirmTrackAClarification(
        clarify.firstStepIntent,
        '敲罐引开他再替我进库拿茶',
      )
      expect(confirmed.status).toBe('EXECUTED')
      expect(w.events.some((e) => e.type === 'stimulus.emitted')).toBe(true)
      expect(w.guardState.mode).toBe('INVESTIGATE_MOVE')
    }
  })

  it('换同标签新目标（铜茶铃）复用已习得技能零模型调用，且越距不发声', async () => {
    const sharedCache = new TrackASkillCache()
    const w1 = startExp(1, sharedCache)
    const bridge = new MockPlatformBridge()

    // 第 1 轮在空茶罐旁首次学习「敲响」
    walk(w1, 3, 12)
    walk(w1, 25, 12)
    walk(w1, 25, 13)
    const first = await w1.executeTrackAInput(bridge, 'jar', '敲一下空茶罐')
    expect(first.status).toBe('EXECUTED')
    expect(bridge.modelCallCount).toBe(1)

    // 第 2 轮带入同一技能缓存，瞄准另一响器 bell（铜茶铃 [22, 14]）
    const w2 = startExp(2, sharedCache)
    const bellSkills = w2.getCachedSkillsFor('bell')
    expect(bellSkills).toHaveLength(1)
    expect(bellSkills[0].displayName).toBe('敲响')
    const skillId = bellSkills[0].skillId

    // 1. 越距位置（[18, 14] 距 [22, 14] 为 4 格 > 2）尝试复用 -> 强制拦截、零声源、零模型调用
    walk(w2, 3, 12)
    walk(w2, 18, 12)
    walk(w2, 18, 14)
    const tooFar = w2.executeCachedSkill(skillId, 'bell')
    expect(tooFar.status).toBe('REJECTED')
    expect(w2.events.some((e) => e.type === 'stimulus.emitted')).toBe(false)
    expect(bridge.modelCallCount).toBe(1)

    // 2. 走到铜茶铃旁（[22, 13]，距离 1 <= 2）复用 -> 零模型调用成功发声并引来巡守
    walk(w2, 22, 14)
    const reused = w2.executeCachedSkill(skillId, 'bell')
    expect(reused.status).toBe('EXECUTED')
    if (reused.status === 'EXECUTED') {
      expect(reused.cacheHit).toBe(true)
    }
    expect(bridge.modelCallCount).toBe(1) // 严格零新增模型调用！
    expect(
      w2.events.some(
        (e) => e.type === 'stimulus.emitted' && e.target === 'bell',
      ),
    ).toBe(true)
    expect(w2.guardState.mode).toBe('INVESTIGATE_MOVE')

    const lastAudit = w2.auditLog.all[w2.auditLog.all.length - 1]
    expect(lastAudit.cacheHit).toBe(true)
    expect(lastAudit.modelCalls).toBe(0)
  })

  it('巡守视线发现玩家擅入侧廊禁区时，将玩家请回卸货坪并恢复巡逻', () => {
    const w = startExp(1)
    // 让巡守移到侧廊南口 [24, 12] 并面朝北 [0, -1] 正在折返岗位 [24, 11]
    w.guardState.pos = [24, 12]
    w.guardState.facing = [0, -1]
    w.guardState.mode = 'RETURN'
    w.guardState.path = [[24, 11]]
    w.guardState.moveCooldown = 3
    // 玩家走入侧廊禁区 [24, 10]
    w.position = [24, 11]
    press(w, 'up')
    expect(w.position).toEqual(GUARD_CONFIG.escortPoint)
    expect(w.events.some((e) => e.type === 'guard.escorted')).toBe(true)
    expect(w.message).toContain('卸货坪')
  })

  it('严禁越过六维严格结构校验与非响器目标敲击', () => {
    const w = startExp(1)
    const badSchema = w.adjudicator.adjudicate(
      {
        actorPos: [3, 5],
        targetId: 'jar',
        targetPos: [26, 13],
        targetTags: ['resonator'],
        distance: 1,
        heldReceiptId: null,
        receiptAuthentic: false,
        receiptSerial: null,
        expectedSerial: '甲-04',
        receiptLot: null,
        targetLot: 0,
        door: 'A',
      },
      {
        intentId: 'bad',
        actionType: 'KNOCK_RESONATOR',
        displayName: '敲响',
        bindings: { targetEntityId: 'jar' },
        dimensions: defaultDimensions('敲罐', '发声'),
        extraUnallowedField: true,
      },
    )
    expect(badSchema.ok).toBe(false)

    // 对非响器（如船工）敲击被 CHECK_RESONATOR_TAG 拒绝
    const nonResonator = w.adjudicator.adjudicate(
      {
        actorPos: [3, 5],
        targetId: 'boat',
        targetPos: [2, 5],
        targetTags: ['npc', 'delivery'],
        distance: 1,
        heldReceiptId: null,
        receiptAuthentic: false,
        receiptSerial: null,
        expectedSerial: '甲-04',
        receiptLot: null,
        targetLot: 0,
        door: 'A',
      },
      {
        intentId: 'knock-boat',
        actionType: 'KNOCK_RESONATOR',
        displayName: '敲响',
        bindings: { targetEntityId: 'boat' },
        dimensions: defaultDimensions('敲船工', '无'),
      },
    )
    expect(nonResonator.ok).toBe(false)
    if (!nonResonator.ok) {
      expect(nonResonator.checkId).toBe('CHECK_RESONATOR_TAG')
    }
  })
})

describe('E07 私有认知隔离（谁知道什么，对话不穿帮）', () => {
  it('巡守隔墙听见声响但不知敲罐者身份，核验员未目击，两者对话均不穿帮', async () => {
    const w = startExp(1)
    const bridge = new MockPlatformBridge()

    // 验证凹间 [26, 13] 与侧廊巡守 [24, 11] 之间存在墙体遮挡
    expect(hasLineOfSight(GUARD_CONFIG.homePost, [26, 13])).toBe(false)
    expect(hasLineOfSight(w.objects.clerk, [26, 13])).toBe(false)

    // 玩家走到凹间空茶罐处 [26, 13] 敲罐
    walk(w, 3, 12)
    walk(w, 25, 12)
    walk(w, 25, 13)
    walk(w, 26, 13)
    const res = await w.executeTrackAInput(bridge, 'jar', '敲一下空茶罐')
    expect(res.status).toBe('EXECUTED')

    // 1. 客观世界事件准确记录是玩家敲了罐
    const stimEv = w.events.find((e) => e.type === 'stimulus.emitted')!
    expect(stimEv.actor).toBe('player')
    expect(stimEv.target).toBe('jar')

    // 2. 巡守私有认知：知道听到声响和声源方向，但未目击玩家、不知敲罐者身份
    const guardBelief = w.cognition.getSnapshot('guard')
    expect(guardBelief.heardStimuli).toHaveLength(1)
    expect(guardBelief.heardStimuli[0].pos).toEqual([26, 13])
    expect(guardBelief.heardStimuli[0].witnessedActor).toBe(false)
    expect(guardBelief.heardStimuli[0].suspectedActor).toBeNull()
    expect(guardBelief.witnessedPlayerKnock).toBe(false)

    const guardReply = w.getAgentDialogue('guard')
    expect(guardReply).toContain('响动')
    expect(guardReply).not.toMatch(/你敲|玩家|茶罐是你/)

    // 3. 核验员私有认知：完全未目击也未听见，对话不穿帮
    const clerkBelief = w.cognition.getSnapshot('clerk')
    expect(clerkBelief.heardStimuli).toHaveLength(0)
    expect(clerkBelief.witnessedPlayerKnock).toBe(false)

    const clerkReply = w.getAgentDialogue('clerk')
    expect(clerkReply).toContain('不知晓')
    expect(clerkReply).not.toMatch(/茶罐|你敲|玩家/)
  })
})
