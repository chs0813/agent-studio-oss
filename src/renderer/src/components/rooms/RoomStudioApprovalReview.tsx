import type { RoomV2AttentionItem } from '../../../../shared/room-v2-types'
import { ClaudeAiConnectorStatus } from '../sessions/ClaudeAiConnectorStatus'
import { RoomProposalRuleException } from './RoomProposalRuleException'
import type { StudioApprovalEntry } from '../../../../shared/studio-approval'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

/**
 * The operator's answer to a member's approval request (spending, publishing, irreversible):
 * either one closes the item and tells the member, which starts its next turn.
 */
export function RoomStudioApprovalReview({
  roomId,
  attentionId,
  detail,
  connectorAgentId,
  planState,
  proposalRuleException,
  onDecided
}: {
  roomId: string
  attentionId: string
  detail?: string
  connectorAgentId?: string
  planState?: RoomV2AttentionItem['approvedPlan']
  proposalRuleException?: StudioApprovalEntry['proposalRuleException']
  onDecided?: () => void
}): React.JSX.Element {
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const decide = async (decision: 'approve' | 'decline' | 'revoke'): Promise<void> => {
    setBusy(true)
    setFailed(false)
    try {
      const result = await window.api.roomV2.decideApproval({ roomId, attentionId, decision })
      if (result === 'already_handled') {
        toast.info(translate('agentStudio.pendingActions.handled', '已被处理'))
      }
      setRevision((value) => value + 1)
      onDecided?.()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 space-y-1.5">
      {proposalRuleException && <RoomProposalRuleException exception={proposalRuleException} />}
      {detail && (
        <p className="whitespace-pre-wrap break-words" data-studio-approval-detail>
          {detail}
        </p>
      )}
      {connectorAgentId && (
        <>
          <ClaudeAiConnectorStatus agentId={connectorAgentId} revision={revision} />
          <p className="text-xs text-muted-foreground" data-studio-connector-effect-timing>
            {translate(
              'studio.claudeAiConnectors.effectTiming',
              "Takes effect from this Agent's next turn; a turn already running keeps its current setting. After expiry or release, the turn in progress is not interrupted, and connectors stop loading from the next turn."
            )}
          </p>
        </>
      )}
      <div className="flex gap-1.5">
        {planState === 'active' ? (
          <Button variant="outline" size="xs" disabled={busy} onClick={() => void decide('revoke')}>
            {translate('agentStudio.roomV2.revokePlan', '撤销剩余批准')}
          </Button>
        ) : planState ? (
          <p>{translate('agentStudio.roomV2.planClosing', '剩余批准已失效，等待原调用结算')}</p>
        ) : (
          <>
            <Button size="xs" disabled={busy} onClick={() => void decide('approve')}>
              {translate('agentStudio.roomV2.studioApprovalApprove', '批准')}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => void decide('decline')}
            >
              {translate('agentStudio.roomV2.studioApprovalDecline', '不批准')}
            </Button>
          </>
        )}
      </div>
      {failed ? (
        <p className="text-destructive">
          {translate('agentStudio.roomV2.mentionGrantFailed', '操作失败，请重试。')}
        </p>
      ) : null}
    </div>
  )
}
