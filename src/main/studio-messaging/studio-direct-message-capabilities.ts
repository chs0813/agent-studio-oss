import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

/** Adapter contracts, not a claim of installed-provider acceptance. */
export const STUDIO_DM_RECEIPTS = {
  claude: 'durable',
  codex: 'durable',
  hermes: 'durable',
  grok: 'history',
  antigravity: 'history',
  workbuddy: 'history'
} as const

export function directMessageCapability(
  system: string,
  adapter?: NativeSessionAdapter
): { supported: true } | { supported: false; reason: string } {
  const contract = Object.entries(STUDIO_DM_RECEIPTS).find(([key]) => key === system)?.[1]
  if (!contract) {
    return { supported: false, reason: 'studio_dm_system_out_of_scope' }
  }
  if (
    !adapter?.sendWithReceipt ||
    (contract === 'durable' && !adapter.exactSessionTurn
      ? !adapter.verifyDurableTurn
      : !adapter.readHistory)
  ) {
    return { supported: false, reason: 'studio_dm_exact_receipt_unavailable' }
  }
  return { supported: true }
}
