import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { ContextActionBar, LawPlaqueModal } from '../ui/Panels'
import type {
  ContextActionBarProps,
  LawPlaqueModalProps,
} from '../ui/contracts'
import type { GameClock } from '../semantic/state'

// Both tracks and native confirmations enter the same clock/input boundary.
// A host owns one dialog and replaces its content without advancing the clock.
export class PanelHost {
  private readonly dialog = document.createElement('dialog')
  private readonly root = createRoot(this.dialog)
  private activeClock?: GameClock

  constructor(private clock: () => GameClock) {
    document.body.append(this.dialog)
    this.dialog.addEventListener('close', this.release)
  }
  private release = () => {
    if (this.dialog.open) return
    this.activeClock?.setPanel('modal', false)
    this.activeClock = undefined
    this.root.render(null)
  }
  open(label: string, content: ReactNode) {
    if (!this.dialog.open) {
      this.dialog.showModal()
      this.activeClock = this.clock()
      this.activeClock.setPanel('modal', true)
    }
    this.dialog.setAttribute('aria-label', label)
    this.root.render(content)
  }
  action(props: ContextActionBarProps) {
    if (!props.visible) {
      this.close()
      return
    }
    this.open(
      props.targetName,
      <ContextActionBar
        {...props}
        onClose={() => {
          this.close()
          props.onClose()
        }}
      />,
    )
  }
  law(props: LawPlaqueModalProps) {
    if (!props.visible) {
      this.close()
      return
    }
    this.open(
      '栈规牌',
      <LawPlaqueModal
        {...props}
        onClose={() => {
          this.close()
          props.onClose()
        }}
      />,
    )
  }
  close() {
    this.dialog.close()
    this.release()
  }
  dispose() {
    this.close()
    this.dialog.removeEventListener('close', this.release)
    this.root.unmount()
    this.dialog.remove()
  }
}
