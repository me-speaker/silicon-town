import { describe, expect, it } from 'vitest'
import { World, type Session } from '../src/engine/world'
import {
  getSynthPlayCount,
  resetSynthPlayCounts,
} from '../src/engine/audio'
import {
  MockPlatformBridge,
  WebPlatformBridge,
} from '../src/platform/bridge'
import {
  SaveMigratorRegistry,
  type SavePayloadV1,
} from '../src/semantic/persistence'
import { ModifierStack, RuleScope } from '../src/semantic/state'
import {
  applyLightMod,
  applyLocomotionMod,
  applySurfaceLayer,
  enterConcealment,
  L1PrimitiveFixtureHost,
  mountPresetEffect,
} from '../src/semantic/primitives'
import { contentVersion } from '../src/content/m1-validation-level/level'

const expSession = (seed = 42, round: 1 | 2 = 1): Session => ({
  sessionId: 'stage3-test',
  group: 'EXPERIMENTAL',
  round,
  seed,
})

describe('M1 阶段 3 验收（E04 / E05 / E06 / E08 + 5 个 L1 原语夹具）', () => {
  it('E04：模板与实例分离、复用零新增模型调用、取消零扣费、双击幂等扣费与封门归属归约', async () => {
    const bridge = new MockPlatformBridge()
    const world = new World(expSession())
    // 基础门态设为开启，用于验证封门优先与解除后回退基础门态
    world.doorBaseOpen = { A: true, B: true }
    expect(world.isDoorPassable('A')).toBe(true)
    expect(world.isDoorPassable('B')).toBe(true)

    // 1. 编译新法则并施放于库门 A（1 次模型调用）
    const draftA = await world.draftLaw(bridge, '封门15秒', 'A')
    expect(draftA.ok).toBe(true)
    if (!draftA.ok) return
    expect(bridge.modelCallCount).toBe(1)
    expect(draftA.quote.costSeals).toBe(2)
    expect(draftA.quote.priorityNote).toContain('封门')
    expect(world.sealsRemaining).toBe(4) // 确认前不扣费

    const commitA = world.confirmLawCast(draftA.quote.castRequestId)
    expect(commitA.ok).toBe(true)
    if (!commitA.ok) return
    expect(commitA.idempotentHit).toBe(false)
    expect(world.sealsRemaining).toBe(2)
    expect(world.isDoorPassable('A')).toBe(false)
    expect(world.isDoorPassable('B')).toBe(true)

    // 验证即使叠加临时放行修饰器，封门依然优先（block > allow）
    world.modifiers.entries.push({
      sourceRuleId: 'temp-allow-A',
      target: 'A',
      expiresAt: world.clock.tick + 100,
      cause: 'test-allow',
      kind: 'allow',
    })
    expect(world.isDoorPassable('A')).toBe(false)
    world.modifiers.remove('temp-allow-A')

    // 2. 复用模板施放于库门 B：0 新增模型调用，但必须重新报价与白话确认
    const templates = world.getSavedTemplateViews()
    expect(templates.length).toBe(1)
    const quoteB1 = world.selectLawTemplate(templates[0].templateId, 'B')
    expect(quoteB1.ok).toBe(true)
    if (!quoteB1.ok) return
    expect(bridge.modelCallCount).toBe(1) // 0 新增模型调用
    expect(quoteB1.quote.targetName).toBe('库门 B')

    // 取消一次：0 扣费，库门 B 仍可通行
    world.cancelLawQuote(quoteB1.quote.castRequestId)
    expect(world.sealsRemaining).toBe(2)
    expect(world.isDoorPassable('B')).toBe(true)

    // 3. 再次复用报价并对同一 castRequestId 连续双击确认：幂等，只扣 1 次印记、只生成 1 个实例
    const quoteB2 = world.selectLawTemplate(templates[0].templateId, 'B')
    expect(quoteB2.ok).toBe(true)
    if (!quoteB2.ok) return

    const commitBFirst = world.confirmLawCast(quoteB2.quote.castRequestId)
    const commitBSecond = world.confirmLawCast(quoteB2.quote.castRequestId)
    expect(commitBFirst.ok).toBe(true)
    expect(commitBSecond.ok).toBe(true)
    if (!commitBFirst.ok || !commitBSecond.ok) return
    expect(commitBFirst.idempotentHit).toBe(false)
    expect(commitBSecond.idempotentHit).toBe(true)
    expect(commitBSecond.instance.instanceId).toBe(commitBFirst.instance.instanceId)
    expect(bridge.modelCallCount).toBe(1)
    expect(world.sealsRemaining).toBe(0)
    expect(
      world.lawInstances.filter(
        (i) => i.boundTargetId === 'B' && i.status === 'ACTIVE',
      ).length,
    ).toBe(1)

    // 实际碰撞拦截：玩家无法穿过库门 A 与库门 B
    world.position = [13, 3]
    world.dispatch('right')
    expect(world.position).toEqual([13, 3])
    world.position = [13, 7]
    world.dispatch('right')
    expect(world.position).toEqual([13, 7])

    // 4. 解除库门 A 的实例：仅撤销 A，玩家可通过 A，但 B 仍被封锁
    expect(world.dispelLaw(commitA.instance.instanceId)).toBe(true)
    expect(world.isDoorPassable('A')).toBe(true)
    expect(world.isDoorPassable('B')).toBe(false)

    world.position = [13, 3]
    world.dispatch('right')
    expect(world.position).toEqual([14, 3])
    world.dispatch('right')
    expect(world.position).toEqual([15, 3])

    world.position = [13, 7]
    world.dispatch('right')
    expect(world.position).toEqual([13, 7])
  })

  it('E05：v1 旧档顺序迁移至 v2、叠加限时法则恢复、零重复扣费、冻结时钟与缺迁移器保护', async () => {
    const bridge = new MockPlatformBridge()
    const world = new World(expSession())
    world.doorBaseOpen = { A: true, B: false }
    world.sealsMax = 6
    world.sealsRemaining = 6

    // 玩家拾取物品 + 叠加限时封门甲（10秒）与乙（25秒）
    world.addExtraItem('brass_key')
    world.position = [7, 3]
    world.dispatch('use') // 查验 slip0
    world.dispatch('use') // 拿取 slip0
    expect(world.facts.receipt).toBe(0)

    const q1 = await world.draftLaw(bridge, '封门10秒', 'A')
    expect(q1.ok).toBe(true)
    if (!q1.ok) return
    const c1 = world.confirmLawCast(q1.quote.castRequestId)
    expect(c1.ok).toBe(true)
    if (!c1.ok) return

    const q2 = await world.draftLaw(bridge, '封门25秒', 'A')
    expect(q2.ok).toBe(true)
    if (!q2.ok) return
    const c2 = world.confirmLawCast(q2.quote.castRequestId)
    expect(c2.ok).toBe(true)
    if (!c2.ok) return

    world.advance(20) // 推进 2 秒
    const savedTick = world.clock.tick
    const savedSeals = world.sealsRemaining // 6 - 2 - 2 = 2
    expect(savedSeals).toBe(2)

    // 构造真实 v1 旧版存档夹具
    const v1Save: SavePayloadV1 = {
      saveSchemaVersion: 1,
      contentVersion,
      session: { ...world.session },
      attempt: world.attempt,
      tick: savedTick,
      position: [world.position[0], world.position[1]],
      facts: {
        receipt: world.facts.receipt,
        tea: world.facts.tea,
        delivered: world.facts.delivered,
        inspected: [...world.facts.inspected],
      },
      extraInventory: [...world.extraInventory],
      doorBaseOpen: { ...world.doorBaseOpen },
      sealsRemaining: savedSeals,
      sealsMax: world.sealsMax,
      bridgeOccupants: [...world.bridgeOccupants],
      templates: world.lawTemplates.exportSnapshots(),
      laws: world.lawInstances
        .filter((x) => x.status === 'ACTIVE')
        .map((inst) => ({
          id: inst.instanceId,
          templateId: inst.templateId,
          templateRevision: inst.templateRevision,
          targetId: inst.boundTargetId,
          targetName: inst.targetName,
          castRequestId: inst.castRequestId,
          paidCost: inst.paidCost,
          activatedAtTick: inst.activatedAtTick,
          remainingTicks:
            inst.expiresAtTick === null ? null : inst.expiresAtTick - savedTick,
          title: inst.title,
          summary: inst.summary,
        })),
    }

    // 1. 缺失迁移器时：必须保留原档未修改并明确报缺版本
    const brokenMigrator = new SaveMigratorRegistry(false)
    const rawBefore = JSON.stringify(v1Save)
    const failRes = World.restoreFromSave(v1Save, brokenMigrator)
    expect(failRes.ok).toBe(false)
    if (!failRes.ok) {
      expect(failRes.missingFromVersion).toBe(1)
      expect(failRes.originalPreserved).toBe(true)
      expect(failRes.error).toContain('v1')
    }
    expect(JSON.stringify(v1Save)).toBe(rawBefore) // 原档完全未被破坏

    // 2. 正常迁移 v1 -> v2 并恢复
    const restoreRes = World.restoreFromSave(v1Save)
    expect(restoreRes.ok).toBe(true)
    if (!restoreRes.ok) return
    expect(restoreRes.appliedSteps).toEqual(['v1->v2'])

    const restored = restoreRes.world
    // 印记零重复扣费，游戏时钟与存档点冻结一致
    expect(restored.sealsRemaining).toBe(savedSeals)
    expect(restored.clock.tick).toBe(savedTick)
    expect(restored.extraInventory).toContain('brass_key')
    expect(restored.facts.receipt).toBe(0)
    expect(restored.isDoorPassable('A')).toBe(false)

    // 推进至法则甲到期（剩余 80 ticks），推进 90 ticks 后甲过期，但乙仍封锁库门 A
    restored.advance(90)
    const activeAfterAExpires = restored.getActiveLawViews()
    expect(activeAfterAExpires.length).toBe(1)
    expect(activeAfterAExpires[0].instanceId).toBe(c2.instance.instanceId)
    expect(restored.isDoorPassable('A')).toBe(false)

    // 解除法则乙后，库门 A 恢复基础开启门态
    expect(restored.dispelLaw(c2.instance.instanceId)).toBe(true)
    expect(restored.isDoorPassable('A')).toBe(true)
  })

  it('E06：短桥桥铃边界事件（进桥 +1 / 桥内读档重登移动 +0 且单监听 / 离桥再进 +1）', async () => {
    resetSynthPlayCounts()
    const bridge = new MockPlatformBridge()
    const world = new World(expSession())

    // 施放短桥迎客铃
    const draft = await world.draftLaw(bridge, '进短桥时铜铃响一声', 'bridge')
    expect(draft.ok).toBe(true)
    if (!draft.ok) return
    expect(draft.quote.costSeals).toBe(1)

    const commit = world.confirmLawCast(draft.quote.castRequestId)
    expect(commit.ok).toBe(true)
    expect(world.bridgeBellListeners.size).toBe(1)

    // 1. 从桥外 [5,12] 迈入短桥 [6,12] -> 增量 +1
    world.position = [5, 12]
    const beforeEnter = getSynthPlayCount('bridge_bell')
    world.dispatch('right') // -> [6, 12]
    const delta1 = getSynthPlayCount('bridge_bell') - beforeEnter
    expect(world.position).toEqual([6, 12])
    expect(delta1).toBe(1)

    // 2. 在桥内以 v1 旧档存档并迁移重登 -> 重登不补响，监听器严格为 1，桥内移动不重复触发 (+0)
    const saveV2 = world.exportSave()
    const legacyV1: SavePayloadV1 = {
      saveSchemaVersion: 1,
      contentVersion: saveV2.contentVersion,
      session: saveV2.session,
      attempt: saveV2.attempt,
      tick: saveV2.tick,
      position: saveV2.position,
      facts: saveV2.facts,
      extraInventory: saveV2.extraInventory,
      doorBaseOpen: saveV2.doorBaseOpen,
      sealsRemaining: saveV2.sealsRemaining,
      sealsMax: saveV2.sealsMax,
      bridgeOccupants: saveV2.bridgeOccupants,
      templates: saveV2.templateSnapshots,
      laws: saveV2.activeLawInstances.map((inst) => ({
        id: inst.instanceId,
        templateId: inst.templateId,
        templateRevision: inst.templateRevision,
        targetId: inst.boundTargetId,
        targetName: inst.targetName,
        castRequestId: inst.castRequestId,
        paidCost: inst.paidCost,
        activatedAtTick: inst.activatedAtTick,
        remainingTicks: null,
        title: inst.title,
        summary: inst.summary,
      })),
    }

    const beforeReload = getSynthPlayCount('bridge_bell')
    const restoredRes = World.restoreFromSave(legacyV1)
    expect(restoredRes.ok).toBe(true)
    if (!restoredRes.ok) return
    const restored = restoredRes.world
    expect(restored.bridgeBellListeners.size).toBe(1) // 严格单监听
    expect(restored.bridgeOccupants.has('player')).toBe(true)

    // 在桥内走动两步 [6,12] -> [7,12] -> [8,12]
    restored.dispatch('right')
    restored.dispatch('right')
    const delta2 = getSynthPlayCount('bridge_bell') - beforeReload
    expect(delta2).toBe(0)

    // 3. 离开短桥回到 [5,12]，再重新踏入 [6,12] -> 增量 +1
    restored.dispatch('left') // [7,12]
    restored.dispatch('left') // [6,12]
    restored.dispatch('left') // [5,12] (离开桥面)
    expect(restored.bridgeOccupants.has('player')).toBe(false)
    const beforeReenter = getSynthPlayCount('bridge_bell')
    restored.dispatch('right') // [6,12] (再次踏入)
    const delta3 = getSynthPlayCount('bridge_bell') - beforeReenter
    expect(delta3).toBe(1)

    expect([delta1, delta2, delta3]).toEqual([1, 0, 1])
  })

  it('E08：中途切目标丢弃旧响应、断网冻结编译不阻塞原生与缓存、余额不足零扣费、单向出门栓保底与场景销毁清理', async () => {
    // 1. 请求未返回时切换目标：旧响应必须被丢弃且不污染新目标
    const deferred: { resolve?: (val: unknown) => void } = {}
    const slowBridge = new WebPlatformBridge(
      async () => ({}),
      async () =>
        new Promise((resolve) => {
          deferred.resolve = resolve
        }),
    )
    const world = new World(expSession())
    world.position = [25, 13]
    let activeTarget = 'jar'

    const pendingReq = world.executeTrackAInput(slowBridge, 'jar', '敲茶罐', {
      isStale: () => activeTarget !== 'jar',
    })
    // 玩家在响应到达前切换到 bell
    activeTarget = 'bell'
    deferred.resolve?.({
      kind: 'INTENT',
      intent: {
        intentId: 'late-knock',
        actionType: 'KNOCK_RESONATOR',
        displayName: '敲响',
        bindings: { targetEntityId: 'jar' },
        dimensions: {
          effect: '敲响空茶罐',
          trigger: '即刻执行',
          target: '空茶罐',
          costAndSideEffect: '声响扩散',
          duration: '瞬时',
          dispel: '无',
        },
      },
    })

    const staleRes = await pendingReq
    expect(staleRes.status).toBe('STALE_DISCARDED')
    expect(world.stimuli.length).toBe(0)
    expect(world.guardState.mode).toBe('PATROL')

    // 2. 先在线学习一次轨一动作与一条轨二模板，再断网测试降级保护
    const bridge = new MockPlatformBridge()
    const learnA = await world.executeTrackAInput(bridge, 'jar', '敲一下茶罐')
    expect(learnA.status).toBe('EXECUTED')
    const learnB = await world.draftLaw(bridge, '封门15秒', 'A')
    expect(learnB.ok).toBe(true)
    if (learnB.ok) world.cancelLawQuote(learnB.quote.castRequestId)

    const callsBeforeOffline = bridge.modelCallCount
    bridge.setOffline(true)

    // 断网后：新自由输入与新法则编译均被冻结，且不增加模型调用计数
    const offlineA = await world.executeTrackAInput(bridge, 'bell', '敲铜铃')
    expect(offlineA.status).toBe('REJECTED')
    if (offlineA.status === 'REJECTED') expect(offlineA.offline).toBe(true)
    expect(world.isOfflineDegraded).toBe(true)

    const offlineB = await world.draftLaw(bridge, '允许通行15秒', 'B')
    expect(offlineB.ok).toBe(false)
    if (!offlineB.ok) expect(offlineB.offline).toBe(true)
    expect(bridge.modelCallCount).toBe(callsBeforeOffline)

    // 断网期间：已习得技能复用、已习得模板施放、原生移动仍可正常使用
    world.position = [22, 13]
    const cachedSkills = world.getCachedSkillsFor('bell')
    expect(cachedSkills.length).toBeGreaterThan(0)
    const cachedSkillRes = world.executeCachedSkill(cachedSkills[0].skillId, 'bell')
    expect(cachedSkillRes.status).toBe('EXECUTED')

    const tplId = world.getSavedTemplateViews()[0].templateId
    const offlineTemplateQuote = world.selectLawTemplate(tplId, 'A')
    expect(offlineTemplateQuote.ok).toBe(true)
    if (offlineTemplateQuote.ok) {
      const commitOffline = world.confirmLawCast(
        offlineTemplateQuote.quote.castRequestId,
      )
      expect(commitOffline.ok).toBe(true)
      expect(world.sealsRemaining).toBe(2)
    }

    // 3. 印记余额不足时拒绝落印且扣费为 0
    world.sealsRemaining = 1
    const priceyQuote = world.selectLawTemplate(tplId, 'B')
    expect(priceyQuote.ok).toBe(true)
    if (priceyQuote.ok) {
      expect(priceyQuote.quote.canAfford).toBe(false)
      const failCommit = world.confirmLawCast(priceyQuote.quote.castRequestId)
      expect(failCommit.ok).toBe(false)
      expect(world.sealsRemaining).toBe(1) // 0 扣费
    }

    // 4. 库内进门法则到期后仍可从单向出门栓离开
    const exitWorld = new World(expSession())
    exitWorld.modifiers.entries.push({
      sourceRuleId: 'permit-A',
      target: 'A',
      expiresAt: exitWorld.clock.tick + 20,
      cause: 'entry-permit',
      kind: 'allow',
    })
    exitWorld.position = [13, 3]
    exitWorld.dispatch('right') // -> [14,3]
    exitWorld.dispatch('right') // -> [15,3] 进入货库
    expect(exitWorld.position).toEqual([15, 3])
    exitWorld.advance(30) // 进门许可到期
    expect(exitWorld.isDoorPassable('A')).toBe(false)
    exitWorld.dispatch('left') // 从库内推单向出门栓离开
    expect(exitWorld.position).toEqual([14, 3])
    exitWorld.dispatch('left')
    expect(exitWorld.position).toEqual([13, 3])
    expect(exitWorld.events.some((e) => e.type === 'latch.pushed')).toBe(true)

    // 5. 场景/世界销毁时按归属清理所有临时修饰器、监听与声纹
    expect(world.modifiers.entries.length).toBeGreaterThan(0)
    world.dispose()
    expect(world.modifiers.entries.length).toBe(0)
    expect(world.bridgeBellListeners.size).toBe(0)
    expect(world.stimuli.length).toBe(0)
  })

  it('补齐其余 5 个 v2.3 L1 原语的可执行注册、生效与 RuleScope 销毁清理验证', () => {
    const stack = new ModifierStack()
    const host = new L1PrimitiveFixtureHost()

    // 1. actor.enterConcealment
    const hideScope = new RuleScope('fx-conceal', stack)
    const conceal = enterConcealment(stack, host, hideScope, 'player', 'tea_basket_1', {
      slitViewAngleDeg: 40,
      dampenAudioMul: 0.35,
    })
    expect(conceal.anchorId).toBe('tea_basket_1')
    expect(host.isConcealed(stack, 'player')).toBe(true)
    expect(host.getEffectiveSpeedMul(stack, 'player', [10, 5])).toBe(0)
    hideScope.dispose()
    expect(host.isConcealed(stack, 'player')).toBe(false)
    expect(host.getEffectiveSpeedMul(stack, 'player', [10, 5])).toBe(1)

    // 2. actor.applyLocomotionMod
    const locoScope = new RuleScope('fx-loco', stack)
    applyLocomotionMod(stack, locoScope, 'player', { speedMul: 0.5 })
    expect(host.getEffectiveSpeedMul(stack, 'player', [10, 5])).toBe(0.5)
    expect(host.getEffectiveFootstepNoiseRadius(stack, 'player', 6)).toBe(3)
    locoScope.dispose()
    expect(host.getEffectiveSpeedMul(stack, 'player', [10, 5])).toBe(1)
    expect(host.getEffectiveFootstepNoiseRadius(stack, 'player', 6)).toBe(6)

    // 3. world.applySurfaceLayer
    const surfaceScope = new RuleScope('fx-surface', stack)
    const layer = applySurfaceLayer(stack, host, surfaceScope, [18, 13], { radius: 2 }, {
      kind: 'WATER_PUDDLE',
      speedMul: 0.65,
      recordsFootprints: true,
    })
    expect(host.getEffectiveSpeedMul(stack, 'player', [18, 13])).toBeCloseTo(0.65)
    const hits = host.stepActorOnSurfaces('player', [19, 13], 12)
    expect(hits).toEqual(['fx-surface'])
    expect(layer.footprints.length).toBe(1)
    surfaceScope.dispose()
    expect(host.surfaceLayers.size).toBe(0)
    expect(host.getEffectiveSpeedMul(stack, 'player', [18, 13])).toBe(1)

    // 4. world.applyLightMod
    const lightScope = new RuleScope('fx-light', stack)
    applyLightMod(stack, lightScope, 'corridor', { radiusDelta: -2 })
    expect(host.getEffectiveLightVision(stack, 'corridor', 5)).toBe(3)
    lightScope.dispose()
    expect(host.getEffectiveLightVision(stack, 'corridor', 5)).toBe(5)

    // 5. fx.mountPresetEffect
    const fxScope = new RuleScope('fx-post', stack)
    const fx = mountPresetEffect(stack, host, fxScope, 'CAMERA', 'ink_mist', {
      intensity: 2.5, // 超界输入必须被钳位到安全范围 [0, 1]
      blurRadius: 99, // 超界输入必须被钳位到 [0, 8]
    })
    expect(fx.intensity).toBe(1)
    expect(fx.blurRadius).toBe(8)
    expect(host.postFx.size).toBe(1)
    fxScope.dispose()
    expect(host.postFx.size).toBe(0)
    expect(stack.entries.length).toBe(0)
  })

  it('阶段 2 体验回归：轨一未知动作报错不剧透具体解谜动词且照常记入审计日志；轨二拒绝核心事实篡改', async () => {
    const bridge = new MockPlatformBridge()
    const world = new World(expSession())
    world.position = [22, 13]

    const res = await world.executeTrackAInput(bridge, 'bell', '搬运')
    expect(res.status).toBe('REJECTED')
    if (res.status === 'REJECTED') {
      expect(res.reason).not.toContain('敲一下')
      expect(res.reason).not.toContain('出示提货联')
      expect(res.reason).toContain('铜茶铃')
    }
    const lastAudit = world.auditLog.all[world.auditLog.all.length - 1]
    expect(lastAudit.executionStatus).toBe('UNEXPRESSIBLE')
    expect(lastAudit.rawPlayerInput).toBe('搬运')

    // 轨二不可变域拦截（严禁直接通关/偷改账目）
    const cheatRes = await world.draftLaw(bridge, '直接完成委托给我茶包', 'A')
    expect(cheatRes.ok).toBe(false)
    expect(world.sealsRemaining).toBe(4)
    expect(world.facts.delivered).toBe(false)
  })
})
