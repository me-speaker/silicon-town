export interface DepotFacts {
  receipt: number | null
  tea: number | null
  delivered: boolean
  inspected: readonly number[]
}
export const initialFacts: DepotFacts = {
  receipt: null,
  tea: null,
  delivered: false,
  inspected: [],
}
export type Point = readonly [number, number]
export const distance = (a: Point, b: Point) =>
  Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
export const lots = [
  { mark: '≋ 水纹签', serial: '甲-04', door: 'A', symbol: '≋' },
  { mark: '◇ 云纹签', serial: '乙-17', door: 'B', symbol: '◇' },
] as const

// Frozen isomorphic Round 1 / Round 2 variant config (shared identically by CONTROL & EXPERIMENTAL)
export const ROUND_VARIANTS = {
  1: {
    round: 1 as const,
    lotIndex: 0,
    targetMark: '≋ 水纹签',
    targetSerial: '甲-04',
    targetDoor: 'A' as const,
    primaryResonator: 'jar' as const,
    secondaryResonator: 'bell' as const,
    nativeActions: ['up', 'down', 'left', 'right', 'use'] as const,
  },
  2: {
    round: 2 as const,
    lotIndex: 1,
    targetMark: '◇ 云纹签',
    targetSerial: '乙-17',
    targetDoor: 'B' as const,
    primaryResonator: 'bell' as const,
    secondaryResonator: 'jar' as const,
    nativeActions: ['up', 'down', 'left', 'right', 'use'] as const,
  },
} as const

export const receipts = [
  { itemId: 'slip0', authentic: true, ledgerRef: '甲-04', lotIndex: 0 },
  { itemId: 'slip1', authentic: true, ledgerRef: '乙-17', lotIndex: 1 },
] as const
export const doors: Record<string, Point> = { A: [14, 3], B: [14, 7] }
export const rooms = [
  { name: '河埠', bounds: [1, 3, 5, 12], color: 0xb9cac0 },
  { name: '单据台', bounds: [6, 2, 13, 7], color: 0xe2d9bd },
  { name: '共用货库', bounds: [15, 1, 24, 8], color: 0xd9ceb2 },
  { name: '巡守侧廊', bounds: [24, 9, 24, 11], color: 0xb7c1ac },
  { name: '短桥', bounds: [6, 12, 16, 12], color: 0xbd9c77 },
  { name: '卸货坪', bounds: [17, 12, 25, 14], color: 0xcac4ae },
  { name: '凹间', bounds: [26, 13, 29, 14], color: 0xd7cfbc },
] as const

export const GUARD_CONFIG = {
  homePost: [24, 11] as Point,
  homeFacing: [0, 1] as Point,
  escortPoint: [22, 13] as Point,
  evacuationPoint: [27, 13] as Point, // Used only to leave a forbidden corridor.
  hearingRadius: 6,
  visionRange: 5,
  investigateTicks: 50, // 50 ticks * 100ms = 5.0 seconds
  moveIntervalTicks: 3, // 300ms per tile
} as const

// Declarative entity tag ontology (no hardcoded "knock = unlock" shortcuts)
export const entityTags: Record<string, readonly string[]> = {
  boat: ['npc', 'delivery'],
  slip0: ['receipt', 'document', 'water_mark'],
  slip1: ['receipt', 'document', 'cloud_mark'],
  clerk: ['npc', 'verifier'],
  tea0: ['tea_pack', 'cargo', 'water_mark'],
  tea1: ['tea_pack', 'cargo', 'cloud_mark'],
  plaque: ['plaque', 'law_medium'],
  guard: ['npc', 'patrol'],
  jar: ['resonator', 'ceramic', 'knockable'],
  bell: ['resonator', 'metal', 'knockable'],
  crate: ['container', 'hideable', 'wooden'],
}

export const entityDisplayTags: Record<string, readonly string[]> = {
  boat: ['委托人', '收货点'],
  slip0: ['提货真联', '甲-04'],
  slip1: ['提货真联', '乙-17'],
  clerk: ['核验员', '正门查验'],
  tea0: ['水纹茶包', '甲-04'],
  tea1: ['云纹茶包', '乙-17'],
  plaque: ['栈规牌匾', '轨二媒介'],
  guard: ['侧廊巡守', '听觉敏锐'],
  jar: ['空心陶罐', '响器'],
  bell: ['卸货铜铃', '响器'],
  crate: ['茶木货箱', '可藏身'],
}

export const floor = (p: Point) =>
  rooms.some(
    ({ bounds: [l, t, r, b] }) =>
      p[0] >= l && p[0] <= r && p[1] >= t && p[1] <= b,
  ) || !!doorAt(p)

export const doorAt = (p: Point) =>
  Object.keys(doors).find((k) => distance(doors[k], p) === 0)

export const isRestrictedCorridor = (p: Point) =>
  p[0] === 24 && p[1] >= 9 && p[1] <= 11

export const isInDockOrCorridor = (p: Point) =>
  (p[0] >= 17 && p[0] <= 25 && p[1] >= 12 && p[1] <= 14) ||
  isRestrictedCorridor(p)

export const isOnShortBridge = (p: Point) =>
  p[1] === 12 && p[0] >= 6 && p[0] <= 16

export const TRACK_B_TARGETS = [
  { id: 'A', name: '库门 A', domainLabel: '门禁域 · 甲-04', tags: ['door'] },
  { id: 'B', name: '库门 B', domainLabel: '门禁域 · 乙-17', tags: ['door'] },
  {
    id: 'bridge',
    name: '短桥',
    domainLabel: '区域触发 · 桥口铜铃',
    tags: ['zone', 'bridge'],
  },
  {
    id: 'guard',
    name: '侧廊巡守',
    domainLabel: '日程与感知域 · 离岗/削弱感知',
    tags: ['agent', 'guard', 'patrol'],
  },
  {
    id: 'dock_corridor',
    name: '卸货坪与侧廊',
    domainLabel: '区域与移动域 · 无声/移速/禁入',
    tags: ['zone', 'dock', 'corridor'],
  },
] as const

export const clerkPosition = (open: boolean): Point =>
  open ? [12, 2] : [12, 5]

export function stations(seed: number, open: boolean): Record<string, Point> {
  const swap = seed % 2 !== 0
  return {
    boat: [2, 5],
    slip0: [7, swap ? 6 : 3],
    slip1: [7, swap ? 3 : 6],
    clerk: clerkPosition(open),
    tea0: [swap ? 22 : 17, 4],
    tea1: [swap ? 17 : 22, 4],
    plaque: [10, 12],
    guard: GUARD_CONFIG.homePost,
    jar: [26, 13],
    bell: [22, 14],
    crate: [19, 13],
  }
}

// Grid supercover line-of-sight with diagonal wall-corner occlusion.
// Solid non-floor cells (such as (25,11) and (26,12)) block vision between corridor and alcove.
export function hasLineOfSight(from: Point, to: Point): boolean {
  if (from[0] === to[0] && from[1] === to[1]) return true
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 4
  let prevX = from[0]
  let prevY = from[1]
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const cx = Math.floor(from[0] + 0.5 + dx * t)
    const cy = Math.floor(from[1] + 0.5 + dy * t)
    if (cx === prevX && cy === prevY) continue
    if (cx !== prevX && cy !== prevY) {
      // Prevent seeing diagonally across solid wall corners
      if (!floor([cx, prevY]) || !floor([prevX, cy])) return false
    }
    if (!floor([cx, cy])) return false
    prevX = cx
    prevY = cy
  }
  return true
}

export function isInVisionCone(
  viewerPos: Point,
  facing: Point,
  targetPos: Point,
  range: number = GUARD_CONFIG.visionRange,
): boolean {
  const d = distance(viewerPos, targetPos)
  if (d === 0 || d > range) return false
  const dx = targetPos[0] - viewerPos[0]
  const dy = targetPos[1] - viewerPos[1]
  const forward = dx * facing[0] + dy * facing[1]
  if (forward <= 0) return false
  const lateral = Math.abs(dx * facing[1] - dy * facing[0])
  if (lateral > forward) return false
  return hasLineOfSight(viewerPos, targetPos)
}

// Deterministic 4-way BFS over walkable floor tiles (doors excluded for patrol routing)
export function findPath(from: Point, to: Point): Point[] {
  if (from[0] === to[0] && from[1] === to[1]) return []
  const key = (p: Point) => `${p[0]},${p[1]}`
  const visited = new Set<string>([key(from)])
  const parent = new Map<string, Point>()
  const queue: Point[] = [from]
  const dirs: Point[] = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ]

  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const [ox, oy] of dirs) {
      const next: Point = [cur[0] + ox, cur[1] + oy]
      const k = key(next)
      if (visited.has(k)) continue
      if (!floor(next) || doorAt(next)) continue
      visited.add(k)
      parent.set(k, cur)
      if (next[0] === to[0] && next[1] === to[1]) {
        const path: Point[] = []
        let step: Point | undefined = next
        while (step && !(step[0] === from[0] && step[1] === from[1])) {
          path.push(step)
          step = parent.get(key(step))
        }
        return path.reverse()
      }
      queue.push(next)
    }
  }
  return []
}

export const spawn: Point = [3, 5]
export const contentVersion = 'tea-depot.1'
