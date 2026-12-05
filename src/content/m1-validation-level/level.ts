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
export const floor = (p: Point) =>
  rooms.some(
    ({ bounds: [l, t, r, b] }) =>
      p[0] >= l && p[0] <= r && p[1] >= t && p[1] <= b,
  ) || !!doorAt(p)
export const doorAt = (p: Point) =>
  Object.keys(doors).find((k) => distance(doors[k], p) === 0)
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
    guard: [24, 11],
    jar: [26, 13],
  }
}
export const spawn: Point = [3, 5]
export const contentVersion = 'tea-depot.1'
