import { z } from 'zod'
import {
  anchorIds,
  anchors,
  type AnchorId,
} from '../content/m1-validation-level/anchors'

export const anchorSchema = z.enum(anchorIds)
export const scheduleSchema = z.object({
  effect: z.object({
    op: z.literal('SET_GOAL'),
    destinationAnchorId: anchorSchema,
  }),
  when: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('IMMEDIATE') }),
    z.object({
      kind: z.literal('PLAYER_SOUND'),
      zoneId: anchorSchema,
      voiceOnly: z.boolean(),
    }),
  ]),
})
export type Schedule = z.infer<typeof scheduleSchema>
export type SpatialContext = {
  playerCurrentAnchorId?: AnchorId | null
  triggerZoneId?: AnchorId | null
}
const relative = /过来|到这里|到这儿|来我这(?:边|里|儿)?|到我这(?:边|里|儿)?/
const voice = /叫声|呼喊|喊叫|喊一声|叫一声/
const sound = /叫声|呼喊|喊叫|喊一声|叫一声|发出.{0,4}(?:声|响)|声响|响声|异响/
export function isGuardCall(text: string) {
  return (
    /守卫|巡守|看守/.test(text) &&
    relative.test(text) &&
    !/禁止|不得|不许|别让/.test(text)
  )
}
function namedAnchor(text: string) {
  const matches = anchorIds.filter((id) =>
    anchors[id].aliases.some((alias) => text.includes(alias)),
  )
  if (matches.length > 1) throw Error('有多个可能的地点，请指明一个目的地。')
  return matches[0]
}

export function bindSchedule(text: string, context: SpatialContext): Schedule {
  // A role qualifier describes the guard, not the destination.
  const clause = text.replace(/侧廊(?:的)?(?:守卫|巡守|看守)/g, '守卫')
  const soundMatch = sound.exec(clause)
  const triggerPhrase = soundMatch ? clause.slice(0, soundMatch.index) : ''
  const triggerLocation = namedAnchor(triggerPhrase)
  if (
    !triggerLocation &&
    /在[^，。]+/.test(triggerPhrase) &&
    !/在(?:这里|这儿|此处|我这边)/.test(triggerPhrase)
  ) {
    throw Error('无法识别指定的发声地点，请使用地图上的地点名称。')
  }
  const zone =
    triggerLocation ?? context.triggerZoneId ?? context.playerCurrentAnchorId
  const destination = relative.test(clause)
    ? zone
    : namedAnchor(
        soundMatch
          ? clause.slice(soundMatch.index + soundMatch[0].length)
          : clause,
      )
  if (!destination || (soundMatch && !zone))
    throw Error('请明确巡守要前往的地点和发声位置。')
  return scheduleSchema.parse({
    effect: { op: 'SET_GOAL', destinationAnchorId: destination },
    when: soundMatch
      ? { kind: 'PLAYER_SOUND', zoneId: zone, voiceOnly: voice.test(clause) }
      : { kind: 'IMMEDIATE' },
  })
}
export function describeSchedule(schedule: Schedule) {
  return {
    triggerDesc:
      schedule.when.kind === 'PLAYER_SOUND'
        ? '玩家在' +
          anchors[schedule.when.zoneId].name +
          '发出声响后触发' +
          (schedule.when.voiceOnly ? '（V 呼喊）' : '')
        : '确认后立即改写巡守日程',
    effectDesc:
      '侧廊巡守前往' +
      anchors[schedule.effect.destinationAnchorId].name +
      '查看',
  }
}
