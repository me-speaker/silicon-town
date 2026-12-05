import { createRoot } from 'react-dom/client'
import { World, type WorldEvent } from './engine/world'
import { mountMap } from './engine/scene'
import { PanelHost } from './engine/panel-host'
import { lots } from './content/m1-validation-level/level'
import { MockPlatformBridge, type IPlatformBridge } from './platform/bridge'
import { HudOverlay } from './ui/Panels'
import type { InventoryItemView } from './ui/contracts'
import './style.css'

const params = new URLSearchParams(location.search)
const seed = Number(params.get('seed') ?? 42)
let world = new World({
  sessionId: crypto.randomUUID(),
  seed: Number.isSafeInteger(seed) ? seed : 42,
  group: params.get('group') === 'experimental' ? 'EXPERIMENTAL' : 'CONTROL',
  round: params.get('round') === '2' ? 2 : 1,
})
let history: WorldEvent[] = []
let elapsed = 0
let busy = false
let notice = ''
const bridge: IPlatformBridge = new MockPlatformBridge()
const hud = createRoot(document.getElementById('hud')!)
const controls = createRoot(document.getElementById('controls')!)
const panels = new PanelHost(() => world.clock)
const allEvents = () => [...history, ...world.events]
function confirmReset() {
  if (busy) return
  panels.open(
    '重试确认',
    <>
      <p>从河埠重新开始本轮？本次事件将保留。</p>
      <button
        onClick={() => {
          panels.close()
          reset()
        }}
      >
        确认重试
      </button>{' '}
      <button autoFocus onClick={() => panels.close()}>
        继续游玩
      </button>
    </>,
  )
}
function reset() {
  history = allEvents()
  elapsed += world.clock.tick
  world = new World(world.session, world.attempt + 1)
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
      if (!s) notice = '尚无手动存档。'
      else {
        const restored = World.restore(s.current)
        world = restored
        history = s.history
        elapsed = s.elapsed
        notice = '已读档。'
      }
    } else {
      await bridge.save({ current: world.snapshot(), history, elapsed })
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
      sealsRemaining={4}
      sealsMax={4}
      isOfflineDegraded={false}
      inventory={inventory}
      activeLaws={[]}
      feedbackToast={{
        id: String(w.events.length),
        tone: 'INFO',
        message: w.message,
      }}
      onDispelLaw={() => {}}
      onSelectItem={() => {}}
      onResetAttempt={confirmReset}
      onExportLogs={() => bridge.exportLogs(allEvents(), world.snapshot())}
    />,
  )
  const id = w.nearest()
  controls.render(
    <>
      <div className="wire">
        <span>方向键 / WASD 移动　·　E 交互</span>
        <strong>{id ? 'E　' + w.label(id) : '走近对象后交互'}</strong>
      </div>
      <div className="actions">
        <button disabled={busy} onClick={() => storage(false)}>
          存档
        </button>
        <button disabled={busy} onClick={() => storage(true)}>
          读档
        </button>
        <output>{notice}</output>
      </div>
    </>,
  )
}
render()
const game = mountMap(() => world, render)
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    panels.dispose()
    game.destroy(true)
    hud.unmount()
    controls.unmount()
  })
