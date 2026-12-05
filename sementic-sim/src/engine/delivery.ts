import { FactStore } from '../semantic/state'
import { lots, type DepotFacts } from '../content/m1-validation-level/level'
export function submitDelivery(
  store: FactStore<DepotFacts>,
  target: number,
  distance: number,
) {
  const facts = store.values
  if (distance > 2) return '请到船工身旁交货。'
  if (facts.delivered) return '这单茶已收妥。'
  if (facts.tea === null)
    return '船工等候交货：' + lots[target].mark + ' ' + lots[target].serial
  if (facts.tea !== target)
    return (
      '货签不符：拿来的是' +
      lots[facts.tea].serial +
      '，委托要' +
      lots[target].serial +
      '。可以回货架换货。'
    )
  store.commit({ tea: null, delivered: true })
  return '船工已收货，委托完成。'
}
