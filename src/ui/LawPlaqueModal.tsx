import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { LawPlaqueModalProps } from './contracts'
import { CinnabarSealStamp, CloseGlyph, ToneGlyph } from './TeaDepotGlyphs'

export function LawPlaqueModal({
  visible,
  sealsRemaining = 0,
  availableTargets = [],
  selectedTargetId = '',
  savedTemplates = [],
  isCompiling = false,
  quoteEcho = null,
  isCommitting = false,
  errorMessage = null,
  onSelectTarget,
  onDraftNewLaw,
  onSelectTemplate,
  onConfirmCast,
  onCancelQuote,
  onClose,
}: LawPlaqueModalProps) {
  const [rawClause, setRawClause] = useState('')
  const composingRef = useRef(false)

  useEffect(() => {
    if (!visible) {
      setRawClause('')
      composingRef.current = false
    }
  }, [visible])

  // Global Esc shortcut while modal is open (respects IME & commit lock)
  useEffect(() => {
    if (!visible) return
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.isComposing || composingRef.current || ev.keyCode === 229) return
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        if (isCommitting) return
        if (quoteEcho) {
          onCancelQuote()
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [visible, isCommitting, quoteEcho, onCancelQuote, onClose])

  if (!visible) return null

  const activeTargetId = selectedTargetId || availableTargets[0]?.id || ''
  const activeTarget = availableTargets.find((t) => t.id === activeTargetId)

  const blockKeyPropagation = (e: ReactKeyboardEvent) => {
    e.stopPropagation()
    e.nativeEvent.stopPropagation()
  }

  const submitClause = () => {
    const cleaned = rawClause.trim()
    if (!cleaned || isCompiling || !activeTargetId) return
    onDraftNewLaw(cleaned, activeTargetId)
  }

  const handleTextareaKeyDown = (
    e: ReactKeyboardEvent<HTMLTextAreaElement>,
  ) => {
    blockKeyPropagation(e)

    if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
      return
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitClause()
    }
  }

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (composingRef.current) return
    submitClause()
  }

  return (
    <div
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isCommitting) {
          onClose()
        }
      }}
      onKeyDown={blockKeyPropagation}
      onKeyUp={blockKeyPropagation}
      onKeyPress={blockKeyPropagation}
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1C2622]/42 backdrop-blur-[2px]"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="栈规牌"
        className="depot-plaque animate-depot-enter rounded-[5px] w-full max-w-[700px] max-h-[88vh] flex flex-col overflow-hidden text-[#2C241E]"
      >
        {/* Wooden Plaque Header */}
        <header className="px-5 py-3.5 bg-[#EFE8D6]/90 border-b border-[#8C765A]/45 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="font-serif-depot text-[18px] font-bold tracking-wider text-[#2C241E] whitespace-nowrap">
                {quoteEcho ? '栈规回显确认' : '桥埠栈规牌'}
              </h2>
              <span aria-hidden="true" className="text-[#8C765A]/60">
                ·
              </span>
              <span className="text-[12px] text-[#4C5A54] truncate">
                {quoteEcho
                  ? `${quoteEcho.templateTitle} · ${quoteEcho.targetName}`
                  : '拟定或复用栈规条款'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1.5 text-[12px] text-[#4C5A54] whitespace-nowrap">
              <CinnabarSealStamp active={sealsRemaining > 0} size={20} />
              <span>余</span>
              <span className="font-mono-depot font-bold text-[#B33A2B]">
                {sealsRemaining}
              </span>
              <span>枚印记</span>
            </div>
            <button
              type="button"
              aria-label="关闭栈规牌"
              disabled={isCommitting}
              onClick={onClose}
              className="p-1.5 text-[#526059] hover:text-[#2C241E] hover:bg-[#E2D8C2] rounded-[3px] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
            >
              <CloseGlyph className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body: Quote Echo Confirmation State vs Drafting State */}
        {quoteEcho ? (
          <div className="p-5 overflow-y-auto flex-1 flex flex-col gap-4">
            {/* Plain-Language Echo Ledger Table */}
            <div className="rounded-[3px] bg-[#FDFBF5] border border-[#8C765A]/45 px-4 py-3">
              <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[#8C765A]/25">
                <div>
                  <span className="text-[11px] text-[#6B5D4A]">
                    系统白话理解（生效前核对）
                  </span>
                  <h3 className="font-serif-depot text-[16px] font-bold text-[#2C241E] mt-0.5">
                    {quoteEcho.templateTitle}
                  </h3>
                </div>
                <span className="font-serif-depot text-[13px] font-bold text-[#215357] whitespace-nowrap">
                  作用对象：{quoteEcho.targetName}
                </span>
              </div>

              <dl className="divide-y divide-[#8C765A]/18 text-[13px]">
                <div className="py-2.5 grid grid-cols-[84px_1fr] gap-3">
                  <dt className="text-[#6A5A46] font-medium">触发条件</dt>
                  <dd className="text-[#2C241E] leading-relaxed">
                    {quoteEcho.triggerDesc || '—'}
                  </dd>
                </div>
                <div className="py-2.5 grid grid-cols-[84px_1fr] gap-3">
                  <dt className="text-[#6A5A46] font-medium">生效效果</dt>
                  <dd className="text-[#2C241E] font-medium leading-relaxed">
                    {quoteEcho.effectDesc || '—'}
                  </dd>
                </div>
                <div className="py-2.5 grid grid-cols-[84px_1fr] gap-3">
                  <dt className="text-[#6A5A46] font-medium">持续时长</dt>
                  <dd className="text-[#2C241E] leading-relaxed">
                    {quoteEcho.durationDesc || '—'}
                  </dd>
                </div>
                <div className="py-2.5 grid grid-cols-[84px_1fr] gap-3">
                  <dt className="text-[#6A5A46] font-medium">解除方式</dt>
                  <dd className="text-[#2C241E] leading-relaxed">
                    {quoteEcho.dispelDesc || '—'}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Priority Conflict Note */}
            {quoteEcho.priorityNote && (
              <div className="rounded-[3px] bg-[#F7ECDA] border border-[#A4661F]/55 px-3.5 py-2.5 flex items-start gap-2 text-[13px] text-[#5C3A12]">
                <ToneGlyph
                  tone="WARNING"
                  className="w-4 h-4 mt-0.5 shrink-0 text-[#A4661F]"
                />
                <div>
                  <span className="font-semibold mr-1.5">优先级提示</span>
                  <span>{quoteEcho.priorityNote}</span>
                </div>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="rounded-[3px] bg-[#FBECE9] border border-[#B33A2B]/45 px-3.5 py-2 flex items-start gap-2 text-[12px] text-[#7D2318]"
              >
                <ToneGlyph
                  tone="REJECT"
                  className="w-4 h-4 mt-0.5 shrink-0 text-[#B33A2B]"
                />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Footer: Cost Seals, Insufficient Balance Warning & Anti-Double-Click Confirm */}
            <footer className="pt-3 border-t border-[#8C765A]/30 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] text-[#4C5A54]">本次消耗</span>
                  <div className="flex items-center gap-1">
                    {Array.from(
                      { length: Math.max(1, quoteEcho.costSeals) },
                      (_, i) => (
                        <CinnabarSealStamp
                          key={i}
                          active={quoteEcho.canAfford}
                          size={20}
                        />
                      ),
                    )}
                  </div>
                  <span className="font-mono-depot text-[14px] font-bold text-[#B33A2B] whitespace-nowrap">
                    {quoteEcho.costSeals} 枚印记
                  </span>
                </div>
                {!quoteEcho.canAfford && (
                  <p className="text-[12px] font-medium text-[#B33A2B]">
                    印记不足，仍可走原生路线
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={isCommitting}
                  onClick={onCancelQuote}
                  className="whitespace-nowrap px-4 py-2 text-[13px] font-medium text-[#3B4A44] bg-[#FAF7EE] border border-[#8C765A]/60 rounded-[3px] hover:bg-[#EFE8D6] disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
                >
                  返回修改
                </button>
                <button
                  type="button"
                  disabled={!quoteEcho.canAfford || isCommitting}
                  onClick={() => onConfirmCast(quoteEcho.castRequestId)}
                  className="whitespace-nowrap px-5 py-2 text-[13px] font-semibold text-[#FAF5EB] bg-[#B33A2B] border border-[#8F2B1E] rounded-[3px] hover:bg-[#992F22] disabled:bg-[#A69A8A] disabled:border-[#8C7F6E] disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B33A2B] transition-colors duration-150 cursor-pointer flex items-center gap-2"
                >
                  {isCommitting && (
                    <span className="inline-block w-2 h-2 rounded-full bg-[#FAF5EB] animate-ink-breath" />
                  )}
                  <span>
                    {isCommitting
                      ? '刻录生效中…'
                      : `确认生效 · ${quoteEcho.costSeals} 印记`}
                  </span>
                </button>
              </div>
            </footer>
          </div>
        ) : (
          <div className="p-5 overflow-y-auto flex-1 flex flex-col gap-4">
            {/* Top Target Selector */}
            <div>
              <div className="flex items-center justify-between text-[12px] text-[#5B6861] mb-2">
                <span className="font-serif-depot font-bold text-[#2C241E]">
                  第一步 · 选定作用目标
                </span>
                {activeTarget && (
                  <span>当前域：{activeTarget.domainLabel}</span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {availableTargets.map((target) => {
                  const selected = target.id === activeTargetId
                  return (
                    <button
                      key={target.id}
                      type="button"
                      disabled={isCompiling}
                      onClick={() => onSelectTarget(target.id)}
                      className={`whitespace-nowrap px-3.5 py-1.5 rounded-[3px] border text-left transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#725D44] ${
                        selected
                          ? 'bg-[#2E3F39] text-[#FAF5EB] border-[#24322D]'
                          : 'bg-[#FAF7EE] text-[#2C241E] border-[#8C765A]/55 hover:border-[#5D4C3A] hover:bg-[#F2ECDC]'
                      }`}
                    >
                      <span className="font-serif-depot text-[13px] font-bold">
                        {target.name}
                      </span>
                      <span
                        className={`ml-1.5 text-[11px] ${
                          selected ? 'text-[#CFE0D9]' : 'text-[#6A5A46]'
                        }`}
                      >
                        {target.domainLabel}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Two-Column Split: Free Clause Drafting (Left) & Saved Templates (Right) */}
            <div className="grid grid-cols-1 md:grid-cols-[1.25fr_0.95fr] gap-5 pt-3 border-t border-[#8C765A]/22">
              {/* Left: Free Drafting Ledger */}
              <form
                onSubmit={handleFormSubmit}
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="law-clause-input"
                    className="font-serif-depot font-bold text-[#2C241E]"
                  >
                    第二步 · 自由起草条款
                  </label>
                  <span className="text-[11px] text-[#6B6052]">
                    回车推演 · Shift+回车换行
                  </span>
                </div>

                <textarea
                  id="law-clause-input"
                  rows={5}
                  value={rawClause}
                  disabled={isCompiling}
                  placeholder={
                    activeTarget
                      ? `针对「${activeTarget.name}」拟定白话条款，例如：持水纹真联者可放行入库，持续 30 秒…`
                      : '以白话拟定栈规条款…'
                  }
                  onChange={(e) => setRawClause(e.target.value)}
                  onCompositionStart={() => {
                    composingRef.current = true
                  }}
                  onCompositionEnd={() => {
                    composingRef.current = false
                  }}
                  onKeyDown={handleTextareaKeyDown}
                  onKeyUp={blockKeyPropagation}
                  onKeyPress={blockKeyPropagation}
                  className="w-full px-3 py-2.5 text-[13px] leading-relaxed text-[#2C241E] placeholder:text-[#8A8072] bg-[#FDFBF5] border border-[#8C765A]/65 rounded-[3px] resize-none focus:outline-none focus:border-[#2C241E] focus:ring-1 focus:ring-[#8C765A]/45 disabled:opacity-60"
                />

                {isCompiling && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex flex-col gap-1.5"
                  >
                    <div className="flex items-center gap-2 text-[12px] text-[#3B4A44]">
                      <span className="inline-block w-2 h-2 rounded-full bg-[#2C241E] animate-ink-breath" />
                      <span>正在核定条款语义与印记消耗…</span>
                    </div>
                    <div className="relative h-[3px] w-full bg-[#8C765A]/20 rounded-full overflow-hidden">
                      <div className="absolute inset-y-0 left-0 w-2/5 bg-gradient-to-r from-transparent via-[#364943] to-transparent animate-ink-sweep" />
                    </div>
                  </div>
                )}

                {errorMessage && (
                  <div
                    role="alert"
                    className="flex items-start gap-1.5 text-[12px] text-[#8F2A1E]"
                  >
                    <ToneGlyph
                      tone="REJECT"
                      className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#B33A2B]"
                    />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 mt-auto pt-1">
                  <button
                    type="submit"
                    disabled={
                      isCompiling || !rawClause.trim() || !activeTargetId
                    }
                    className="whitespace-nowrap px-4 py-2 text-[13px] font-medium text-[#FAF5EB] bg-[#364943] border border-[#283833] rounded-[3px] hover:bg-[#283833] disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#364943] transition-colors duration-150 cursor-pointer"
                  >
                    {isCompiling ? '推演条款中…' : '推演条款并预览回显'}
                  </button>
                </div>
              </form>

              {/* Right: Saved Templates Ledger */}
              <div className="flex flex-col md:border-l md:border-[#8C765A]/22 md:pl-5">
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <h3 className="font-serif-depot text-[13px] font-bold text-[#2C241E]">
                    已存栈规模板
                  </h3>
                  <span className="text-[11px] font-medium text-[#2E6F5E] whitespace-nowrap">
                    复用模板 · 免编译
                  </span>
                </div>

                {savedTemplates.length === 0 ? (
                  <p className="text-[12px] text-[#7A7062] py-4">
                    暂无可复用模板，可在左侧拟定首条栈规。
                  </p>
                ) : (
                  <div className="divide-y divide-[#8C765A]/20 border-t border-b border-[#8C765A]/20">
                    {savedTemplates.map((tpl) => (
                      <button
                        key={tpl.templateId}
                        type="button"
                        disabled={isCompiling || !activeTargetId}
                        onClick={() =>
                          onSelectTemplate(tpl.templateId, activeTargetId)
                        }
                        className="w-full py-2.5 px-2 -mx-2 text-left hover:bg-[#EFE8D6]/80 rounded-[3px] disabled:opacity-45 transition-colors duration-150 cursor-pointer group flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-[#725D44]"
                      >
                        <div className="min-w-0">
                          <div className="font-serif-depot text-[13px] font-bold text-[#2C241E] group-hover:text-[#B33A2B] transition-colors duration-150 truncate">
                            {tpl.title}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#5E6963] flex items-center gap-1.5">
                            <span>{tpl.domainLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-depot">
                              v{tpl.revision}
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-[#2E6F5E] group-hover:underline">
                          复用 · 免编译
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
