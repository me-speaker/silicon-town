import { describe, expect, it } from 'vitest'
import { World } from '../src/engine/world'
import { WebPlatformBridge } from '../src/platform/bridge'
import {
  chatNpcWithGemini,
  compileTrackAWithGemini,
  compileTrackBWithGemini,
} from '../server-proxy/geminiRouter'

const runLive = process.env.LIVE_LLM === '1' || process.env.npm_lifecycle_event === 'test:live'
if (runLive && !process.env.GEMINI_API_KEY?.trim()) {
  throw new Error('真实模型测试需要在本地环境或 .env 中配置 GEMINI_API_KEY')
}

const describeLive = runLive ? describe : describe.skip

describeLive('M1 阶段 4 真实云端 Gemini 模型冒烟测试（--live / LIVE_LLM=1）', () => {
  const liveBridge = new WebPlatformBridge(
    async (req) => {
      const res = await compileTrackAWithGemini({
        text: req.text,
        targetId: req.target,
        targetName: req.target,
        targetTags: ['npc', 'verifier'],
        heldItemId: req.itemId,
      })
      const intent = res.kind === 'INTENT' ? res.intent : res.firstStepIntent
      return {
        actionType: intent.actionType,
        target: intent.bindings.targetEntityId,
        itemId: intent.bindings.itemId ?? null,
      }
    },
    (req) =>
      compileTrackAWithGemini({
        text: req.text,
        targetId: req.targetId,
        targetName: req.targetName,
        targetTags: [...req.targetTags],
        heldItemId: req.heldItemId,
      }),
    (req) =>
      compileTrackBWithGemini({
        rawClause: req.rawClause,
        playerCurrentAnchorId: req.playerCurrentAnchorId,
        triggerZoneId: req.triggerZoneId,
        targetId: req.targetId,
        targetName: req.targetName,
        targetTags: [...req.targetTags],
      }),
    (req) =>
      chatNpcWithGemini({
        agentId: req.agentId,
        playerUtterance: req.playerUtterance,
        beliefSnapshot: {
          ...req.beliefSnapshot,
          heardStimuli: req.beliefSnapshot.heardStimuli.map((s) => ({
            ...s,
            pos: [s.pos[0], s.pos[1]] as [number, number],
          })),
          informedEvents: [...req.beliefSnapshot.informedEvents],
        },
      }),
  )

  it(
    '1. 自由措辞敲罐 -> 解析为 KNOCK_RESONATOR 并驱动声源引开巡守',
    async () => {
      const world = new World({
        sessionId: 'live-smoke-1',
        group: 'EXPERIMENTAL',
        round: 1,
        seed: 42,
      })
      world.position = [25, 13]
      const res = await world.executeTrackAInput(
        liveBridge,
        'jar',
        '拿指节轻叩一下眼前这只空陶罐',
      )
      expect(res.status).toBe('EXECUTED')
      expect(world.events.some((e) => e.type === 'stimulus.emitted')).toBe(true)
      expect(world.guardState.mode).toBe('INVESTIGATE_MOVE')
    },
    30000,
  )

  it(
    '2. 自由措辞出示错联被引擎必检拦截，换真联后自然语言举证放行库门 A',
    async () => {
      const world = new World({
        sessionId: 'live-smoke-2',
        group: 'EXPERIMENTAL',
        round: 1,
        seed: 42,
      })
      // 先拿错联 slip1（乙-17）
      world.position = [7, 6]
      world.dispatch('use')
      world.dispatch('use')
      world.position = [11, 5]
      const wrong = await world.executeTrackAInput(
        liveBridge,
        'clerk',
        '把手里的提货单据递给掌柜查验一下',
      )
      expect(wrong.status).toBe('REJECTED')
      expect(world.isDoorPassable('A')).toBe(false)

      // 换本单真联 slip0（甲-04）再出示
      world.position = [7, 3]
      world.dispatch('use')
      world.dispatch('use')
      world.position = [11, 5]
      const right = await world.executeTrackAInput(
        liveBridge,
        'clerk',
        '把这张水纹提货联给核验员看',
      )
      expect(right.status).toBe('EXECUTED')
      expect(world.isDoorPassable('A')).toBe(true)
    },
    45000,
  )

  it(
    '3. 自由措辞起草库门通行法则 -> 编译通过 Zod 校验、报价并成功落印放行；不可表达动作报错无剧透',
    async () => {
      const world = new World({
        sessionId: 'live-smoke-3',
        group: 'EXPERIMENTAL',
        round: 1,
        seed: 42,
      })
      const draft = await world.draftLaw(
        liveBridge,
        '接下来二十秒允许库门A临时放行入库',
        'A',
      )
      expect(draft.ok).toBe(true)
      if (draft.ok) {
        expect(draft.quote.costSeals).toBe(2)
        const committed = world.confirmLawCast(draft.quote.castRequestId)
        expect(committed.ok).toBe(true)
        expect(world.isDoorPassable('A')).toBe(true)
      }

      // 不可表达动作报错不得剧透具体解谜动词
      world.position = [22, 13]
      const unexpr = await world.executeTrackAInput(
        liveBridge,
        'bell',
        '把这只铜铃拆下来搬走卖掉',
      )
      expect(unexpr.status).toBe('REJECTED')
      if (unexpr.status === 'REJECTED') {
        expect(unexpr.reason).not.toMatch(/敲一下|出示提货联|引开巡守/)
      }
    },
    45000,
  )

  it(
    '4. FAST_CHAT 路由 NPC 自由对话：仅基于私有认知作答，不穿帮泄露未目击身份',
    async () => {
      const world = new World({
        sessionId: 'live-smoke-4',
        group: 'EXPERIMENTAL',
        round: 1,
        seed: 42,
      })
      world.cognition.recordHeardStimulus('guard', {
        tick: 12,
        pos: [26, 13],
        witnessedActor: false,
        sourceObjectId: 'jar',
        actorId: null,
      })
      const reply = await world.chatWithAgent(
        liveBridge,
        'guard',
        '巡守大哥，刚才东边怎么有动静？',
      )
      expect(reply.length).toBeGreaterThan(4)
      expect(reply).not.toMatch(/是你敲|玩家敲/)
    },
    30000,
  )

  it(
    '5. 轨二自由度扩展（真实模型）：选错目标仍自动纠偏到侧廊巡守、报价 3 枚印记并截断为 20 秒',
    async () => {
      const world = new World({
        sessionId: 'live-smoke-5',
        group: 'EXPERIMENTAL',
        round: 1,
        seed: 42,
      })
      const draft = await world.draftLaw(
        liveBridge,
        '让侧廊守卫离开岗位去河埠休息1分钟',
        'A',
      )
      expect(draft.ok).toBe(true)
      if (draft.ok) {
        expect(draft.quote.targetName).toContain('侧廊巡守')
        expect(draft.quote.costSeals).toBe(3)
        expect(draft.quote.durationDesc).toContain('20 秒')
        const committed = world.confirmLawCast(draft.quote.castRequestId)
        expect(committed.ok).toBe(true)
        if (committed.ok) {
          expect(committed.instance.boundTargetId).toBe('guard')
          expect(committed.instance.expiresAtTick).toBe(
            committed.instance.activatedAtTick + 200,
          )
          world.advance(40)
          expect(world.guardState.pos).not.toEqual([24, 11])
        }
      }
    },
    45000,
  )
})
