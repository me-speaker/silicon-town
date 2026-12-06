import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { ContextActionBarProps } from './contracts'
import { CloseGlyph, ToneGlyph } from './TeaDepotGlyphs'

const BAR_WIDTH = 316
const BAR_EST_HEIGHT = 216
const VIEWPORT_MARGIN = 16

function computeClampedPosition(anchor?: { x: number; y: number }): {
  left: number
  top: number
} {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720
  const rawX = anchor?.x ?? Math.round(vw / 2)
  const rawY = anchor?.y ?? Math.round(vh / 2)

  // Prefer placing slightly below-right of pointer; flip cleanly if near edges
  let left = rawX + 12
  if (left + BAR_WIDTH > vw - VIEWPORT_MARGIN) {
    left = rawX - BAR_WIDTH - 12
  }
  left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(left, vw - BAR_WIDTH - VIEWPORT_MARGIN),
  )

  let top = rawY + 12
  if (top + BAR_EST_HEIGHT > vh - VIEWPORT_MARGIN) {
    top = rawY - BAR_EST_HEIGHT - 12
  }
  top = Math.max(
    VIEWPORT_MARGIN,
    Math.min(top, vh - BAR_EST_HEIGHT - VIEWPORT_MARGIN),
  )

  return { left, top }
}

function isEditableFocused(): boolean {
  if (typeof document === 'undefined') return false
  const active = document.activeElement
  if (!active) return false
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  )
}

export function ContextActionBar({
  visible,
  anchorScreenPos,
  targetName,
  targetTags = [],
  cachedSkillsForTarget = [],
  isCompiling = false,
  pendingClarification = null,
  errorMessage = null,
  onSubmitFreeInput,
  onConfirmClarification,
  onTriggerCachedSkill,
  onClose,
}: ContextActionBarProps) {
  const [draft, setDraft] = useState('')
  const composingRef = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  // Clear local draft when closing or switching target
  useEffect(() => {
    if (!visible) {
      setDraft('')
      composingRef.current = false
    }
  }, [visible, targetName])

  // Focus input when entering standard input mode
  useEffect(() => {
    if (visible && !pendingClarification && !isCompiling) {
      inputRef.current?.focus()
    }
  }, [visible, pendingClarification, isCompiling, targetName])

  // Esc to close & learned skill single-key hotkeys (strictly paused while typing in input)
  useEffect(() => {
    if (!visible) return

    const handleWindowKeyDown = (ev: KeyboardEvent) => {
      if (ev.isComposing || composingRef.current || ev.keyCode === 229) return

      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        onClose()
        return
      }

      // Guard: when input/textarea is focused, never trigger single-key cached skill hotkeys
      if (isEditableFocused()) return
      if (isCompiling || pendingClarification) return
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return

      const pressed = ev.key.toLowerCase()
      const matched = cachedSkillsForTarget.find(
        (s) => s.hotkey && s.hotkey.toLowerCase() === pressed,
      )
      if (matched) {
        ev.preventDefault()
        ev.stopPropagation()
        onTriggerCachedSkill(matched.skillId)
      }
    }

    window.addEventListener('keydown', handleWindowKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown, true)
    }
  }, [
    visible,
    isCompiling,
    pendingClarification,
    cachedSkillsForTarget,
    onTriggerCachedSkill,
    onClose,
  ])

  if (!visible) return null

  const { left, top } = computeClampedPosition(anchorScreenPos)

  const blockKeyPropagation = (e: ReactKeyboardEvent) => {
    e.stopPropagation()
    e.nativeEvent.stopPropagation()
  }

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    blockKeyPropagation(e)

    if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      const cleaned = draft.trim()
      if (!cleaned || isCompiling) return
      onSubmitFreeInput(cleaned)
    }
  }

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (composingRef.current || isCompiling) return
    const cleaned = draft.trim()
    if (!cleaned) return
    onSubmitFreeInput(cleaned)
  }

  return (
    <div
      role="dialog"
      aria-label={`对 ${targetName} 采取行动`}
      style={{ left: `${left}px`, top: `${top}px`, width: `${BAR_WIDTH}px` }}
      onKeyDown={blockKeyPropagation}
      onKeyUp={blockKeyPropagation}
      onKeyPress={blockKeyPropagation}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="pointer-events-auto fixed z-40 depot-card animate-depot-enter rounded-[4px] px-3.5 py-3 text-[#2C241E]"
    >
      {/* Target Header: Name + Quiet Unboxed Tags + Close */}
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#8C765A]/22">
        <div className="min-w-0">
          <h2 className="font-serif-depot text-[14px] font-bold text-[#2C241E] leading-tight truncate">
            {targetName}
          </h2>
          {targetTags.length > 0 && (
            <p className="mt-0.5 text-[11px] text-[#5C6962] truncate">
              {targetTags.join(' · ')}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="关闭行动条"
          onClick={onClose}
          className="shrink-0 p-1 -mr-1 -mt-0.5 text-[#5C6962] hover:text-[#2C241E] hover:bg-[#E8E0CC]/80 rounded-[3px] focus-visible:outline-2 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
        >
          <CloseGlyph />
        </button>
      </div>

      {/* Main Interaction Area: Two-Step Clarification vs Free Input */}
      {pendingClarification ? (
        <div className="mt-2.5">
          <div className="rounded-[3px] bg-[#F5ECDB]/95 border border-[#A4661F]/45 px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#8A5416]">
              <ToneGlyph tone="WARNING" className="w-3.5 h-3.5" />
              <span>二步澄清 · 确认先行动作</span>
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-[#2C241E]">
              {pendingClarification.suggestedStepText}
            </p>
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="whitespace-nowrap px-3 py-1 text-[12px] text-[#4C5A54] bg-[#FAF7EE] border border-[#8C765A]/50 rounded-[3px] hover:bg-[#EFE8D6] focus-visible:outline-2 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={onConfirmClarification}
              className="whitespace-nowrap px-3.5 py-1 text-[12px] font-medium text-[#FAF5EB] bg-[#2E6F5E] border border-[#245A4C] rounded-[3px] hover:bg-[#255C4D] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2E6F5E] transition-colors duration-150 cursor-pointer"
            >
              确认执行
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleFormSubmit} className="mt-2.5">
          <div className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              name="action"
              type="text"
              value={draft}
              disabled={isCompiling}
              autoComplete="off"
              placeholder="输入行动意图，回车提交…"
              onChange={(e) => setDraft(e.target.value)}
              onCompositionStart={() => {
                composingRef.current = true
              }}
              onCompositionEnd={() => {
                composingRef.current = false
              }}
              onKeyDown={handleInputKeyDown}
              onKeyUp={blockKeyPropagation}
              onKeyPress={blockKeyPropagation}
              className="flex-1 min-w-0 px-2.5 py-1.5 text-[13px] text-[#2C241E] placeholder:text-[#867C6E] bg-[#FDFBF4] border border-[#8C765A]/65 rounded-[3px] focus:outline-none focus:border-[#2C241E] focus:ring-1 focus:ring-[#8C765A]/45 disabled:opacity-60 transition-colors duration-150"
            />
            <button
              type="submit"
              disabled={isCompiling || !draft.trim()}
              className="shrink-0 whitespace-nowrap px-3 py-1.5 text-[12px] font-medium text-[#FAF5EB] bg-[#364943] border border-[#2A3A35] rounded-[3px] hover:bg-[#283833] disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#364943] transition-colors duration-150 cursor-pointer"
            >
              {isCompiling ? '推演' : '执行'}
            </button>
          </div>

          {/* Ink-Wash Breathing Indicator While Compiling */}
          {isCompiling && (
            <div
              role="status"
              aria-live="polite"
              className="mt-2.5 flex flex-col gap-1.5"
            >
              <div className="flex items-center gap-2 text-[12px] text-[#3B4A44]">
                <span className="inline-block w-2 h-2 rounded-full bg-[#2C241E] animate-ink-breath" />
                <span>墨迹未干 · 正在辨析动作意图…</span>
              </div>
              <div className="relative h-[3px] w-full bg-[#8C765A]/20 rounded-full overflow-hidden">
                <div className="absolute inset-y-0 left-0 w-2/5 bg-gradient-to-r from-transparent via-[#364943] to-transparent animate-ink-sweep" />
              </div>
            </div>
          )}

          {/* Learned Cached Skills ONLY (Strictly NO AI Recommended Actions) */}
          {cachedSkillsForTarget.length > 0 && !isCompiling && (
            <div className="mt-2.5 pt-2 border-t border-[#8C765A]/20">
              <div className="flex items-center justify-between text-[11px] text-[#665C50] mb-1.5">
                <span>已习得动作</span>
                <span>失焦按快捷键可直触</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {cachedSkillsForTarget.map((skill) => (
                  <button
                    key={skill.skillId}
                    type="button"
                    onClick={() => onTriggerCachedSkill(skill.skillId)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 text-[12px] font-medium text-[#2C241E] bg-[#FAF6EC] border border-[#8C765A]/55 rounded-[3px] hover:border-[#2C241E] hover:bg-[#F1EAD8] focus-visible:outline-2 focus-visible:outline-[#725D44] transition-colors duration-150 cursor-pointer"
                  >
                    <span>{skill.displayName}</span>
                    {skill.hotkey && (
                      <kbd className="font-mono-depot text-[10px] leading-none px-1 py-0.5 text-[#5D4C3A] bg-[#EAE1CD] border border-[#8C765A]/40 rounded-[2px]">
                        {skill.hotkey}
                      </kbd>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>
      )}

      {/* Error Message */}
      {errorMessage && (
        <div
          role="alert"
          className="mt-2.5 pt-2 border-t border-[#B33A2B]/25 flex items-start gap-1.5 text-[12px] leading-snug text-[#8F2A1E]"
        >
          <ToneGlyph tone="REJECT" className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#B33A2B]" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  )
}
