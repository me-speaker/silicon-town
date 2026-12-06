import { describe, expect, it } from 'vitest'
import {
  GUARD_CONFIG,
  isRestrictedCorridor,
  TRACK_B_TARGETS,
} from '../src/content/m1-validation-level/level'
import { World } from '../src/engine/world'
import { MockPlatformBridge } from '../src/platform/bridge'
import {
  GUARD_LAW_COST_SEALS,
  GUARD_LAW_MAX_DURATION_SEC,
} from '../src/semantic/laws'

function makeWorld(sessionId: string) {
  return new World({
    sessionId,
    group: 'EXPERIMENTAL',
    round: 1,
    seed: 42,
  })
}

describe('轨二栈规牌扩展：侧廊巡守（日程/感知域）与卸货坪侧廊（区域/移动域）', () => {
  it('1. 栈规牌可选目标包含侧廊巡守（guard）与卸货坪与侧廊（dock_corridor）', () => {
    const ids = TRACK_B_TARGETS.map((t) => t.id)
    expect(ids).toContain('guard')
    expect(ids).toContain('dock_corridor')

    const guardTarget = TRACK_B_TARGETS.find((t) => t.id === 'guard')
    const zoneTarget = TRACK_B_TARGETS.find((t) => t.id === 'dock_corridor')
    expect(guardTarget?.name).toBe('侧廊巡守')
    expect(zoneTarget?.name).toBe('卸货坪与侧廊')
  })

  it('2. 目标容错纠偏 + 3 枚印记报价 + 20 秒时长截断 + 巡守离岗与到期返岗', async () => {
    const world = makeWorld('trackb-exp-guard-schedule')
    const bridge = new MockPlatformBridge()

    // 故意在顶部选着「库门 A」，但条款明确提及巡守并要求 1 分钟
    const draft = await world.draftLaw(
      bridge,
      '让侧廊巡守离开岗位去东边休息1分钟',
      'A',
    )
    expect(draft.ok).toBe(true)
    if (!draft.ok) return

    // 自动校正到侧廊巡守，并在回显确认卡中高亮说明原选目标
    expect(draft.quote.targetName).toContain('已自动校正')
    expect(draft.quote.targetName).toContain('侧廊巡守')
    expect(draft.quote.targetName).toContain('库门 A')

    // 高收益条款基础报价 3 枚印记，时长由 60 秒截断为 20 秒
    expect(draft.quote.costSeals).toBe(GUARD_LAW_COST_SEALS)
    expect(draft.quote.costSeals).toBe(3)
    expect(draft.quote.durationDesc).toContain(`${GUARD_LAW_MAX_DURATION_SEC} 秒`)
    expect(draft.quote.durationDesc).toContain('60 秒')
    expect(draft.quote.priorityNote).toContain('单次上限为 20 秒')

    // 确认前不扣费
    expect(world.sealsRemaining).toBe(4)

    // 落印确认
    const committed = world.confirmLawCast(draft.quote.castRequestId)
    expect(committed.ok).toBe(true)
    if (!committed.ok) return

    expect(world.sealsRemaining).toBe(1)
    expect(committed.instance.boundTargetId).toBe('guard')
    expect(committed.instance.expiresAtTick).toBe(
      committed.instance.activatedAtTick + GUARD_LAW_MAX_DURATION_SEC * 10,
    )

    // 推进若干 tick，巡守应离开禁区岗位前往休息点 [27, 13]
    world.advance(40)
    expect(isRestrictedCorridor(world.guardState.pos)).toBe(false)
    expect(world.guardState.pos).toEqual([27, 13])

    // 推进至 20 秒到期后，法则自动失效，巡守返回侧廊岗位
    world.advance(220)
    expect(committed.instance.status).toBe('EXPIRED')
    expect(world.guardState.pos).toEqual(GUARD_CONFIG.homePost)
    expect(world.guardState.mode).toBe('PATROL')
  })

  it('3. 削弱巡守感知（PERCEPTION_RADIUS）：3 枚印记、视野听觉实效缩减、解除后立刻恢复', async () => {
    const world = makeWorld('trackb-exp-guard-perception')
    const bridge = new MockPlatformBridge()

    expect(world.getEffectiveGuardVisionRange()).toBe(5)
    expect(world.getEffectiveGuardHearingRadius()).toBe(6)

    // 故意在顶部选着「库门 B」，条款提到守卫视野和听觉并写“一分钟”
    const draft = await world.draftLaw(
      bridge,
      '把守卫的视野和听觉范围削弱一分钟',
      'B',
    )
    expect(draft.ok).toBe(true)
    if (!draft.ok) return

    expect(draft.quote.targetName).toContain('侧廊巡守')
    expect(draft.quote.targetName).toContain('库门 B')
    expect(draft.quote.costSeals).toBe(3)
    expect(draft.quote.durationDesc).toContain('20 秒')

    const committed = world.confirmLawCast(draft.quote.castRequestId)
    expect(committed.ok).toBe(true)
    if (!committed.ok) return

    // 感知倍率 0.35：视野 5 -> 1，听觉 6 -> 2
    expect(world.getEffectiveGuardVisionRange()).toBe(1)
    expect(world.getEffectiveGuardHearingRadius()).toBe(2)

    // 视野被大幅削弱：玩家站在侧廊 [24, 9]（距巡守 [24, 11] 两格）不会被发现请回
    world.position = [24, 9]
    world.advance(5)
    expect(world.position).toEqual([24, 9])

    // 听觉被大幅削弱：敲击凹间茶罐（距离 4 > 2）巡守听不见，不会进入调查态
    world.emitStimulus([26, 13], 'SOUND', 6, { targetId: 'jar' })
    expect(world.guardState.mode).toBe('PATROL')

    // 手动解除后，只清理本实例修饰器，视野与听觉立即复原
    expect(world.dispelLaw(committed.instance.instanceId)).toBe(true)
    expect(world.getEffectiveGuardVisionRange()).toBe(5)
    expect(world.getEffectiveGuardHearingRadius()).toBe(6)
  })

  it('4. 卸货坪与侧廊区域法则：脚步无声、移速加快、禁止巡守踏入侧廊', async () => {
    const bridge = new MockPlatformBridge()

    // 4a. 脚步无声（MOVEMENT_MOD）
    const wSilent = makeWorld('trackb-exp-silent')
    wSilent.position = [24, 10] // 侧廊内
    const baseNoise = wSilent.getPlayerFootstepNoiseRadius()
    expect(baseNoise).toBeGreaterThan(0)

    const dSilent = await wSilent.draftLaw(
      bridge,
      '我在侧廊脚步无声',
      'dock_corridor',
    )
    expect(dSilent.ok).toBe(true)
    if (!dSilent.ok) return
    expect(dSilent.quote.costSeals).toBe(2)

    const cSilent = wSilent.confirmLawCast(dSilent.quote.castRequestId)
    expect(cSilent.ok).toBe(true)
    if (!cSilent.ok) return
    expect(wSilent.getPlayerFootstepNoiseRadius()).toBe(0)

    // 走出卸货坪/侧廊区域外，区域法则不生效
    wSilent.position = [11, 5]
    expect(wSilent.getPlayerFootstepNoiseRadius()).toBe(baseNoise)

    wSilent.position = [24, 10]
    expect(wSilent.dispelLaw(cSilent.instance.instanceId)).toBe(true)
    expect(wSilent.getPlayerFootstepNoiseRadius()).toBe(baseNoise)

    // 4b. 卸货坪内移速加快（MOVEMENT_MOD）
    const wSpeed = makeWorld('trackb-exp-speed')
    wSpeed.position = [20, 13] // 卸货坪内
    expect(wSpeed.getPlayerSpeedMultiplier()).toBe(1)

    const dSpeed = await wSpeed.draftLaw(
      bridge,
      '卸货坪内移速加快',
      'dock_corridor',
    )
    expect(dSpeed.ok).toBe(true)
    if (!dSpeed.ok) return
    expect(dSpeed.quote.costSeals).toBe(2)

    const cSpeed = wSpeed.confirmLawCast(dSpeed.quote.castRequestId)
    expect(cSpeed.ok).toBe(true)
    if (!cSpeed.ok) return
    expect(wSpeed.getPlayerSpeedMultiplier()).toBe(1.5)

    // 卸货坪与侧廊之外移速保持 1
    wSpeed.position = [11, 5]
    expect(wSpeed.getPlayerSpeedMultiplier()).toBe(1)

    wSpeed.position = [20, 13]
    expect(wSpeed.dispelLaw(cSpeed.instance.instanceId)).toBe(true)
    expect(wSpeed.getPlayerSpeedMultiplier()).toBe(1)

    // 4c. 禁止巡守踏入侧廊（ZONE_ENTRY_RULE）
    const wForbid = makeWorld('trackb-exp-forbid')
    expect(isRestrictedCorridor(wForbid.guardState.pos)).toBe(true)

    const dForbid = await wForbid.draftLaw(
      bridge,
      '禁止巡守踏入侧廊',
      'dock_corridor',
    )
    expect(dForbid.ok).toBe(true)
    if (!dForbid.ok) return
    expect(dForbid.quote.costSeals).toBe(2)

    const cForbid = wForbid.confirmLawCast(dForbid.quote.castRequestId)
    expect(cForbid.ok).toBe(true)
    if (!cForbid.ok) return

    // 巡守被撤离出禁区侧廊
    wForbid.advance(40)
    expect(isRestrictedCorridor(wForbid.guardState.pos)).toBe(false)

    // 即使在侧廊内发出声响，禁入法则生效期间巡守也不会踏入侧廊
    wForbid.emitStimulus([24, 10], 'SOUND', 6, { targetId: 'jar' })
    wForbid.advance(30)
    expect(isRestrictedCorridor(wForbid.guardState.pos)).toBe(false)

    // 解除法则后，巡守恢复返回侧廊岗位
    expect(wForbid.dispelLaw(cForbid.instance.instanceId)).toBe(true)
    wForbid.advance(50)
    expect(wForbid.guardState.pos).toEqual(GUARD_CONFIG.homePost)
    expect(wForbid.guardState.mode).toBe('PATROL')
  })
})
