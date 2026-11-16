import { z } from 'zod'
import type { HermesReceiptAddress } from './hermes-durable-receipt'

const rowId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const completion = z.object({
  status: z.literal('complete'),
  persisted_turn: z.object({
    user_row_id: rowId,
    final_assistant_row_id: rowId,
    row_ids: z.array(rowId).min(2)
  })
})

/** `complete` measures full-stream coverage; a budget-summary final can still have exact rows. */
export function hermesPersistedTurnAddress(payload: unknown): HermesReceiptAddress | null {
  const parsed = completion.safeParse(payload)
  if (!parsed.success) {
    return null
  }
  const receipt = parsed.data.persisted_turn
  const rows = receipt.row_ids
  if (
    rows[0] !== receipt.user_row_id ||
    rows.at(-1) !== receipt.final_assistant_row_id ||
    rows.some((id, index) => index > 0 && id <= rows[index - 1])
  ) {
    return null
  }
  return { userRowId: receipt.user_row_id, assistantRowId: receipt.final_assistant_row_id }
}

/** A retained final is valid only inside its original verified turn namespace. */
export function hermesSavedFinalAddress(
  turnId: string,
  messageId?: string
): HermesReceiptAddress | undefined {
  if (messageId === undefined) {
    return undefined
  }
  const prefix = `${turnId}:row:`
  const row = messageId.startsWith(prefix) ? messageId.slice(prefix.length) : ''
  if (!/^[1-9]\d*$/.test(row) || !Number.isSafeInteger(Number(row))) {
    throw new Error('hermes_receipt_message_invalid')
  }
  return { assistantRowId: Number(row) }
}
