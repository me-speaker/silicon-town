import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { HudOverlay } from './ui/HudOverlay'
import { ContextActionBar } from './ui/ContextActionBar'
import { LawPlaqueModal } from './ui/LawPlaqueModal'
import type {
  ActiveLawView,
  CachedSkillView,
  InventoryItemView,
  LawQuoteEchoView,
  LawTemplateView,
  WorldFeedbackToast,
} from './ui/contracts'

const TARGETS = [
  { id: 'door-a', name: '库门 A', domainLabel: '门禁域 · 甲-04' },
  { id: 'door-b', name: '库门 B', domainLabel: '门禁域 · 乙-17' },
  { id: 'bridge', name: '短桥', domainLabel: '通行域 · 河埠南侧' },
]

const SAVED_TEMPLATES: LawTemplateView[] = [
  {
    templateId: 'tpl-pass-cloud',
    revision: 2,
    title: '凭云纹签暂开库门',
    domainLabel: '门禁域',
  },
  {
    templateId: 'tpl-bridge-toll',
    revision: 1,
    title: '短桥仅放行持真联者',
    domainLabel: '通行域',
  },
  {
    templateId: 'tpl-quiet-corridor',
    revision: 1,
    title: '侧廊闻声暂离巡守位',
    domainLabel: '巡守域',
  },
]

const INITIAL_INVENTORY: InventoryItemView[] = [
  {
    itemId: 'slip-water-04',
    name: '真联水纹签',
    patternMark: '水纹签',
    serialCode: '甲-04',
    kind: 'RECEIPT',
    isEquipped: true,
  },
  {
    itemId: 'tea-cloud-17',
    name: '云纹茶包',
    patternMark: '云纹签',
    serialCode: '乙-17',
    kind: 'TEA_PACK',
    isEquipped: false,
  },
]

const INITIAL_LAWS: ActiveLawView[] = [
  {
    instanceId: 'law-door-a-01',
    title: '水纹真联放行令',
    targetName: '库门 A',
    remainingSec: 28,
    summary: '核验水纹签后自动抬闩，允许往返取茶。',
  },
  {
    instanceId: 'law-bridge-02',
    title: '短桥禁噪规约',
    targetName: '短桥',
    remainingSec: null,
    summary: '桥面维持肃静，巡守不主动跨桥盘查。',
  },
]

interface GreyboxStation {
  id: string
  name: string
  badge: string
  tags: string[]
  x: number
  y: number
  kind: 'plaque' | 'object' | 'npc' | 'door'
}

const GREYBOX_STATIONS: GreyboxStation[] = [
  {
    id: 'boat',
    name: '河埠船工',
    badge: '舟',
    tags: ['委托人', '收货点'],
    x: 11,
    y: 35,
    kind: 'npc',
  },
  {
    id: 'slip0',
    name: '单据台 · 水纹联',
    badge: '≋',
    tags: ['单据', '甲-04'],
    x: 26,
    y: 25,
    kind: 'object',
  },
  {
    id: 'clerk',
    name: '柜台核验员',
    badge: '验',
    tags: ['核验官', '门禁看守'],
    x: 40,
    y: 34,
    kind: 'npc',
  },
  {
    id: 'door-a',
    name: '库门 A',
    badge: 'A',
    tags: ['门禁域', '甲-04'],
    x: 47,
    y: 24,
    kind: 'door',
  },
  {
    id: 'door-b',
    name: '库门 B',
    badge: 'B',
    tags: ['门禁域', '乙-17'],
    x: 47,
    y: 48,
    kind: 'door',
  },
  {
    id: 'tea0',
    name: '茶架 · 水纹茶包',
    badge: '茶',
    tags: ['货品', '水纹签'],
    x: 61,
    y: 30,
    kind: 'object',
  },
  {
    id: 'plaque',
    name: '桥埠栈规牌',
    badge: '规',
    tags: ['轨二入口', '立规牌匾'],
    x: 35,
    y: 74,
    kind: 'plaque',
  },
  {
    id: 'guard',
    name: '巡守茶丁',
    badge: '守',
    tags: ['巡守域', '易受声响吸引'],
    x: 76,
    y: 66,
    kind: 'npc',
  },
  {
    id: 'jar',
    name: '凹间青瓷茶罐',
    badge: '罐',
    tags: ['可敲击', '空心瓷罐'],
    x: 84,
    y: 78,
    kind: 'object',
  },
]

export function PreviewHarness({
  onSwitchToLiveGame,
}: {
  onSwitchToLiveGame?: () => void
}) {
  // HUD core states
  const [groupMode, setGroupMode] = useState<'CONTROL' | 'EXPERIMENTAL'>(
    'EXPERIMENTAL',
  )
  const [roundNumber, setRoundNumber] = useState<1 | 2>(1)
  const [remainingRoundSec, setRemainingRoundSec] = useState(186)
  const [completedPathsCount, setCompletedPathsCount] = useState(1)
  const [sealsRemaining, setSealsRemaining] = useState(3)
  const sealsMax = 4
  const [isOfflineDegraded, setIsOfflineDegraded] = useState(false)
  const [inventory, setInventory] =
    useState<InventoryItemView[]>(INITIAL_INVENTORY)
  const [activeLaws, setActiveLaws] = useState<ActiveLawView[]>(INITIAL_LAWS)
  const [feedbackToast, setFeedbackToast] = useState<WorldFeedbackToast | null>(
    {
      id: 'welcome-qa',
      speaker: '系统',
      tone: 'INFO',
      message: '右键灰盒地图物件可唤出行动条，点击「栈规牌」或下方 QA 调试栏测试全部状态。',
    },
  )

  // Track 1: ContextActionBar state
  const [actionVisible, setActionVisible] = useState(false)
  const [actionAnchor, setActionAnchor] = useState({ x: 640, y: 360 })
  const [actionTarget, setActionTarget] = useState({
    name: '凹间青瓷茶罐',
    tags: ['可敲击', '空心瓷罐'],
  })
  const [cachedSkills, setCachedSkills] = useState<CachedSkillView[]>([])
  const [actionCompiling, setActionCompiling] = useState(false)
  const [pendingClarification, setPendingClarification] = useState<{
    suggestedStepText: string
  } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // Track 2: LawPlaqueModal state
  const [plaqueVisible, setPlaqueVisible] = useState(false)
  const [selectedTargetId, setSelectedTargetId] = useState('door-b')
  const [plaqueCompiling, setPlaqueCompiling] = useState(false)
  const [quoteEcho, setQuoteEcho] = useState<LawQuoteEchoView | null>(null)
  const [isCommitting, setIsCommitting] = useState(false)
  const [plaqueError, setPlaqueError] = useState<string | null>(null)

  // QA drawer collapse state
  const [qaOpen, setQaOpen] = useState(true)

  // Timers tracked strictly inside PreviewHarness (never inside src/ui/)
  const timersRef = useRef<number[]>([])
  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id)
      fn()
    }, ms)
    timersRef.current.push(id)
  }
  const clearAllTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current = []
  }

  useEffect(() => clearAllTimers, [])

  const pushToast = (
    tone: WorldFeedbackToast['tone'],
    message: string,
    speaker?: string,
  ) => {
    setFeedbackToast({
      id: `${Date.now()}-${Math.random()}`,
      speaker,
      tone,
      message,
    })
  }

  const objectiveText =
    roundNumber === 1
      ? '委托　取水纹签茶包 甲-04，交回河埠船边'
      : '委托　取云纹签茶包 乙-17，交回河埠船边'

  // --- Track 1 QA Presets ---
  const openActionNormal = () => {
    clearAllTimers()
    setPlaqueVisible(false)
    setGroupMode('EXPERIMENTAL')
    setActionTarget({ name: '凹间青瓷茶罐', tags: ['可敲击', '空心瓷罐'] })
    setActionAnchor({
      x: Math.round(window.innerWidth * 0.62),
      y: Math.round(window.innerHeight * 0.44),
    })
    setCachedSkills([])
    setActionCompiling(false)
    setPendingClarification(null)
    setActionError(null)
    setActionVisible(true)
  }

  const openActionCompiling2s = () => {
    openActionNormal()
    setActionCompiling(true)
    schedule(() => {
      setActionCompiling(false)
      setPendingClarification({
        suggestedStepText: '可先敲响眼前的青瓷茶罐，引开侧廊巡守后再取茶包',
      })
      pushToast('INFO', '语义推演完成，请确认拆解后的先行动作。', '系统')
    }, 2000)
  }

  const openActionClarification = () => {
    openActionNormal()
    setPendingClarification({
      suggestedStepText: '可先敲响眼前的茶罐，用脆响声吸引巡守离开通道',
    })
  }

  const openActionCachedSkill = () => {
    openActionNormal()
    setCachedSkills([
      { skillId: 'skill-knock-jar', displayName: '敲响', hotkey: '1' },
      { skillId: 'skill-peek-jar', displayName: '细听回声', hotkey: '2' },
    ])
  }

  const openActionRejected = () => {
    openActionNormal()
    setActionError(
      '超出当前物件交互能力范围：青瓷茶罐无法直接开启库门，请尝试其他意图。',
    )
  }

  // --- Track 2 QA Presets ---
  const openPlaqueDraft = () => {
    clearAllTimers()
    setActionVisible(false)
    setGroupMode('EXPERIMENTAL')
    setSelectedTargetId('door-a')
    setPlaqueCompiling(false)
    setQuoteEcho(null)
    setIsCommitting(false)
    setPlaqueError(null)
    setPlaqueVisible(true)
  }

  const openPlaqueDoorBEcho = (afford = true, committing = false) => {
    clearAllTimers()
    setActionVisible(false)
    setGroupMode('EXPERIMENTAL')
    setSelectedTargetId('door-b')
    setSealsRemaining(afford ? 3 : 1)
    setPlaqueCompiling(false)
    setPlaqueError(null)
    setIsCommitting(committing)
    setQuoteEcho({
      castRequestId: `cast-door-b-${Date.now()}`,
      templateTitle: '凭云纹签暂开库门',
      targetName: '库门 B',
      triggerDesc: '玩家手持「云纹签 乙-17」靠近库门 B 两格以内',
      effectDesc: '库门 B 自动抬闩放行，期间不触发核验员拦截',
      durationDesc: '持续 20 秒，超时后门栓复位',
      dispelDesc: '随时在右上角生效栈规中点击「解除」立即失效',
      priorityNote: '现有封门令仍有效；若同时存在封门令，封锁规则优先于放行。',
      costSeals: 2,
      canAfford: afford,
    })
    setPlaqueVisible(true)
  }

  // --- Interactive Map Click / Context Menu ---
  const handleStationContextMenu = (
    e: MouseEvent,
    station: GreyboxStation,
  ) => {
    e.preventDefault()
    if (groupMode !== 'EXPERIMENTAL') {
      pushToast('INFO', '当前为对照组，仅保留原生键盘交互，轨一行动条不启用。', '系统')
      return
    }
    clearAllTimers()
    setPlaqueVisible(false)
    setActionTarget({ name: station.name, tags: station.tags })
    setActionAnchor({ x: e.clientX, y: e.clientY })
    setActionCompiling(false)
    setPendingClarification(null)
    setActionError(null)
    setCachedSkills(
      station.id === 'jar'
        ? [{ skillId: 'skill-knock-jar', displayName: '敲响', hotkey: '1' }]
        : [],
    )
    setActionVisible(true)
  }

  // --- Pure Component Callbacks ---
  const handleSubmitFreeInput = (rawText: string) => {
    clearAllTimers()
    setActionError(null)
    setActionCompiling(true)
    schedule(() => {
      setActionCompiling(false)
      if (/敲|打|响/.test(rawText)) {
        setPendingClarification({
          suggestedStepText: `可先对「${actionTarget.name}」执行：${rawText}`,
        })
      } else if (/砸|破|强行/.test(rawText)) {
        setActionError('该动作违背茶栈器物约束，未能通过规则校验。')
      } else {
        setActionVisible(false)
        pushToast(
          'SUCCESS',
          `已对「${actionTarget.name}」执行：${rawText}`,
          '系统',
        )
      }
    }, 2000)
  }

  const handleConfirmClarification = () => {
    setPendingClarification(null)
    setActionVisible(false)
    setCachedSkills([
      { skillId: 'skill-knock-jar', displayName: '敲响', hotkey: '1' },
    ])
    pushToast(
      'SUCCESS',
      '青瓷茶罐发出清脆回响，侧廊巡守已闻声移步查探！',
      '系统',
    )
  }

  const handleTriggerCachedSkill = (skillId: string) => {
    setActionVisible(false)
    pushToast(
      'SUCCESS',
      `已快速触发已习得动作（${skillId === 'skill-knock-jar' ? '敲响' : '细听回声'}），跳过编译。`,
      '系统',
    )
  }

  const handleDraftNewLaw = (rawClause: string, targetId: string) => {
    clearAllTimers()
    setPlaqueError(null)
    setPlaqueCompiling(true)
    const targetName =
      TARGETS.find((t) => t.id === targetId)?.name ?? targetId
    schedule(() => {
      setPlaqueCompiling(false)
      setQuoteEcho({
        castRequestId: `cast-custom-${Date.now()}`,
        templateTitle: '自定义栈规条款',
        targetName,
        triggerDesc: `针对「${targetName}」触发：${rawClause}`,
        effectDesc: `按条款调整「${targetName}」的通行与核验判定`,
        durationDesc: '持续 30 秒，到期自动复原',
        dispelDesc: '可随时于右上角点击「解除」终止条款',
        priorityNote: '若存在更高优先级封门令，仍以封锁为先。',
        costSeals: 2,
        canAfford: sealsRemaining >= 2,
      })
    }, 1400)
  }

  const handleSelectTemplate = (templateId: string, targetId: string) => {
    const tpl = SAVED_TEMPLATES.find((t) => t.templateId === templateId)
    const targetName =
      TARGETS.find((t) => t.id === targetId)?.name ?? targetId
    setPlaqueError(null)
    setQuoteEcho({
      castRequestId: `cast-tpl-${templateId}-${Date.now()}`,
      templateTitle: tpl?.title ?? '复用栈规模板',
      targetName,
      triggerDesc: `复用模板免编译：于「${targetName}」核对对应货签`,
      effectDesc: `允许持匹配真联者通过「${targetName}」并记录取货路径`,
      durationDesc: '持续 25 秒（模板标准时长）',
      dispelDesc: '在右上角生效栈规列表点击「解除」即刻撤回',
      priorityNote: '现有封门令仍有效；封锁指令优先级高于临时放行。',
      costSeals: 2,
      canAfford: sealsRemaining >= 2,
    })
  }

  const handleConfirmCast = (_castRequestId: string) => {
    if (!quoteEcho || !quoteEcho.canAfford || isCommitting) return
    setIsCommitting(true)
    const activeQuote = quoteEcho
    schedule(() => {
      setIsCommitting(false)
      setSealsRemaining((prev) => Math.max(0, prev - activeQuote.costSeals))
      setActiveLaws((prev) => [
        {
          instanceId: `law-${Date.now()}`,
          title: activeQuote.templateTitle,
          targetName: activeQuote.targetName,
          remainingSec: 25,
          summary: activeQuote.effectDesc,
        },
        ...prev,
      ])
      setQuoteEcho(null)
      setPlaqueVisible(false)
      pushToast(
        'SUCCESS',
        `栈规「${activeQuote.templateTitle}」已于 ${activeQuote.targetName} 生效，消耗 ${activeQuote.costSeals} 枚印记。`,
        '栈规牌',
      )
    }, 900)
  }

  const handleResetAll = () => {
    clearAllTimers()
    setGroupMode('EXPERIMENTAL')
    setRoundNumber(1)
    setRemainingRoundSec(186)
    setCompletedPathsCount(1)
    setSealsRemaining(3)
    setIsOfflineDegraded(false)
    setInventory(INITIAL_INVENTORY)
    setActiveLaws(INITIAL_LAWS)
    setActionVisible(false)
    setPlaqueVisible(false)
    setQuoteEcho(null)
    setIsCommitting(false)
    pushToast('INFO', '已重置 QA 预览沙盒至初始演示状态。', '系统')
  }

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-[#2E4642] select-none"
      onMouseDown={() => {
        if (actionVisible && !actionCompiling) setActionVisible(false)
      }}
    >
      {/* Background: Jiangnan River-Dock Top-Down Greybox Map */}
      <div className="absolute inset-0 flex items-center justify-center p-6 sm:p-10">
        <div className="relative w-full max-w-[1160px] aspect-[992/512] rounded-[6px] overflow-hidden border border-[#6E8278]/55 shadow-[0_20px_60px_rgba(12,22,20,0.45)] bg-[#35514C]">
          {/* Subtle Architectural Water & Courtyard Blueprint */}
          <svg
            viewBox="0 0 992 512"
            className="w-full h-full block"
            aria-label="江南河埠茶栈灰盒示意图"
          >
            {/* Canal Water Background */}
            <rect width="992" height="512" fill="#324F4B" />
            <g stroke="#50716C" strokeWidth="1" strokeOpacity="0.45" fill="none">
              <path d="M18 46 Q55 36 92 46 T166 46" />
              <path d="M24 446 Q68 434 112 446 T200 446" />
              <path d="M740 48 Q786 38 832 48 T924 48" />
              <path d="M260 365 Q300 356 340 365 T420 365" />
            </g>

            {/* Courtyard Rooms (aligned to level.ts proportions) */}
            {/* 河埠 */}
            <rect
              x="32"
              y="96"
              width="160"
              height="320"
              rx="6"
              fill="#B9CAC0"
              stroke="#5A6E65"
              strokeWidth="2"
            />
            {/* 单据台 */}
            <rect
              x="192"
              y="64"
              width="256"
              height="192"
              rx="6"
              fill="#E2D9BD"
              stroke="#7A6A52"
              strokeWidth="2"
            />
            {/* 共用货库 */}
            <rect
              x="480"
              y="32"
              width="320"
              height="256"
              rx="6"
              fill="#D9CEB2"
              stroke="#7A6A52"
              strokeWidth="2"
            />
            {/* 巡守侧廊 */}
            <rect
              x="752"
              y="288"
              width="48"
              height="100"
              rx="4"
              fill="#B7C1AC"
              stroke="#64705E"
              strokeWidth="2"
            />
            {/* 短桥 */}
            <rect
              x="192"
              y="372"
              width="352"
              height="44"
              rx="4"
              fill="#BD9C77"
              stroke="#6E5236"
              strokeWidth="2"
            />
            {/* 卸货坪 */}
            <rect
              x="544"
              y="366"
              width="272"
              height="104"
              rx="6"
              fill="#CAC4AE"
              stroke="#6F6A5A"
              strokeWidth="2"
            />
            {/* 凹间 */}
            <rect
              x="816"
              y="394"
              width="128"
              height="76"
              rx="6"
              fill="#D7CFBC"
              stroke="#7A6D57"
              strokeWidth="2"
            />

            {/* Warehouse Doors A & B */}
            <rect x="448" y="96" width="32" height="32" fill="#8E644E" />
            <rect x="448" y="224" width="32" height="32" fill="#8E644E" />

            {/* Room Labels */}
            <g
              fontFamily="Noto Serif SC, Songti SC, serif"
              fontSize="15"
              fontWeight="700"
              fill="#354B43"
              opacity="0.72"
            >
              <text x="86" y="388">
                河埠
              </text>
              <text x="292" y="92">
                单据台
              </text>
              <text x="614" y="64">
                共用货库
              </text>
              <text x="348" y="400" fill="#462F1B">
                短桥
              </text>
              <text x="652" y="454">
                卸货坪
              </text>
              <text x="862" y="422">
                凹间
              </text>
            </g>
          </svg>

          {/* Interactive Greybox Hotspots (Right-Click for Track 1, Click Plaque for Track 2) */}
          {GREYBOX_STATIONS.map((station) => (
            <button
              key={station.id}
              type="button"
              style={{ left: `${station.x}%`, top: `${station.y}%` }}
              onClick={(e) => {
                e.stopPropagation()
                if (station.kind === 'plaque') {
                  openPlaqueDraft()
                } else {
                  handleStationContextMenu(e, station)
                }
              }}
              onContextMenu={(e) => handleStationContextMenu(e, station)}
              title={
                station.kind === 'plaque'
                  ? '点击打开栈规牌'
                  : '左键或右键唤出轨一行动条'
              }
              className="absolute -translate-x-1/2 -translate-y-1/2 group flex flex-col items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FAF5EB]"
            >
              <span
                className={`w-8 h-8 rounded-[4px] flex items-center justify-center font-serif-depot text-[14px] font-bold shadow-sm border transition-transform duration-150 group-hover:scale-110 ${
                  station.kind === 'plaque'
                    ? 'bg-[#B33A2B] text-[#FAF5EB] border-[#7D2217]'
                    : station.kind === 'door'
                      ? 'bg-[#7A563E] text-[#FAF5EB] border-[#533928]'
                      : station.kind === 'npc'
                        ? 'bg-[#3C6053] text-[#FAF5EB] border-[#29443A]'
                        : 'bg-[#8A6539] text-[#FAF5EB] border-[#5E4425]'
                }`}
              >
                {station.badge}
              </span>
              <span className="px-1.5 py-0.5 text-[11px] font-medium text-[#2C241E] bg-[#F7F3E8]/92 border border-[#8C765A]/60 rounded-[2px] whitespace-nowrap">
                {station.name}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Pure Presentational HUD Overlay */}
      <HudOverlay
        groupMode={groupMode}
        roundNumber={roundNumber}
        remainingRoundSec={remainingRoundSec}
        objectiveText={objectiveText}
        completedPathsCount={completedPathsCount}
        sealsRemaining={sealsRemaining}
        sealsMax={sealsMax}
        isOfflineDegraded={isOfflineDegraded}
        inventory={inventory}
        activeLaws={activeLaws}
        feedbackToast={feedbackToast}
        onDispelLaw={(id) => {
          const target = activeLaws.find((l) => l.instanceId === id)
          setActiveLaws((prev) => prev.filter((l) => l.instanceId !== id))
          if (target) {
            pushToast('INFO', `已解除栈规「${target.title}」。`, '系统')
          }
        }}
        onSelectItem={(itemId) => {
          setInventory((prev) =>
            prev.map((item) => ({
              ...item,
              isEquipped: item.itemId === itemId,
            })),
          )
        }}
        onResetAttempt={() => {
          setRemainingRoundSec(240)
          setCompletedPathsCount(0)
          pushToast('INFO', '已开启新的尝试编号并重置本轮状态。', '系统')
        }}
        onExportLogs={() => {
          pushToast('SUCCESS', '已触发日志导出回调（预览沙盒模拟）。', '系统')
        }}
      />

      {/* Track 1: Pure ContextActionBar */}
      <ContextActionBar
        visible={actionVisible}
        anchorScreenPos={actionAnchor}
        targetName={actionTarget.name}
        targetTags={actionTarget.tags}
        cachedSkillsForTarget={cachedSkills}
        isCompiling={actionCompiling}
        pendingClarification={pendingClarification}
        errorMessage={actionError}
        onSubmitFreeInput={handleSubmitFreeInput}
        onConfirmClarification={handleConfirmClarification}
        onTriggerCachedSkill={handleTriggerCachedSkill}
        onClose={() => {
          clearAllTimers()
          setActionCompiling(false)
          setActionVisible(false)
        }}
      />

      {/* Track 2: Pure LawPlaqueModal */}
      <LawPlaqueModal
        visible={plaqueVisible}
        sealsRemaining={sealsRemaining}
        availableTargets={TARGETS}
        selectedTargetId={selectedTargetId}
        savedTemplates={SAVED_TEMPLATES}
        isCompiling={plaqueCompiling}
        quoteEcho={quoteEcho}
        isCommitting={isCommitting}
        errorMessage={plaqueError}
        onSelectTarget={setSelectedTargetId}
        onDraftNewLaw={handleDraftNewLaw}
        onSelectTemplate={handleSelectTemplate}
        onConfirmCast={handleConfirmCast}
        onCancelQuote={() => {
          setQuoteEcho(null)
          setIsCommitting(false)
          setPlaqueError(null)
        }}
        onClose={() => {
          if (isCommitting) return
          clearAllTimers()
          setPlaqueCompiling(false)
          setPlaqueVisible(false)
        }}
      />

      {/* Collapsible QA State Debug Bar (Bottom Edge, Dev-Only Harness) */}
      <aside
        aria-label="QA 状态调试栏"
        onMouseDown={(e) => e.stopPropagation()}
        className="fixed bottom-2.5 right-3 z-40 max-w-[min(520px,calc(100vw-24px))]"
      >
        {!qaOpen ? (
          <div className="flex items-center gap-1.5">
            {onSwitchToLiveGame && (
              <button
                type="button"
                onClick={onSwitchToLiveGame}
                className="px-2.5 py-1.5 text-[12px] font-medium text-[#FAF5EB] bg-[#2E3F39]/95 border border-[#8C765A]/60 rounded-[4px] hover:bg-[#22312C] cursor-pointer whitespace-nowrap"
              >
                返回真实 Phaser 游戏
              </button>
            )}
            <button
              type="button"
              onClick={() => setQaOpen(true)}
              className="px-3 py-1.5 text-[12px] font-medium text-[#2C241E] bg-[#F7F3E8]/95 border border-[#725D44] rounded-[4px] shadow-md hover:bg-[#EFE8D6] cursor-pointer whitespace-nowrap"
            >
              展开 QA 调试栏
            </button>
          </div>
        ) : (
          <div className="rounded-[5px] bg-[#222E2A]/95 text-[#EFE9DC] border border-[#8C765A]/75 shadow-[0_12px_36px_rgba(0,0,0,0.42)] backdrop-blur-md p-3 text-[11px]">
            <div className="flex items-center justify-between gap-3 pb-2 border-b border-[#8C765A]/30">
              <div className="flex items-center gap-2">
                <span className="font-serif-depot text-[12px] font-bold text-[#F7F3E8]">
                  UI QA 状态调试栏
                </span>
                <span className="text-[#A8B6B0]">仅开发预览</span>
              </div>
              <div className="flex items-center gap-1.5">
                {onSwitchToLiveGame && (
                  <button
                    type="button"
                    onClick={onSwitchToLiveGame}
                    className="px-2 py-0.5 text-[11px] bg-[#364D45] hover:bg-[#436157] text-[#FAF5EB] border border-[#8C765A]/50 rounded-[3px] cursor-pointer whitespace-nowrap"
                  >
                    返回真实游戏
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="px-2 py-0.5 text-[11px] bg-[#313E3A] hover:bg-[#3F4E49] text-[#E6DEC9] border border-[#8C765A]/40 rounded-[3px] cursor-pointer whitespace-nowrap"
                >
                  重置
                </button>
                <button
                  type="button"
                  onClick={() => setQaOpen(false)}
                  className="px-2 py-0.5 text-[11px] bg-[#313E3A] hover:bg-[#3F4E49] text-[#E6DEC9] border border-[#8C765A]/40 rounded-[3px] cursor-pointer whitespace-nowrap"
                >
                  收起
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex flex-col gap-2">
              {/* Group & Round */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[#A5B4AE] w-[52px] shrink-0">组别轮次</span>
                <button
                  type="button"
                  onClick={() =>
                    setGroupMode((g) =>
                      g === 'CONTROL' ? 'EXPERIMENTAL' : 'CONTROL',
                    )
                  }
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/55 bg-[#2F3F3A] hover:bg-[#3C504A] text-[#FAF5EB] cursor-pointer"
                >
                  切至{groupMode === 'CONTROL' ? '实验组' : '对照组'}
                </button>
                <button
                  type="button"
                  onClick={() => setRoundNumber((r) => (r === 1 ? 2 : 1))}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  切至第 {roundNumber === 1 ? 2 : 1} 轮
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRemainingRoundSec((s) => (s <= 30 ? 186 : 18))
                  }
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  {remainingRoundSec <= 30 ? '恢复充裕倒计时' : '模拟余时紧迫'}
                </button>
              </div>

              {/* Track 1: ContextActionBar */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[#A5B4AE] w-[52px] shrink-0">行动条</span>
                <button
                  type="button"
                  onClick={openActionNormal}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  正常输入
                </button>
                <button
                  type="button"
                  onClick={openActionCompiling2s}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  编译 2s
                </button>
                <button
                  type="button"
                  onClick={openActionClarification}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  二步澄清
                </button>
                <button
                  type="button"
                  onClick={openActionCachedSkill}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  已学「敲响」
                </button>
                <button
                  type="button"
                  onClick={openActionRejected}
                  className="px-2 py-1 rounded-[3px] border border-[#B33A2B]/60 bg-[#3E2724] hover:bg-[#52322D] cursor-pointer"
                >
                  拒绝报错
                </button>
              </div>

              {/* Track 2: LawPlaqueModal */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[#A5B4AE] w-[52px] shrink-0">栈规牌</span>
                <button
                  type="button"
                  onClick={openPlaqueDraft}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/45 bg-[#2A3733] hover:bg-[#374843] cursor-pointer"
                >
                  起草态
                </button>
                <button
                  type="button"
                  onClick={() => openPlaqueDoorBEcho(true, false)}
                  className="px-2 py-1 rounded-[3px] border border-[#2E6F5E]/70 bg-[#233E37] hover:bg-[#2C4F46] cursor-pointer"
                >
                  复用进门 B 回显
                </button>
                <button
                  type="button"
                  onClick={() => openPlaqueDoorBEcho(false, false)}
                  className="px-2 py-1 rounded-[3px] border border-[#B33A2B]/60 bg-[#3E2724] hover:bg-[#52322D] cursor-pointer"
                >
                  印记不足
                </button>
                <button
                  type="button"
                  onClick={() => openPlaqueDoorBEcho(true, true)}
                  className="px-2 py-1 rounded-[3px] border border-[#A4661F]/65 bg-[#3D3121] hover:bg-[#4E3E29] cursor-pointer"
                >
                  确认中防重
                </button>
              </div>

              {/* Scene Toasts & Offline Degraded */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[#A5B4AE] w-[52px] shrink-0">反馈提示</span>
                <button
                  type="button"
                  onClick={() =>
                    pushToast(
                      'REJECT',
                      '你手里是云纹签 乙-17，本轮委托要的是水纹签 甲-04，请回单据台核对！',
                      '核验员',
                    )
                  }
                  className="px-2 py-1 rounded-[3px] border border-[#B33A2B]/60 bg-[#3E2724] hover:bg-[#52322D] cursor-pointer"
                >
                  拒收错联
                </button>
                <button
                  type="button"
                  onClick={() =>
                    pushToast(
                      'WARNING',
                      '交错茶包！这包是云纹签 乙-17，货签不符，可回货库更换。',
                      '船工',
                    )
                  }
                  className="px-2 py-1 rounded-[3px] border border-[#A4661F]/65 bg-[#3D3121] hover:bg-[#4E3E29] cursor-pointer"
                >
                  交错茶包
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsOfflineDegraded((v) => !v)
                    pushToast(
                      'WARNING',
                      '网络连接中断，已切换离线降级模式：语义编译冻结，原生取货路线照常可用。',
                      '系统',
                    )
                  }}
                  className="px-2 py-1 rounded-[3px] border border-[#A4661F]/65 bg-[#3D3121] hover:bg-[#4E3E29] cursor-pointer"
                >
                  {isOfflineDegraded ? '恢复联网' : '断网降级'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCompletedPathsCount((c) => c + 1)
                    pushToast(
                      'SUCCESS',
                      '水纹签 甲-04 茶包验讫收妥，委托完成！',
                      '船工',
                    )
                  }}
                  className="px-2 py-1 rounded-[3px] border border-[#2E6F5E]/70 bg-[#233E37] hover:bg-[#2C4F46] cursor-pointer"
                >
                  委托达成
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFeedbackToast(null)
                    setIsOfflineDegraded(false)
                  }}
                  className="px-2 py-1 rounded-[3px] border border-[#8C765A]/35 bg-[#283330] hover:bg-[#354440] cursor-pointer"
                >
                  清空
                </button>
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}
