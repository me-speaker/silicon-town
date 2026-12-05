import { z } from 'zod'

export const evidenceIntent = z.strictObject({
  actionType: z.literal('PRESENT_EVIDENCE'),
  target: z.literal('clerk'),
  itemId: z.string().nullable(),
})
export type ActionIntent = z.infer<typeof evidenceIntent>
export type EvidenceContext = {
  distance: number
  heldId: string | null
  authentic: boolean
  serial: string | null
  expectedSerial: string
  receiptLot: number | null
  targetLot: number
  door: string
}
export interface ActionRuleSpec {
  actionType: ActionIntent['actionType']
  mandatoryChecks: ReadonlyArray<{
    checkId: string
    evaluate: (ctx: EvidenceContext, i: ActionIntent) => boolean
    reason: string
  }>
  resolveToOps: (ctx: EvidenceContext) => { op: 'liftLatch'; door: string }
}
export const presentEvidence: ActionRuleSpec = {
  actionType: 'PRESENT_EVIDENCE',
  mandatoryChecks: [
    {
      checkId: 'distance',
      evaluate: (c) => c.distance <= 2,
      reason: '请走到核验员身旁。',
    },
    {
      checkId: 'ownership',
      evaluate: (c, i) => !!i.itemId && i.itemId === c.heldId,
      reason: '手中没有这张提货联，请先到单据台取联。',
    },
    {
      checkId: 'authenticity',
      evaluate: (c) => c.authentic,
      reason: '这张联没有茶栈的印记。',
    },
    {
      checkId: 'ledger',
      evaluate: (c) => c.serial === c.expectedSerial,
      reason: '是真联，但单号与本轮委托不符。',
    },
    {
      checkId: 'commission',
      evaluate: (c) => c.receiptLot === c.targetLot,
      reason: '这张联登记的是另一批货。',
    },
  ],
  resolveToOps: (c) => ({ op: 'liftLatch', door: c.door }),
}
export function adjudicate(context: EvidenceContext, raw: unknown) {
  const intent = evidenceIntent.parse(raw)
  const failures = presentEvidence.mandatoryChecks.filter(
    (check) => !check.evaluate(context, intent),
  )
  return failures.length
    ? { ok: false as const, failure: failures[0] }
    : { ok: true as const, operation: presentEvidence.resolveToOps(context) }
}
