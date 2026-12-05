import type {
  HudOverlayProps,
  ContextActionBarProps,
  LawPlaqueModalProps,
} from './contracts'

export function HudOverlay(p: HudOverlayProps) {
  return (
    <section aria-label="委托">
      <div className="order">
        <strong>{p.objectiveText}</strong>
        <span>
          第 {p.roundNumber} 轮 ·{' '}
          {p.groupMode === 'CONTROL' ? '对照组' : '实验组'}
        </span>
      </div>
      <div className="wire">
        <span>
          茶篓 ·{' '}
          {p.inventory.map((i) => i.name + ' ' + i.serialCode).join(' ／ ') ||
            '空'}
        </span>
        <output aria-live="polite">{p.feedbackToast?.message}</output>
      </div>
      <div className="actions">
        <button onClick={p.onResetAttempt}>重试本轮</button>
        <button onClick={p.onExportLogs}>导出事件 JSON</button>
      </div>
    </section>
  )
}
export function ContextActionBar(p: ContextActionBarProps) {
  if (!p.visible) return null
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        p.onSubmitFreeInput(String(new FormData(e.currentTarget).get('action')))
      }}
    >
      <label>
        {p.targetName}
        <input autoFocus name="action" required />
      </label>
      <button disabled={p.isCompiling}>提交</button>
      <button type="button" onClick={p.onClose}>
        关闭
      </button>
      <output>{p.errorMessage}</output>
    </form>
  )
}
export function LawPlaqueModal(p: LawPlaqueModalProps) {
  if (!p.visible) return null
  const q = p.quoteEcho
  return (
    <section role="dialog" aria-label="栈规牌">
      {q ? (
        <>
          <p>
            {[
              q.templateTitle,
              q.targetName,
              q.triggerDesc,
              q.effectDesc,
              q.durationDesc,
              q.dispelDesc,
              q.priorityNote,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <button
            disabled={p.isCommitting || !q.canAfford}
            onClick={() => p.onConfirmCast(q.castRequestId)}
          >
            确认 · {q.costSeals} 印记
          </button>
          <button onClick={p.onCancelQuote}>取消</button>
        </>
      ) : (
        <p>栈规牌 · 剩余 {p.sealsRemaining} 印记</p>
      )}
      <button onClick={p.onClose}>关闭</button>
    </section>
  )
}
