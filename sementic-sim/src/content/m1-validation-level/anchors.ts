import { rooms, type Point } from './level'

export const anchorIds = [
  'short_bridge',
  'alcove',
  'unloading_yard',
  'pier',
  'receipt_desk',
  'warehouse',
  'patrol_corridor',
] as const
export type AnchorId = (typeof anchorIds)[number]
type Anchor = { name: string; point: Point; aliases: readonly string[] }
export const anchors: Record<AnchorId, Anchor> = {
  short_bridge: {
    name: '短桥',
    point: [15, 12],
    aliases: ['短桥', '桥头', '桥上'],
  },
  alcove: { name: '凹间', point: [27, 13], aliases: ['凹间', '东边休息'] },
  unloading_yard: { name: '卸货坪', point: [20, 13], aliases: ['卸货坪'] },
  pier: { name: '河埠', point: [3, 6], aliases: ['河埠', '码头'] },
  receipt_desk: { name: '单据台', point: [8, 4], aliases: ['单据台'] },
  warehouse: { name: '共用货库', point: [19, 5], aliases: ['货库'] },
  patrol_corridor: { name: '巡守侧廊', point: [24, 10], aliases: ['侧廊'] },
}

export function anchorAt([x, y]: Point): AnchorId | null {
  const room = rooms.find(
    ({ bounds: [left, top, right, bottom] }) =>
      x >= left && x <= right && y >= top && y <= bottom,
  )
  return anchorIds.find((id) => anchors[id].name === room?.name) ?? null
}
