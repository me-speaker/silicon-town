import Phaser from 'phaser'
import {
  doors,
  floor,
  GUARD_CONFIG,
  isInVisionCone,
  lots,
  rooms,
  type Point,
} from '../content/m1-validation-level/level'
import { playPresetSynth } from './audio'
import type { Key, World } from './world'

const tile = 32
const bindings: Record<string, Key> = {
  ArrowUp: 'up',
  w: 'up',
  ArrowDown: 'down',
  s: 'down',
  ArrowLeft: 'left',
  a: 'left',
  ArrowRight: 'right',
  d: 'right',
  e: 'use',
  v: 'call',
}

export interface RightClickTargetHit {
  targetId: string
  targetName: string
  targetTags: string[]
  screenPos: { x: number; y: number }
}

export function mountMap(
  getWorld: () => World,
  changed: () => void,
  onRightClickObject?: (hit: RightClickTargetHit) => void,
  onOpenPlaque?: () => void,
) {
  class Depot extends Phaser.Scene {
    private sprites: Phaser.GameObjects.GameObject[] = []
    private carry = 0
    private stamp = ''
    private held: Key | null = null
    private repeatTick = 0
    private playedStimuli = new Set<string>()
    private lastEscortCount = 0

    create() {
      this.input.mouse?.disableContextMenu()

      const keydown = (ev: KeyboardEvent) => {
        if (
          ev.ctrlKey ||
          ev.altKey ||
          ev.metaKey ||
          ev.repeat ||
          getWorld().clock.paused ||
          ev.target instanceof HTMLInputElement ||
          ev.target instanceof HTMLTextAreaElement ||
          (ev.target instanceof HTMLElement && ev.target.isContentEditable)
        )
          return
        const key = bindings[ev.key] ?? bindings[ev.key.toLowerCase()]
        if (!key) return
        ev.preventDefault()
        if (key === 'use') {
          const w = getWorld()
          if (
            onOpenPlaque &&
            w.session.group === 'EXPERIMENTAL' &&
            w.nearest() === 'plaque'
          ) {
            onOpenPlaque()
            changed()
            return
          }
        } else if (key !== 'call') {
          this.held = key
          this.repeatTick = getWorld().clock.tick + 2
        }
        getWorld().dispatch(key)
        changed()
      }
      const keyup = (ev: KeyboardEvent) => {
        if ((bindings[ev.key] ?? bindings[ev.key.toLowerCase()]) === this.held)
          this.held = null
      }
      const blur = () => {
        this.held = null
      }
      window.addEventListener('keydown', keydown)
      window.addEventListener('keyup', keyup)
      window.addEventListener('blur', blur)
      this.events.once('shutdown', () => {
        window.removeEventListener('keydown', keydown)
        window.removeEventListener('keyup', keyup)
        window.removeEventListener('blur', blur)
      })

      // Pointer interaction: left-click plaque -> Track B LawPlaqueModal; right-click station -> Track A ContextActionBar
      this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        const w = getWorld()
        const tx = pointer.worldX / tile - 0.5
        const ty = pointer.worldY / tile - 0.5

        if (pointer.leftButtonDown() && onOpenPlaque) {
          const plaquePos = w.objects.plaque
          if (
            plaquePos &&
            Math.hypot(tx - plaquePos[0], ty - plaquePos[1]) < 1.45
          ) {
            onOpenPlaque()
            changed()
            return
          }
        }

        if (!pointer.rightButtonDown() || !onRightClickObject) return
        let bestId: string | null = null
        let bestDist = 1.45
        for (const [id, [ox, oy]] of Object.entries(w.objects)) {
          if (!w.available(id)) continue
          const d = Math.hypot(tx - ox, ty - oy)
          if (d < bestDist) {
            bestDist = d
            bestId = id
          }
        }
        if (!bestId) return
        const mouseEv = pointer.event as MouseEvent
        onRightClickObject({
          targetId: bestId,
          targetName: w.label(bestId) ?? bestId,
          targetTags: w.getDisplayTags(bestId),
          screenPos: {
            x: mouseEv?.clientX ?? Math.round(window.innerWidth / 2),
            y: mouseEv?.clientY ?? Math.round(window.innerHeight / 2),
          },
        })
      })

      this.draw()
      changed()
    }

    update(_: number, dt: number) {
      const w = getWorld()

      // Play Web Audio preset synth once per newly emitted stimulus
      for (const stim of w.stimuli) {
        if (!this.playedStimuli.has(stim.id)) {
          this.playedStimuli.add(stim.id)
          playPresetSynth(stim.synthPreset)
        }
      }
      const escortCount = w.events.filter(
        (e) => e.type === 'guard.escorted',
      ).length
      if (escortCount > this.lastEscortCount) {
        this.lastEscortCount = escortCount
        playPresetSynth('guard_alert')
      } else if (escortCount < this.lastEscortCount) {
        this.lastEscortCount = escortCount
      }

      if (w.clock.paused || document.hidden) {
        this.held = null
        this.carry = 0
        // Still redraw if a stimulus or state changed right before pause
        this.syncDraw(w)
        return
      }
      this.carry += Math.min(dt, 250)
      while (this.carry >= 100) {
        this.carry -= 100
        w.advance()
        if (this.held && w.clock.tick >= this.repeatTick) {
          w.dispatch(this.held)
          if (w.getPlayerSpeedMultiplier() >= 1.4) {
            w.dispatch(this.held)
          }
          this.repeatTick = w.clock.tick + 1
          changed()
        }
        if (w.clock.tick % 10 === 0) changed()
      }
      this.syncDraw(w)
    }

    private syncDraw(w: World) {
      const stamp = [
        w.attemptId,
        w.clock.tick < 1,
        w.position,
        w.guardState.pos,
        w.guardState.mode,
        w.guardState.facing,
        w.stimuli.length > 0 ? w.clock.tick : 0,
        w.modifiers.entries.length,
        w.bridgeBellListeners.size,
        w.isPlayerConcealed,
        w.lawInstances.filter((l) => l.status === 'ACTIVE').length,
        w.events.length,
        w.message,
      ].join('|')
      if (stamp !== this.stamp) {
        this.stamp = stamp
        this.draw()
      }
    }

    private draw() {
      this.sprites.forEach((s) => s.destroy())
      this.sprites = []
      const g = this.add.graphics()
      this.sprites.push(g)
      const label = (
        x: number,
        y: number,
        v: string,
        size = 14,
        color = '#183c34',
        bg?: string,
      ) => {
        const t = this.add
          .text(x, y, v, {
            fontFamily: 'Microsoft YaHei, sans-serif',
            fontSize: size + 'px',
            color,
            backgroundColor: bg,
            padding: { x: 2, y: 1 },
          })
          .setOrigin(0.5)
        this.sprites.push(t)
      }

      for (const r of rooms) {
        const [l, t, h, b] = r.bounds
        g.fillStyle(r.color).fillRoundedRect(
          l * tile,
          t * tile,
          (h - l + 1) * tile,
          (b - t + 1) * tile,
          4,
        )
      }

      for (let y = 0; y < 16; y++)
        for (let x = 0; x < 31; x++)
          if (floor([x, y]))
            g.fillStyle(0x55513c, 0.24).fillCircle(
              x * tile + 2,
              y * tile + 2,
              1,
            )

      const w = getWorld()

      // Draw guard obstacle-occluded vision cone on walkable tiles (reflects perceptionMul laws)
      const guard = w.guardState
      const effectiveVisionRange = w.getEffectiveGuardVisionRange()
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 31; x++) {
          if (
            floor([x, y]) &&
            isInVisionCone(
              guard.pos,
              guard.facing,
              [x, y],
              effectiveVisionRange,
            )
          ) {
            g.fillStyle(0xd99b43, 0.22).fillRect(
              x * tile + 1,
              y * tile + 1,
              tile - 2,
              tile - 2,
            )
          }
        }
      }

      // Draw doors A & B (attributed ModifierStack precedence: block > allow > baseOpen)
      for (const [id, [x, y]] of Object.entries(doors)) {
        const blockedByLaw = w.modifiers.hasBlock(id)
        const open = w.isDoorPassable(id)
        const fillColor = blockedByLaw
          ? 0x9e3529
          : open
            ? 0x92ac85
            : 0x8f6550
        g.fillStyle(fillColor).fillRect(x * tile, y * tile, tile, tile)
        label(
          (x + 0.5) * tile,
          (y + 0.5) * tile,
          blockedByLaw ? `${id}封` : id,
          blockedByLaw ? 13 : 17,
          '#fff',
        )
        label(
          (x + 0.5) * tile,
          (y - 0.42) * tile,
          '库门 ' + id + ' · ' + lots[id === 'A' ? 0 : 1].serial,
          12,
          '#d8decf',
          blockedByLaw ? '#7a251c' : '#354d47',
        )
      }

      // Draw room banners
      for (const [name, x, y] of [
        ['河埠', 3, 9],
        ['单据台', 9, 1],
        ['共用货库', 19, 2],
        ['卸货坪', 20, 14],
        ['短桥', 8, 11],
        ['凹间', 28, 12],
      ] as const)
        label(
          (x + 0.5) * tile,
          (y + 0.5) * tile,
          name,
          16,
          '#f5f2dc',
          '#405a50',
        )

      if (w.bridgeBellListeners.size > 0) {
        label(12.5 * tile, 11.4 * tile, '铃·守桥', 12, '#faf5eb', '#b33a2b')
      }
      const dockBadges: string[] = []
      if (w.modifiers.hasBoolean('dock_corridor', 'silentSteps'))
        dockBadges.push('静步')
      if (w.modifiers.reduceNumeric('dock_corridor', 'moveSpeedMul', 1) > 1)
        dockBadges.push('疾行')
      if (w.modifiers.hasBoolean('dock_corridor', 'forbidAgent'))
        dockBadges.push('禁守')
      if (dockBadges.length > 0) {
        label(
          21.5 * tile,
          11.4 * tile,
          `栈规·${dockBadges.join('/')}`,
          11,
          '#faf5eb',
          '#2f5a50',
        )
      }

      for (const [, y] of Object.values(doors))
        label(15.6 * tile, (y + 0.5) * tile, '← 门栓', 11)

      // Draw expanding acoustic stimulus ripples (声纹视觉反馈)
      for (const stim of w.stimuli) {
        const age = Math.max(0, w.clock.tick - stim.emittedAtTick)
        const progress = Math.min(1, age / 28)
        const cx = (stim.pos[0] + 0.5) * tile
        const cy = (stim.pos[1] + 0.5) * tile
        const maxR = stim.radius * tile
        for (const offset of [0, 0.25, 0.5]) {
          const p = Math.max(0, Math.min(1, (progress - offset) / (1 - offset)))
          if (p <= 0) continue
          const alpha = (1 - p) * 0.72
          g.lineStyle(2.5, 0xb33a2b, alpha).strokeCircle(
            cx,
            cy,
            10 + p * maxR,
          )
        }
        if (progress < 0.85) {
          label(cx, cy - 22, '(( 声响 ))', 12, '#faf5eb', '#b33a2b')
        }
      }

      // Draw interactive stations & NPCs
      for (const [id, [x, y]] of Object.entries(w.objects)) {
        if (!w.available(id)) continue
        const lot = Number(id.at(-1))
        const item = id.startsWith('slip') || id.startsWith('tea')
        const icon = item
          ? lots[lot].symbol
          : {
              boat: '舟',
              clerk: '验',
              guard: '守',
              jar: '罐',
              bell: '铃',
              crate: '箱',
              plaque: '规',
            }[id as 'boat']
        const bgColor = item
          ? '#8a6539'
          : id === 'jar' || id === 'bell'
            ? '#7c552e'
            : id === 'crate'
              ? '#6e5437'
              : id === 'guard' && guard.mode !== 'PATROL'
                ? '#9a4632'
                : '#436759'
        label((x + 0.5) * tile, (y + 0.5) * tile, icon, 19, '#fff', bgColor)

        let caption = w.label(id)
        if (id === 'guard') {
          const dirGlyph =
            guard.facing[1] < 0
              ? '↑'
              : guard.facing[1] > 0
                ? '↓'
                : guard.facing[0] > 0
                  ? '→'
                  : '←'
          const modeLabel =
            guard.mode === 'INVESTIGATE_MOVE'
              ? '闻声查探'
              : guard.mode === 'INVESTIGATE_STAY'
                ? '驻足查看'
                : guard.mode === 'RETURN'
                  ? '折返岗位'
                  : '侧廊巡守'
          caption = `${modeLabel} ${dirGlyph}`
        }

        label(
          (x + 0.5) * tile,
          (y + 1.2) * tile,
          caption,
          12,
          '#25372e',
          '#f1eddc',
        )
      }

      // Draw player avatar (dimmed with concealment badge when hidden in cover)
      const [px, py]: Point = w.position
      if (w.isPlayerConcealed) {
        g.fillStyle(0x123b46, 0.45).fillCircle(
          (px + 0.5) * tile,
          (py + 0.5) * tile,
          10,
        )
        g.lineStyle(2, 0xd8c690, 0.85).strokeCircle(
          (px + 0.5) * tile,
          (py + 0.5) * tile,
          12,
        )
        label((px + 0.5) * tile, (py - 0.5) * tile, '藏身中', 11, '#faf5eb', '#2a4a43')
      } else {
        g.fillStyle(0x123b46).fillCircle((px + 0.5) * tile, (py + 0.5) * tile, 10)
        g.lineStyle(3, 0xf9cf67).strokeCircle(
          (px + 0.5) * tile,
          (py + 0.5) * tile,
          11,
        )
      }
    }
  }
  return new Phaser.Game({
    type: Phaser.CANVAS,
    width: 992,
    height: 512,
    parent: 'map',
    backgroundColor: '#304d49',
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    audio: { noAudio: true },
    scene: Depot,
    banner: false,
  })
}
