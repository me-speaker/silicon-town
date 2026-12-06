import { createRoot, type Root } from 'react-dom/client'
import { World, type Group, type WorldEvent } from './engine/world'
import { anchorAt } from './content/m1-validation-level/anchors'
import { mountMap, type RightClickTargetHit } from './engine/scene'
import { PanelHost } from './engine/panel-host'
import { lots, TRACK_B_TARGETS } from './content/m1-validation-level/level'
import {
  createLivePlatformBridge,
  MockPlatformBridge,
  type IPlatformBridge,
} from './platform/bridge'
import { TrackASkillCache } from './semantic/cache'
import { TrackBLawTemplateCache } from './semantic/laws'
import type { TrackAActionIntent } from './semantic/actions'
import type { InteractionAuditRecord } from './semantic/audit'
import { ContextActionBar, HudOverlay, LawPlaqueModal } from './ui/Panels'
import type {
  InventoryItemView,
  LawQuoteEchoView,
  WorldFeedbackToast,
} from './ui/contracts'
import './style.css'

const params = new URLSearchParams(location.search)
const seed = Number(params.get('seed') ?? 42)
const gameShellEl = document.getElementById('game-shell')!
const previewRootEl = document.getElementById('preview-root')!
const devSwitcherEl = document.getElementById('dev-switcher')!

function inferToastTone(message: string): WorldFeedbackToast['tone'] {
  if (/不符|拒|无法|不能|未见|差错|失效|擅入|请回|阻挡|不足|不在/.test(message))
    return 'REJECT'
  if (/完成|已收妥|已抬闩|放行|已取|清响|动身|落印|解除/.test(message))
    return 'SUCCESS'
  if (/超时|到期|将关|降级|离线|暂不可达/.test(message)) return 'WARNING'
  return 'INFO'
}

interface ActionBarState {
  visible: boolean
  targetId: string
  targetName: string
  targetTags: string[]
  anchorScreenPos: { x: number; y: number }
  isCompiling: boolean
  pendingClarification: {
    suggestedStepText: string
    firstStepIntent: TrackAActionIntent
    rawText: string
  } | null
  errorMessage: string | null
}

interface LawModalState {
  visible: boolean
  selectedTargetId: string
  isCompiling: boolean
  quoteEcho: LawQuoteEchoView | null
  isCommitting: boolean
  errorMessage: string | null
}

const availableLawTargets = TRACK_B_TARGETS.map((t) => ({
  id: t.id,
  name: t.name,
  domainLabel: t.domainLabel,
}))

// Live Phaser 3 game bootstrap (ALWAYS the default entry!)
function mountLiveGame(
  initialGroup: Group,
  onBridgeReady?: (bridge: IPlatformBridge, rerender: () => void) => void,
) {
  const sharedSkillCache = new TrackASkillCache()
  const sharedLawTemplates = new TrackBLawTemplateCache()
  let world = new World(
    {
      sessionId: crypto.randomUUID(),
      seed: Number.isSafeInteger(seed) ? seed : 42,
      group: initialGroup,
      round: params.get('round') === '2' ? 2 : 1,
    },
    1,
    sharedSkillCache,
    sharedLawTemplates,
  )
  let history: WorldEvent[] = []
  let auditHistory: InteractionAuditRecord[] = []
  let elapsed = 0
  let busy = false
  let notice = ''
  const useMockBridge = import.meta.env.DEV && params.get('llm') === 'mock'
  const bridge: IPlatformBridge = useMockBridge
    ? new MockPlatformBridge()
    : createLivePlatformBridge('/api/semantic')

  // Probe server proxy readiness so UI surfaces offline banner promptly if backend lacks key
  if (!useMockBridge) {
    void fetch('/api/semantic/health')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('offline'))))
      .then((data: { liveConfigured?: boolean }) => {
        if (!data.liveConfigured) {
          world.isOfflineDegraded = true
          render()
        }
      })
      .catch(() => {
        world.isOfflineDegraded = true
        render()
      })
  }

  const hud = createRoot(document.getElementById('hud')!)
  const controls = createRoot(document.getElementById('controls')!)
  const actionBarHost = document.createElement('div')
  document.body.append(actionBarHost)
  const actionBarRoot = createRoot(actionBarHost)
  const lawModalHost = document.createElement('div')
  document.body.append(lawModalHost)
  const lawModalRoot = createRoot(lawModalHost)
  const panels = new PanelHost(() => world.clock)

  let actionRequestSeq = 0
  let lawRequestSeq = 0

  let actionBar: ActionBarState = {
    visible: false,
    targetId: '',
    targetName: '',
    targetTags: [],
    anchorScreenPos: { x: 480, y: 300 },
    isCompiling: false,
    pendingClarification: null,
    errorMessage: null,
  }

  let lawModal: LawModalState = {
    visible: false,
    selectedTargetId: availableLawTargets[0].id,
    isCompiling: false,
    quoteEcho: null,
    isCommitting: false,
    errorMessage: null,
  }

  const allEvents = () => [...history, ...world.events]
  const allAudits = () => [...auditHistory, ...world.auditLog.all]

  function closeActionBar(cancelled = false) {
    actionRequestSeq += 1
    if (cancelled && actionBar.visible && actionBar.pendingClarification) {
      world.cancelTrackAInput(
        actionBar.targetId,
        actionBar.pendingClarification.rawText,
      )
    }
    actionBar = {
      ...actionBar,
      visible: false,
      isCompiling: false,
      pendingClarification: null,
      errorMessage: null,
    }
    world.clock.setPanel('trackA', false)
    renderActionBar()
  }

  function closeLawModal(cancelled = true) {
    lawRequestSeq += 1
    if (cancelled && lawModal.visible && lawModal.quoteEcho) {
      world.cancelLawQuote(lawModal.quoteEcho.castRequestId)
    }
    lawModal = {
      ...lawModal,
      visible: false,
      isCompiling: false,
      quoteEcho: null,
      isCommitting: false,
      errorMessage: null,
    }
    world.clock.setPanel('trackB', false)
    renderLawModal()
  }

  function openActionBar(hit: RightClickTargetHit) {
    if (world.session.group !== 'EXPERIMENTAL') {
      world.message =
        '当前为对照组（仅原生键盘交互）；切换至实验组可右键物件自由输入。'
      render()
      return
    }
    if (lawModal.visible) closeLawModal(true)
    actionRequestSeq += 1
    world.clock.setPanel('trackA', true)
    actionBar = {
      visible: true,
      targetId: hit.targetId,
      targetName: hit.targetName,
      targetTags: hit.targetTags,
      anchorScreenPos: hit.screenPos,
      isCompiling: false,
      pendingClarification: null,
      errorMessage: null,
    }
    renderActionBar()
  }

  function openLawModal() {
    if (world.session.group !== 'EXPERIMENTAL') {
      world.message = '栈规：凭当轮提货联入库，两门共用一座货库。'
      render()
      return
    }
    if (actionBar.visible) closeActionBar(true)
    lawRequestSeq += 1
    world.clock.setPanel('trackB', true)
    lawModal = {
      ...lawModal,
      visible: true,
      isCompiling: false,
      quoteEcho: null,
      isCommitting: false,
      errorMessage: null,
    }
    renderLawModal()
  }

  async function handleSubmitFreeInput(rawText: string) {
    if (!actionBar.visible || actionBar.isCompiling) return
    const targetId = actionBar.targetId
    const attemptSnapshot = world.attemptId
    const mySeq = ++actionRequestSeq
    actionBar = {
      ...actionBar,
      isCompiling: true,
      errorMessage: null,
    }
    renderActionBar()

    const result = await world.executeTrackAInput(bridge, targetId, rawText, {
      isStale: () =>
        mySeq !== actionRequestSeq ||
        !actionBar.visible ||
        actionBar.targetId !== targetId ||
        world.attemptId !== attemptSnapshot,
    })

    if (
      result.status === 'STALE_DISCARDED' ||
      mySeq !== actionRequestSeq ||
      !actionBar.visible ||
      world.attemptId !== attemptSnapshot
    ) {
      return
    }

    if (result.status === 'CLARIFY') {
      actionBar = {
        ...actionBar,
        isCompiling: false,
        pendingClarification: {
          suggestedStepText: result.suggestedStepText,
          firstStepIntent: result.firstStepIntent,
          rawText,
        },
        errorMessage: null,
      }
      renderActionBar()
      return
    }

    if (result.status === 'REJECTED') {
      actionBar = {
        ...actionBar,
        isCompiling: false,
        errorMessage: result.reason,
      }
      renderActionBar()
      render()
      return
    }

    closeActionBar(false)
    render()
  }

  function handleConfirmClarification() {
    const pending = actionBar.pendingClarification
    if (!pending) return
    const result = world.confirmTrackAClarification(
      pending.firstStepIntent,
      pending.rawText,
    )
    if (result.status === 'REJECTED') {
      actionBar = {
        ...actionBar,
        pendingClarification: null,
        errorMessage: result.reason,
      }
      renderActionBar()
      render()
      return
    }
    closeActionBar(false)
    render()
  }

  function handleTriggerCachedSkill(skillId: string) {
    if (!actionBar.visible || actionBar.isCompiling) return
    const result = world.executeCachedSkill(skillId, actionBar.targetId)
    if (result.status === 'REJECTED') {
      actionBar = {
        ...actionBar,
        errorMessage: result.reason,
      }
      renderActionBar()
      render()
      return
    }
    closeActionBar(false)
    render()
  }

  async function handleDraftNewLaw(rawClause: string, targetId: string) {
    if (!lawModal.visible || lawModal.isCompiling) return
    const attemptSnapshot = world.attemptId
    const mySeq = ++lawRequestSeq
    lawModal = {
      ...lawModal,
      selectedTargetId: targetId,
      isCompiling: true,
      errorMessage: null,
    }
    renderLawModal()

    const res = await world.draftLaw(bridge, rawClause, targetId, {
      triggerZoneId: anchorAt(world.objects.plaque),
      isStale: () =>
        mySeq !== lawRequestSeq ||
        !lawModal.visible ||
        lawModal.selectedTargetId !== targetId ||
        world.attemptId !== attemptSnapshot,
    })

    if (
      (!res.ok && res.stale) ||
      mySeq !== lawRequestSeq ||
      !lawModal.visible ||
      world.attemptId !== attemptSnapshot
    ) {
      return
    }

    if (!res.ok) {
      lawModal = {
        ...lawModal,
        isCompiling: false,
        errorMessage: res.reason,
      }
      renderLawModal()
      render()
      return
    }

    lawModal = {
      ...lawModal,
      isCompiling: false,
      quoteEcho: res.quote,
      errorMessage: null,
    }
    renderLawModal()
    render()
  }

  function handleSelectLawTemplate(templateId: string, targetId: string) {
    if (!lawModal.visible || lawModal.isCompiling) return
    const res = world.selectLawTemplate(templateId, targetId)
    if (!res.ok) {
      lawModal = {
        ...lawModal,
        errorMessage: res.reason,
      }
      renderLawModal()
      return
    }
    lawModal = {
      ...lawModal,
      selectedTargetId: targetId,
      quoteEcho: res.quote,
      errorMessage: null,
    }
    renderLawModal()
  }

  function handleConfirmLawCast(castRequestId: string) {
    if (!lawModal.visible || lawModal.isCommitting) return
    lawModal = {
      ...lawModal,
      isCommitting: true,
      errorMessage: null,
    }
    renderLawModal()

    const res = world.confirmLawCast(castRequestId)
    if (!res.ok) {
      lawModal = {
        ...lawModal,
        isCommitting: false,
        errorMessage: res.reason,
      }
      renderLawModal()
      render()
      return
    }

    closeLawModal(false)
    render()
  }

  function handleCancelLawQuote() {
    if (lawModal.quoteEcho) {
      world.cancelLawQuote(lawModal.quoteEcho.castRequestId)
    }
    lawModal = {
      ...lawModal,
      quoteEcho: null,
      isCommitting: false,
      errorMessage: null,
    }
    renderLawModal()
  }

  function renderActionBar() {
    actionBarRoot.render(
      <ContextActionBar
        visible={actionBar.visible}
        anchorScreenPos={actionBar.anchorScreenPos}
        targetName={actionBar.targetName}
        targetTags={actionBar.targetTags}
        cachedSkillsForTarget={
          actionBar.visible
            ? world.getCachedSkillsFor(actionBar.targetId)
            : []
        }
        isCompiling={actionBar.isCompiling}
        pendingClarification={
          actionBar.pendingClarification
            ? {
                suggestedStepText:
                  actionBar.pendingClarification.suggestedStepText,
              }
            : null
        }
        errorMessage={actionBar.errorMessage}
        onSubmitFreeInput={(text) => {
          void handleSubmitFreeInput(text)
        }}
        onConfirmClarification={handleConfirmClarification}
        onTriggerCachedSkill={handleTriggerCachedSkill}
        onClose={() => closeActionBar(true)}
      />,
    )
  }

  function renderLawModal() {
    lawModalRoot.render(
      <LawPlaqueModal
        visible={lawModal.visible}
        sealsRemaining={world.sealsRemaining}
        availableTargets={availableLawTargets}
        selectedTargetId={lawModal.selectedTargetId}
        savedTemplates={world.getSavedTemplateViews()}
        isCompiling={lawModal.isCompiling}
        quoteEcho={lawModal.quoteEcho}
        isCommitting={lawModal.isCommitting}
        errorMessage={lawModal.errorMessage}
        onSelectTarget={(targetId) => {
          lawRequestSeq += 1
          lawModal = {
            ...lawModal,
            selectedTargetId: targetId,
            isCompiling: false,
            errorMessage: null,
          }
          renderLawModal()
        }}
        onDraftNewLaw={(clause, targetId) => {
          void handleDraftNewLaw(clause, targetId)
        }}
        onSelectTemplate={handleSelectLawTemplate}
        onConfirmCast={handleConfirmLawCast}
        onCancelQuote={handleCancelLawQuote}
        onClose={() => closeLawModal(true)}
      />,
    )
  }

  function confirmReset() {
    if (busy) return
    closeActionBar(true)
    closeLawModal(true)
    panels.open(
      '重试确认',
      <div className="flex flex-col gap-3 min-w-[260px]">
        <h3 className="font-serif-depot text-[16px] font-bold text-[#2C241E]">
          重试本轮确认
        </h3>
        <p className="text-[13px] text-[#3B4A44]">
          从河埠重新开始本轮？本次事件记录、已习得动作与法则模板将保留。
        </p>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            autoFocus
            onClick={() => panels.close()}
            className="px-3 py-1.5 text-[12px] text-[#3B4A44] bg-[#FAF7EE] border border-[#8C765A]/60 rounded-[3px] hover:bg-[#EFE8D6] cursor-pointer"
          >
            继续游玩
          </button>
          <button
            type="button"
            onClick={() => {
              panels.close()
              reset()
            }}
            className="px-3.5 py-1.5 text-[12px] font-medium text-[#FAF5EB] bg-[#B33A2B] border border-[#8F2B1E] rounded-[3px] hover:bg-[#992F22] cursor-pointer"
          >
            确认重试
          </button>
        </div>
      </div>,
    )
  }

  function reset() {
    history = allEvents()
    auditHistory = allAudits()
    elapsed += world.clock.tick
    world.dispose()
    world = new World(
      world.session,
      world.attempt + 1,
      sharedSkillCache,
      sharedLawTemplates,
    )
    world.isOfflineDegraded = bridge.offlineMode
    notice = ''
    render()
  }

  async function storage(load: boolean) {
    if (busy) return
    busy = true
    world.clock.setPanel('storage', true)
    try {
      if (load) {
        const s = await bridge.load()
        if (!s) {
          notice = '尚无手动存档。'
        } else if (s.v2) {
          const restored = World.restoreFromSave(s.v2)
          if (!restored.ok) {
            notice = restored.error
          } else {
            world.dispose()
            world = restored.world
            if (s.journal) world.restoreJournal(s.journal)
            auditHistory = s.audits ?? []
            world.isOfflineDegraded = bridge.offlineMode
            history = s.history
            elapsed = s.elapsed
            notice = '已读档（法则与印记已静默恢复）。'
          }
        } else {
          const restored = World.restore(s.current)
          world.dispose()
          world = restored
          history = s.history
          elapsed = s.elapsed
          notice = '已读档。'
        }
      } else {
        await bridge.save({
          current: world.snapshot(),
          v2: world.exportSave(),
          journal: world.journalSnapshot(),
          audits: [...allAudits()],
          history,
          elapsed,
        })
        notice = '已存档。'
      }
    } catch (e) {
      notice = '存读档失败：' + String(e)
    } finally {
      busy = false
      world.clock.setPanel('storage', false)
      render()
    }
  }

  function render() {
    const w = world
    const inventory: InventoryItemView[] = []
    for (const kind of ['RECEIPT', 'TEA_PACK'] as const) {
      const n = kind === 'RECEIPT' ? w.facts.receipt : w.facts.tea
      if (n !== null)
        inventory.push({
          kind,
          itemId: kind + n,
          name: (kind === 'RECEIPT' ? '真联' : '茶包') + lots[n].mark,
          serialCode: lots[n].serial,
          patternMark: lots[n].mark,
        })
    }

    hud.render(
      <HudOverlay
        groupMode={w.session.group}
        roundNumber={w.session.round}
        remainingRoundSec={Math.max(
          0,
          240 - Math.floor((elapsed + w.clock.tick) / 10),
        )}
        objectiveText={
          '委托　取' + w.lot.mark + '茶包 ' + w.lot.serial + '，交回船边'
        }
        completedPathsCount={Number(w.facts.delivered)}
        sealsRemaining={w.sealsRemaining}
        sealsMax={w.sealsMax}
        isOfflineDegraded={w.isOfflineDegraded || bridge.offlineMode}
        inventory={inventory}
        activeLaws={w.getActiveLawViews()}
        feedbackToast={
          w.message
            ? {
                id: String(w.events.length) + ':' + w.message,
                tone: inferToastTone(w.message),
                message: w.message,
              }
            : null
        }
        onDispelLaw={(instanceId) => {
          w.dispelLaw(instanceId)
          render()
        }}
        onSelectItem={() => {}}
        onResetAttempt={confirmReset}
        onExportLogs={() =>
          bridge.exportLogs(allEvents(), world.snapshot(), allAudits())
        }
      />,
    )

    const id = w.nearest()
    const isExp = w.session.group === 'EXPERIMENTAL'
    controls.render(
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-20 flex items-end justify-between px-3 sm:px-4 select-none">
        {/* Bottom-Left: Native Keyboard, Track A Right-Click & Track B Plaque Prompt */}
        <div className="pointer-events-auto depot-card rounded-[4px] px-3 py-1.5 flex items-center gap-2.5 text-[12px] text-[#3B4A44]">
          <span className="whitespace-nowrap">
            {isExp
              ? 'WASD 移动 · E 交互 · 右键物件自由行动 · 点选栈规牌改写'
              : '方向键 / WASD 移动 · E 交互'}
            {w.canCallGuard && ' · V 发出叫声'}
          </span>
          <span aria-hidden="true" className="w-px h-3.5 bg-[#8C765A]/30" />
          <strong className="font-serif-depot font-bold text-[#2C241E] whitespace-nowrap">
            {id
              ? id === 'plaque' && isExp
                ? 'E　栈规牌（改写法则）'
                : 'E　' + w.label(id)
              : '走近对象后交互'}
          </strong>
        </div>

        {/* Bottom-Right: Manual Save / Load */}
        <div className="pointer-events-auto depot-card rounded-[4px] px-2.5 py-1.5 flex items-center gap-1.5 text-[12px]">
          {notice && (
            <output className="text-[11px] text-[#4C5A54] mr-1 whitespace-nowrap">
              {notice}
            </output>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => storage(false)}
            className="whitespace-nowrap px-2.5 py-0.5 text-[12px] text-[#2C241E] bg-[#FAF7EE] border border-[#8C765A]/55 rounded-[3px] hover:bg-[#EFE8D6] disabled:opacity-45 cursor-pointer"
          >
            存档
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => storage(true)}
            className="whitespace-nowrap px-2.5 py-0.5 text-[12px] text-[#2C241E] bg-[#FAF7EE] border border-[#8C765A]/55 rounded-[3px] hover:bg-[#EFE8D6] disabled:opacity-45 cursor-pointer"
          >
            读档
          </button>
        </div>
      </div>,
    )
  }

  onBridgeReady?.(bridge, () => {
    world.isOfflineDegraded = bridge.offlineMode
    render()
  })

  render()
  renderActionBar()
  renderLawModal()
  const game = mountMap(() => world, render, openActionBar, openLawModal)

  return () => {
    closeActionBar(false)
    closeLawModal(false)
    world.dispose()
    panels.dispose()
    game.destroy(true)
    hud.unmount()
    controls.unmount()
    actionBarRoot.unmount()
    actionBarHost.remove()
    lawModalRoot.unmount()
    lawModalHost.remove()
  }
}

let currentGroup: Group =
  params.get('group') === 'control' ? 'CONTROL' : 'EXPERIMENTAL'
let disposeLiveGame: (() => void) | null = null
let activeBridge: IPlatformBridge | null = null
let activeRerender: (() => void) | null = null
let previewReactRoot: Root | null = null
let devSwitcherRoot: Root | null = null

function enterLiveGame(group: Group = currentGroup) {
  currentGroup = group
  if (previewReactRoot) {
    previewReactRoot.unmount()
    previewReactRoot = null
  }
  previewRootEl.classList.add('hidden')
  gameShellEl.classList.remove('hidden')
  if (disposeLiveGame) {
    disposeLiveGame()
    disposeLiveGame = null
  }
  disposeLiveGame = mountLiveGame(currentGroup, (bridge, rerender) => {
    activeBridge = bridge
    activeRerender = rerender
  })
  renderDevSwitcher(false)
}

async function enterDevPreview() {
  if (!import.meta.env.DEV) return
  if (disposeLiveGame) {
    disposeLiveGame()
    disposeLiveGame = null
  }
  activeBridge = null
  activeRerender = null
  gameShellEl.classList.add('hidden')
  previewRootEl.classList.remove('hidden')
  const { PreviewHarness } = await import('./PreviewHarness')
  if (!previewReactRoot) {
    previewReactRoot = createRoot(previewRootEl)
  }
  previewReactRoot.render(
    <PreviewHarness
      onSwitchToLiveGame={() => {
        const nextUrl = new URL(location.href)
        nextUrl.searchParams.delete('preview')
        history.replaceState(null, '', nextUrl.toString())
        enterLiveGame(currentGroup)
      }}
    />,
  )
  renderDevSwitcher(true)
}

function renderDevSwitcher(inPreview: boolean) {
  // Strictly dev-only: completely excluded in production builds
  if (!import.meta.env.DEV) return
  if (!devSwitcherRoot) {
    devSwitcherRoot = createRoot(devSwitcherEl)
  }
  if (inPreview) {
    devSwitcherRoot.render(null)
    return
  }
  const isOffline = Boolean(activeBridge?.offlineMode)
  devSwitcherRoot.render(
    <div className="fixed bottom-12 right-3 sm:right-4 z-30 pointer-events-auto flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => {
          if (!activeBridge) return
          activeBridge.setOffline(!activeBridge.offlineMode)
          activeRerender?.()
          renderDevSwitcher(false)
        }}
        className="px-2.5 py-1 text-[11px] font-medium text-[#E9E2D0] bg-[#22322D]/90 border border-[#8C765A]/60 rounded-[3px] hover:bg-[#2F443D] shadow-sm cursor-pointer whitespace-nowrap"
      >
        {isOffline ? '恢复在线' : '模拟断网'}
      </button>
      <button
        type="button"
        onClick={() => {
          const nextGroup: Group =
            currentGroup === 'EXPERIMENTAL' ? 'CONTROL' : 'EXPERIMENTAL'
          const nextUrl = new URL(location.href)
          nextUrl.searchParams.set(
            'group',
            nextGroup === 'CONTROL' ? 'control' : 'experimental',
          )
          history.replaceState(null, '', nextUrl.toString())
          enterLiveGame(nextGroup)
        }}
        className="px-2.5 py-1 text-[11px] font-medium text-[#E9E2D0] bg-[#22322D]/90 border border-[#8C765A]/60 rounded-[3px] hover:bg-[#2F443D] shadow-sm cursor-pointer whitespace-nowrap"
      >
        切至{currentGroup === 'EXPERIMENTAL' ? '对照组' : '实验组'}
      </button>
      <button
        type="button"
        onClick={() => {
          const nextUrl = new URL(location.href)
          nextUrl.searchParams.set('preview', 'ui')
          history.replaceState(null, '', nextUrl.toString())
          void enterDevPreview()
        }}
        className="px-2.5 py-1 text-[11px] font-medium text-[#E9E2D0] bg-[#22322D]/90 border border-[#8C765A]/60 rounded-[3px] hover:bg-[#2F443D] shadow-sm cursor-pointer whitespace-nowrap"
      >
        开发预览 · UI 调试壳
      </button>
    </div>,
  )
}

// Default: Real Phaser 3 game. PreviewHarness ONLY in DEV when ?preview=ui is set.
if (import.meta.env.DEV && params.get('preview') === 'ui') {
  void enterDevPreview()
} else {
  enterLiveGame(currentGroup)
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposeLiveGame?.()
    previewReactRoot?.unmount()
    devSwitcherRoot?.unmount()
  })
}
