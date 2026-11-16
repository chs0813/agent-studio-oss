import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2MessageReceipt } from '../../../../shared/room-v2-api-types'
import { translate } from '@/i18n/i18n'
import { roomAgentName } from './room-agent-name'

/** One line under a message that asked members: who received it, and who it never reached. */
export function RoomMessageReceipts({
  receipts,
  agentById
}: {
  receipts: readonly RoomV2MessageReceipt[] | undefined
  agentById?: ReadonlyMap<string, Pick<ManagedAgentInstance, 'displayName'>>
}): React.JSX.Element | null {
  if (!receipts?.length) {
    return null
  }
  const names = (states: ReadonlySet<RoomV2MessageReceipt['state']>) =>
    receipts
      .filter((receipt) => states.has(receipt.state))
      .map((receipt) => roomAgentName(agentById, receipt.agentId))
  const seen = names(new Set(['received', 'replied']))
  const missing = names(new Set(['undelivered']))
  const passed = names(new Set(['passed']))
  // The provider's own turn id is the proof that a silent member did receive the message.
  const passProof = receipts
    .filter((receipt) => receipt.state === 'passed' && receipt.proof)
    .map(
      (receipt) =>
        `${agentById?.get(receipt.agentId)?.displayName ?? receipt.agentId}: ${receipt.proof!.turnId} @ ${receipt.proof!.at}`
    )
    .join('\n')
  const parts = [
    seen.length
      ? translate('agentStudio.roomV2.receiptSeen', '已读：{{names}}', { names: seen.join('、') })
      : null,
    passed.length
      ? translate('agentStudio.roomV2.receiptPassed', '已收到·无需回应：{{names}}', {
          names: passed.join('、')
        })
      : null,
    missing.length
      ? translate('agentStudio.roomV2.receiptMissing', '未送达：{{names}}', {
          names: missing.join('、')
        })
      : null
  ].filter((part): part is string => part !== null)
  if (!parts.length) {
    return null
  }
  return (
    <p
      data-room-message-receipts
      title={passProof || undefined}
      className="px-1 text-[10px] text-muted-foreground"
    >
      {parts.join(' · ')}
    </p>
  )
}
