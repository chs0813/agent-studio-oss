import { useState } from 'react'
import { toast } from 'sonner'
import type { StudioPendingAction } from '../../../../shared/studio-pending-actions'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { NativeChatProviderApprovals } from '../native-chat/NativeChatProviderApprovals'
import { formatRoomRecency } from '../rooms/room-relative-time'
import { refreshStudioPendingActions } from './use-studio-pending-actions'
import { TicketReviewControls } from '../tickets/TicketReviewControls'
import {
  hasInlineRoomAttentionActions,
  StudioPendingRoomAttentionActions
} from './StudioPendingRoomAttentionActions'

export function StudioPendingActionRow({
  item,
  now,
  overdueMs,
  onOpen
}: {
  item: StudioPendingAction
  now: number
  overdueMs: number
  onOpen: (item: StudioPendingAction) => Promise<void>
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const target = item.target
  const location =
    item.location ||
    (target.kind === 'terminal'
      ? translate('agentStudio.pendingActions.terminal', '终端')
      : translate('agentStudio.pendingActions.privateChat', '私聊'))
  const overdue = now - Date.parse(item.since) >= overdueMs
  const handled = () => toast.info(translate('agentStudio.pendingActions.handled', '已被处理'))
  const decide = async (approve: boolean): Promise<void> => {
    if (busy || target.kind !== 'room_attention' || target.action === 'inspect') {
      return
    }
    setBusy(true)
    try {
      const request = { roomId: target.roomId, attentionId: target.attentionId }
      const result =
        target.action === 'studio_approval'
          ? await window.api.roomV2.decideApproval({
              ...request,
              decision: approve ? 'approve' : 'decline'
            })
          : await window.api.roomV2.decideMentionGrant({
              ...request,
              decision: approve ? 'approve' : 'dismiss'
            })
      if (result === 'already_handled') {
        handled()
      }
      await refreshStudioPendingActions()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <li
      className="grid gap-2 border-b border-border p-3 last:border-0"
      data-pending-action={item.id}
    >
      <p className="break-words text-sm font-medium">
        {item.actor} · {location}
      </p>
      {target.kind !== 'native_approval' ? (
        <p
          tabIndex={0}
          className="max-h-32 overflow-y-auto scrollbar-sleek whitespace-pre-wrap break-words pr-1 text-sm"
        >
          {item.summary ||
            (target.kind === 'quota'
              ? translate('agentStudio.pendingActions.quota', '额度恢复后需要你确认继续')
              : target.kind === 'session'
                ? translate(
                    'agentStudio.pendingActions.sessionUnavailable',
                    '权限请求暂时无法读取，请前往原会话'
                  )
                : translate(
                    'agentStudio.pendingActions.terminalWaiting',
                    '原终端正在等待你的输入'
                  ))}
        </p>
      ) : null}
      <p className={overdue ? 'text-xs text-agent-question-text' : 'text-xs text-muted-foreground'}>
        {translate(
          `agentStudio.pendingActions.${item.timeBasis === 'observed' ? 'observed' : 'waiting'}`,
          item.timeBasis === 'observed' ? '首次发现' : '开始等待'
        )}{' '}
        {formatRoomRecency(item.since, now)}
        {overdue ? ` · ${translate('agentStudio.pendingActions.overdue', '等待较久')}` : ''}
      </p>
      {target.kind === 'native_approval' ? (
        <NativeChatProviderApprovals
          approvals={[target.request.approval]}
          acknowledge={
            window.api.nativeChat.acknowledgeApproval
              ? (id) => window.api.nativeChat.acknowledgeApproval!(target.request.binding, id)
              : undefined
          }
          respond={async (id, option) => {
            try {
              await window.api.nativeChat.respondApproval(target.request.binding, id, option)
            } catch (error) {
              if (
                !(error instanceof Error) ||
                !error.message.includes('native_approval_request_unavailable')
              ) {
                throw error
              }
              handled()
            }
            await refreshStudioPendingActions()
          }}
        />
      ) : target.kind === 'room_attention' && target.action !== 'inspect' ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => void decide(true)}>
            {translate('agentStudio.pendingActions.approve', '批准')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(false)}>
            {translate('agentStudio.pendingActions.reject', '拒绝')}
          </Button>
        </div>
      ) : (
        <>
          {target.kind === 'room_attention' && hasInlineRoomAttentionActions(target) ? (
            <StudioPendingRoomAttentionActions target={target} agentName={item.actor} />
          ) : null}
          {target.kind === 'ticket' && target.reviewable ? (
            <TicketReviewControls
              ticketId={target.ticketId}
              onReviewed={refreshStudioPendingActions}
            />
          ) : null}
          <Button
            size="sm"
            variant="outline"
            className="justify-self-start"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void onOpen(item)
                .catch((error: unknown) => {
                  toast.error(error instanceof Error ? error.message : String(error))
                })
                .finally(() => setBusy(false))
            }}
          >
            {hasInlineRoomAttentionActions(target)
              ? translate('agentStudio.pendingActions.openRoom', '在群里查看')
              : translate('agentStudio.pendingActions.open', '去处理')}
          </Button>
        </>
      )}
    </li>
  )
}
