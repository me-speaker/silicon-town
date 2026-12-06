import type {
  ActiveLawView,
  HudOverlayProps,
  InventoryItemView,
  WorldFeedbackToast,
} from './contracts'
import {
  CinnabarSealStamp,
  ClockGlyph,
  ItemKindGlyph,
  PatternEmblem,
  ToneGlyph,
  cleanPatternLabel,
  extractObjectiveHighlight,
} from './TeaDepotGlyphs'

function formatRoundClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec))
  const min = Math.floor(safe / 60)
  const sec = safe % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

const KIND_LABELS: Record<InventoryItemView['kind'], string> = {
  RECEIPT: '提货联',
  TEA_PACK: '茶包',
  BASKET: '茶篓',
  OTHER: '器物',
}

const TONE_META: Record<
  WorldFeedbackToast['tone'],
  { label: string; frameClass: string; badgeClass: string }
> = {
  INFO: {
    label: '栈报',
    frameClass: 'border-[#5D726A]/80 text-[#263832]',
    badgeClass: 'text-[#215357]',
  },
  SUCCESS: {
    label: '成事',
    frameClass: 'border-[#2E6F5E]/85 text-[#1F4A3F]',
    badgeClass: 'text-[#2E6F5E]',
  },
  REJECT: {
    label: '拒收',
    frameClass: 'border-[#B33A2B]/85 text-[#5D1E16]',
    badgeClass: 'text-[#B33A2B]',
  },
  WARNING: {
    label: '警示',
    frameClass: 'border-[#A4661F]/85 text-[#5A3912]',
    badgeClass: 'text-[#A4661F]',
  },
}

function ActiveLawRow({
  law,
  onDispel,
}: {
  law: ActiveLawView
  onDispel: (instanceId: string) => void
}) {
  const isTimed = law.remainingSec !== null
  const sec = law.remainingSec ?? 0
  const pct = isTimed ? Math.min(100, Math.max(4, (sec / 45) * 100)) : 100
  const urgent = isTimed && sec <= 10

  return (
    <div className="pt-2 first:pt-0 border-t first:border-t-0 border-[#8C765A]/22">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="font-serif-depot text-[13px] font-bold text-[#2C241E] leading-snug">
              {law.title}
            </span>
            <span className="text-[11px] text-[#5B6861] whitespace-nowrap">
              · {law.targetName}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[#46544D] line-clamp-2">
            {law.summary}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onDispel(law.instanceId)}
          className="shrink-0 whitespace-nowrap px-2 py-0.5 text-[11px] font-medium text-[#7D2B20] bg-[#FAF6EC]/90 border border-[#B33A2B]/45 rounded-[3px] hover:bg-[#B33A2B] hover:text-[#FAF5EB] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#B33A2B] transition-colors duration-150 cursor-pointer"
        >
          解除
        </button>
      </div>

      <div className="mt-1.5 flex items-center gap-2">
        <div className="flex-1 h-[3px] bg-[#8C765A]/20 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-150 ${
              !isTimed
                ? 'bg-[#3B5E55]/70'
                : urgent
                  ? 'bg-[#B33A2B]'
                  : 'bg-[#2E6F5E]'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span
          className={`font-mono-depot text-[11px] whitespace-nowrap ${
            urgent ? 'text-[#B33A2B] font-semibold' : 'text-[#4B5952]'
          }`}
        >
          {isTimed ? `${Math.max(0, Math.ceil(sec))}s` : '常驻'}
        </span>
      </div>
    </div>
  )
}

export function HudOverlay({
  groupMode,
  roundNumber,
  remainingRoundSec,
  objectiveText,
  completedPathsCount,
  sealsRemaining,
  sealsMax,
  isOfflineDegraded,
  inventory,
  activeLaws,
  feedbackToast,
  onDispelLaw,
  onSelectItem,
  onResetAttempt,
  onExportLogs,
}: HudOverlayProps) {
  const isExperimental = groupMode === 'EXPERIMENTAL'
  const isUrgentClock = remainingRoundSec <= 30
  const objectiveHint = extractObjectiveHighlight(objectiveText)
  const sealCount = Math.max(0, sealsMax)
  const clampedSeals = Math.max(0, Math.min(sealCount, sealsRemaining))

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-4 select-none">
      {/* Top Row: Commission (Left), Feedback Banner (Center), Seals/Laws/Utilities (Right) */}
      <div className="flex items-start justify-between gap-3 sm:gap-4">
        {/* Top-Left: Round, Timer, Objective & Paths */}
        <section
          aria-label="委托"
          className="pointer-events-auto shrink-0 depot-card rounded-[4px] px-3.5 py-2.5 w-[min(324px,34vw)] min-w-[236px]"
        >
          {/* Quiet Unboxed Metadata Header */}
          <div className="flex items-center justify-between gap-3 text-[12px] text-[#4C5A54]">
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-serif-depot font-bold text-[#2C241E]">
                第 {roundNumber} 轮
              </span>
              <span aria-hidden="true" className="text-[#8C765A]/70">
                ·
              </span>
              <span>{isExperimental ? '实验组' : '对照组'}</span>
            </div>

            <div
              className={`flex items-center gap-1 font-mono-depot text-[12px] whitespace-nowrap ${
                isUrgentClock
                  ? 'text-[#B33A2B] font-semibold'
                  : 'text-[#3B4A44]'
              }`}
              title="本轮剩余时间"
            >
              <ClockGlyph className="w-3.5 h-3.5" />
              <span>{formatRoundClock(remainingRoundSec)}</span>
              {isUrgentClock && (
                <span className="text-[11px] ml-0.5">余时紧</span>
              )}
            </div>
          </div>

          {/* Prominent Commission Objective with Target Pattern Emblem */}
          <div className="mt-2 pt-2 border-t border-[#8C765A]/22 flex items-start gap-2.5">
            {objectiveHint.patternLabel && (
              <div className="shrink-0 flex flex-col items-center gap-0.5">
                <PatternEmblem
                  patternMark={objectiveHint.patternLabel}
                  size={34}
                />
                <span className="text-[10px] font-medium text-[#3B4A44] whitespace-nowrap">
                  {objectiveHint.patternLabel}
                </span>
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] tracking-wider text-[#6A5A46]">
                  当前船工委托
                </span>
                {objectiveHint.serialCode && (
                  <span className="font-mono-depot text-[12px] font-bold text-[#B33A2B] whitespace-nowrap">
                    {objectiveHint.serialCode}
                  </span>
                )}
              </div>
              <p className="mt-0.5 font-serif-depot text-[14px] font-bold leading-snug text-[#2C241E]">
                {objectiveText}
              </p>
            </div>
          </div>

          {/* Paths Completed Metric */}
          <div className="mt-2 pt-1.5 border-t border-[#8C765A]/18 flex items-center justify-between text-[12px] text-[#4C5A54]">
            <span>本轮已达成取货方式</span>
            <span className="font-mono-depot font-semibold text-[#2E6F5E] whitespace-nowrap">
              {completedPathsCount} 种
            </span>
          </div>
        </section>

        {/* Top-Center: Non-Overlapping Feedback Toast & Offline Degraded Notice */}
        <div className="pointer-events-none flex-1 min-w-0 flex flex-col items-center gap-1.5 px-1 max-w-[460px] mx-auto">
          {isOfflineDegraded && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto depot-card animate-depot-enter rounded-[4px] px-3 py-1.5 border-[#A4661F]/85 text-[#5A3912] flex items-center gap-2 text-[12px] max-w-full justify-center"
            >
              <ToneGlyph
                tone="WARNING"
                className="w-4 h-4 text-[#A4661F] shrink-0"
              />
              <span className="font-semibold whitespace-nowrap">离线降级</span>
              <span aria-hidden="true" className="text-[#A4661F]/60">
                ·
              </span>
              <span className="truncate">编译已冻结，原生与缓存照常可用</span>
            </div>
          )}

          {feedbackToast && feedbackToast.message && (
            <output
              key={feedbackToast.id}
              aria-live="polite"
              className={`pointer-events-auto depot-card animate-depot-enter rounded-[4px] px-3.5 py-2 flex items-start gap-2 max-w-full ${
                TONE_META[feedbackToast.tone].frameClass
              }`}
            >
              <ToneGlyph
                tone={feedbackToast.tone}
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  TONE_META[feedbackToast.tone].badgeClass
                }`}
              />
              <div className="min-w-0 text-[12.5px] leading-snug break-words">
                <span
                  className={`font-serif-depot font-bold mr-1.5 whitespace-nowrap ${
                    TONE_META[feedbackToast.tone].badgeClass
                  }`}
                >
                  {feedbackToast.speaker
                    ? `${feedbackToast.speaker} · ${TONE_META[feedbackToast.tone].label}`
                    : TONE_META[feedbackToast.tone].label}
                </span>
                <span className="text-[#2C241E]">{feedbackToast.message}</span>
              </div>
            </output>
          )}
        </div>

        {/* Top-Right: Experimental Seals & Active Laws + Discreet Utility Controls */}
        <div className="pointer-events-auto shrink-0 flex flex-col items-end gap-2 w-[min(284px,32vw)] min-w-[196px]">
          {isExperimental && (
            <section
              aria-label="印记与生效栈规"
              className="depot-card rounded-[4px] px-3.5 py-2.5 w-full"
            >
              {/* Cinnabar Seals Array */}
              <div className="flex items-center justify-between gap-2">
                <span className="font-serif-depot text-[13px] font-bold text-[#2C241E] whitespace-nowrap">
                  剩余印记
                </span>
                <span className="font-mono-depot text-[12px] font-semibold text-[#B33A2B] whitespace-nowrap">
                  {clampedSeals} / {sealCount}
                </span>
              </div>
              <div
                className="mt-1.5 flex items-center gap-1.5 flex-wrap"
                aria-label={`剩余 ${clampedSeals} 枚印记，共 ${sealCount} 枚`}
              >
                {Array.from({ length: sealCount }, (_, idx) => (
                  <CinnabarSealStamp
                    key={idx}
                    active={idx < clampedSeals}
                    size={24}
                  />
                ))}
              </div>

              {/* Active Laws Section */}
              <div className="mt-2.5 pt-2 border-t border-[#8C765A]/25">
                <div className="flex items-center justify-between text-[12px] text-[#4C5A54] mb-1.5">
                  <span className="font-serif-depot font-bold text-[#2C241E]">
                    生效栈规
                  </span>
                  <span className="font-mono-depot text-[11px] text-[#5B6861]">
                    {activeLaws.length} 条
                  </span>
                </div>

                {activeLaws.length === 0 ? (
                  <p className="text-[12px] text-[#6E655A]">当前无生效条款</p>
                ) : (
                  <div className="flex flex-col gap-2 max-h-[196px] overflow-y-auto pr-0.5">
                    {activeLaws.map((law) => (
                      <ActiveLawRow
                        key={law.instanceId}
                        law={law}
                        onDispel={onDispelLaw}
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Discreet Utility Actions (Always Visible in Top-Right Corner) */}
          <div className="depot-card rounded-[4px] px-2 py-1.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onResetAttempt}
              className="whitespace-nowrap shrink-0 px-2.5 py-1 text-[12px] font-medium text-[#3B4A44] hover:text-[#2C241E] hover:bg-[#EAE2CE]/80 rounded-[3px] border border-transparent hover:border-[#8C765A]/40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
            >
              重试本轮
            </button>
            <span
              aria-hidden="true"
              className="w-px h-3.5 bg-[#8C765A]/30"
            />
            <button
              type="button"
              aria-label="导出事件 JSON"
              onClick={onExportLogs}
              className="whitespace-nowrap shrink-0 px-2.5 py-1 text-[12px] font-medium text-[#3B4A44] hover:text-[#2C241E] hover:bg-[#EAE2CE]/80 rounded-[3px] border border-transparent hover:border-[#8C765A]/40 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
            >
              导出日志
            </button>
          </div>
        </div>
      </div>

      {/* Bottom-Center Compact Inventory Tray */}
      <div className="flex justify-center pb-0.5">
        <section
          aria-label="茶篓行囊"
          className="pointer-events-auto depot-card rounded-[4px] px-3 py-2 flex items-center gap-3 max-w-[min(680px,92vw)]"
        >
          <div className="shrink-0 pr-2.5 border-r border-[#8C765A]/28 flex flex-col items-center justify-center">
            <span className="font-serif-depot text-[13px] font-bold tracking-widest text-[#2C241E] whitespace-nowrap">
              茶篓
            </span>
            <span className="font-mono-depot text-[10px] text-[#6A5A46] whitespace-nowrap">
              {inventory.length} 件
            </span>
          </div>

          {inventory.length === 0 ? (
            <p className="text-[12px] text-[#6B6257] px-1 whitespace-nowrap">
              行囊暂空 · 靠近单据台或茶包按 E 取物
            </p>
          ) : (
            <div className="flex items-center gap-2 overflow-x-auto py-0.5">
              {inventory.map((item) => {
                const patternLabel = cleanPatternLabel(item.patternMark)
                const equipped = Boolean(item.isEquipped)
                return (
                  <button
                    key={item.itemId}
                    type="button"
                    onClick={() => onSelectItem(item.itemId)}
                    className={`relative group flex items-center gap-2.5 px-2.5 py-1.5 rounded-[3px] border text-left transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#B33A2B] ${
                      equipped
                        ? 'bg-[#FDFBF4] border-[#B33A2B] shadow-[inset_0_0_0_1px_rgba(179,58,43,0.18)]'
                        : 'bg-[#FAF7EE]/85 border-[#8C765A]/45 hover:border-[#6D5840] hover:bg-[#FDFBF4]'
                    }`}
                  >
                    <PatternEmblem
                      patternMark={item.patternMark}
                      size={32}
                      className="shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                        <span className="font-serif-depot text-[13px] font-bold text-[#2C241E]">
                          {patternLabel}
                        </span>
                        <span className="font-mono-depot text-[13px] font-bold text-[#B33A2B]">
                          {item.serialCode}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#526059] whitespace-nowrap">
                        <ItemKindGlyph kind={item.kind} className="w-3 h-3" />
                        <span>{KIND_LABELS[item.kind]}</span>
                        {equipped && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#B33A2B] font-medium">
                              手持
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
