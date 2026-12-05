import Phaser from 'phaser'
import {
  doors,
  floor,
  rooms,
  lots,
  type Point,
} from '../content/m1-validation-level/level'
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
}
export function mountMap(getWorld: () => World, changed: () => void) {
  class Depot extends Phaser.Scene {
    private sprites: Phaser.GameObjects.GameObject[] = []
    private carry = 0
    private stamp = ''
    private held: Key | null = null
    private repeatTick = 0
    create() {
      const keydown = (ev: KeyboardEvent) => {
        if (
          ev.ctrlKey ||
          ev.altKey ||
          ev.metaKey ||
          ev.repeat ||
          getWorld().clock.paused ||
          ev.target instanceof HTMLInputElement
        )
          return
        const key = bindings[ev.key] ?? bindings[ev.key.toLowerCase()]
        if (!key) return
        ev.preventDefault()
        if (key !== 'use') {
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
      this.draw()
      changed()
    }
    update(_: number, dt: number) {
      const w = getWorld()
      if (w.clock.paused || document.hidden) {
        this.held = null
        this.carry = 0
        return
      }
      this.carry += Math.min(dt, 250)
      while (this.carry >= 100) {
        this.carry -= 100
        w.advance()
        if (this.held && w.clock.tick >= this.repeatTick) {
          w.dispatch(this.held)
          this.repeatTick = w.clock.tick + 1
          changed()
        }
        if (w.clock.tick % 10 === 0) changed()
      }
      const stamp = [
        w.attemptId,
        w.clock.tick < 1,
        w.position,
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
      for (const [id, [x, y]] of Object.entries(doors)) {
        const open = w.modifiers.allows(id)
        g.fillStyle(open ? 0x92ac85 : 0x8f6550).fillRect(
          x * tile,
          y * tile,
          tile,
          tile,
        )
        label((x + 0.5) * tile, (y + 0.5) * tile, id, 17, '#fff')
        label(
          (x + 0.5) * tile,
          (y - 0.42) * tile,
          '库门 ' + id + ' · ' + lots[id === 'A' ? 0 : 1].serial,
          12,
          '#d8decf',
          '#354d47',
        )
      }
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
      for (const [, y] of Object.values(doors))
        label(15.6 * tile, (y + 0.5) * tile, '← 门栓', 11)
      for (const [id, [x, y]] of Object.entries(w.objects)) {
        if (!w.available(id)) continue
        const lot = Number(id.at(-1))
        const item = id.startsWith('slip') || id.startsWith('tea')
        const icon = item
          ? lots[lot].symbol
          : { boat: '舟', clerk: '验', guard: '守', jar: '罐', plaque: '规' }[
              id as 'boat'
            ]
        label(
          (x + 0.5) * tile,
          (y + 0.5) * tile,
          icon,
          19,
          '#fff',
          item ? '#8a6539' : '#436759',
        )
        label(
          (x + 0.5) * tile,
          (y + 1.2) * tile,
          w.label(id),
          12,
          '#25372e',
          '#f1eddc',
        )
      }
      const [x, y]: Point = w.position
      g.fillStyle(0x123b46).fillCircle((x + 0.5) * tile, (y + 0.5) * tile, 10)
      g.lineStyle(3, 0xf9cf67).strokeCircle(
        (x + 0.5) * tile,
        (y + 0.5) * tile,
        11,
      )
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
