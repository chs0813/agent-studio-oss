import type { StudioApprovalEntry } from '../../../../shared/studio-approval'
import { useEffect, useRef, useState } from 'react'
import type { RoomV2Snapshot, RoomV2UndeliveredMessage } from '../../../../shared/room-v2-api-types'
import type { RoomV2AttentionItem } from '../../../../shared/room-v2-types'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { RoomMentionGrantReview } from './RoomMentionGrantReview'
import { RoomStudioApprovalReview } from './RoomStudioApprovalReview'
import { STUDIO_APPROVAL_ATTENTION_PREFIX } from '../../../../shared/studio-approval'
import { RoomRecoveryReview } from './RoomRecoveryReview'
import { RoomQuotaRecovery } from './RoomQuotaRecovery'
import { RoomUndeliveredMessageActions } from './RoomUndeliveredMessageActions'
import { useRoomUndeliveredMessages } from './use-room-undelivered-messages'
import {
  focusPendingElement,
  setPendingRoomFocus,
  usePendingRoomFocus
} from '../studio-ops/studio-pending-room-focus'

const ATTENTION_LABELS: Record<RoomV2AttentionItem['category'], [string, string]> = {
  delivery_failed: ['agentStudio.roomV2.attentionDeliveryFailed', '投递失败'],
  held: ['agentStudio.roomV2.attentionHeld', '投递已暂停'],
  approval_required: ['agentStudio.roomV2.attentionApprovalRequired', '需要授权'],
  human_required: ['agentStudio.roomV2.attentionHumanRequired', '需要人工确认']
}

const ATTENTION_GUIDANCE: Record<RoomV2AttentionItem['category'], [string, string]> = {
  delivery_failed: [
    'agentStudio.roomV2.attentionDeliveryFailedGuidance',
    '这条消息没有送到该成员，对方没有收到。可以重新发送、修改后重发或取消投递。'
  ],
  held: [
    'agentStudio.roomV2.attentionHeldGuidance',
    '投递已被安全门暂停。请先核对会话状态与授权，不要直接重发。'
  ],
  approval_required: [
    'agentStudio.roomV2.attentionApprovalGuidance',
    '请到工作流中核对运行与审批节点；此处不是审批入口。'
  ],
  human_required: [
    'agentStudio.roomV2.attentionHumanGuidance',
    '原 Agent 可能已收到消息，但结果尚未确认。先检查原会话与 Room 回信，勿重复投递。'
  ]
}

type UndeliveredHandlers = {
  undelivered?: ReadonlyMap<string, RoomV2UndeliveredMessage>
  agentName?: (agentId: string) => string
  onResend?: (agentId: string, body: string) => Promise<void>
}

function AttentionItem({
  item,
  approvalDetail,
  connectorAgentId,
  proposalRuleException,
  onOpenWorkflowRun,
  onRecovered,
  undelivered,
  agentName,
  onResend
}: UndeliveredHandlers & {
  item: RoomV2AttentionItem
  approvalDetail?: string
  /** Requester of a claude.ai connector request, read once with the approval list. */
  connectorAgentId?: string
  proposalRuleException?: StudioApprovalEntry['proposalRuleException']
  onOpenWorkflowRun?: (runId: string) => void
  onRecovered?: () => void
}): React.JSX.Element {
  const pendingFocus = usePendingRoomFocus()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (
      pendingFocus?.target.kind === 'room_attention' &&
      pendingFocus.target.roomId === item.roomId &&
      pendingFocus.target.attentionId === item.id
    ) {
      focusPendingElement(ref.current)
      setPendingRoomFocus(null)
    }
  }, [pendingFocus, item.roomId, item.id])
  // A member asking the operator's yes, or a member's @ that arrived without a Room grant;
  // workflow approvals come from a workflow.
  const studioApproval =
    (item.category === 'approval_required' || !!item.approvedPlan) &&
    item.source.kind === 'event' &&
    item.id.startsWith(STUDIO_APPROVAL_ATTENTION_PREFIX)
  const mentionGrant =
    item.category === 'approval_required' && item.source.kind === 'event' && !studioApproval
  const quotaHeld =
    item.category === 'held' && item.source.kind === 'delivery' && item.id.startsWith('room-quota-')
  const [key, fallback] = item.approvedPlan
    ? (['agentStudio.roomV2.approvedPlan', '已批准的方案'] as const)
    : quotaHeld
      ? (['agentStudio.roomV2.reason.quota_exhausted', '额度已耗尽'] as const)
      : item.category === 'approval_required' && item.source.kind === 'workflow'
        ? (['agentStudio.roomV2.relatedWorkflowApproval', '相关智能体的工作流待审批'] as const)
        : studioApproval
          ? (['agentStudio.roomV2.studioApprovalTitle', '待你批准'] as const)
          : mentionGrant
            ? (['agentStudio.roomV2.mentionGrantTitle', '需要协作授权'] as const)
            : ATTENTION_LABELS[item.category]
  const [guidanceKey, guidanceFallback] = item.approvedPlan
    ? ([
        'agentStudio.roomV2.approvedPlanGuidance',
        '每条只用一次；可以撤销未使用的批准，已开始的调用仍由原回合结算。'
      ] as const)
    : quotaHeld
      ? ([
          'agentStudio.nativeQueue.block.quota_exhausted',
          '此账号额度已耗尽，消息保留在队列中，等待确认恢复。'
        ] as const)
      : studioApproval
        ? ([
            'agentStudio.roomV2.studioApprovalGuidance',
            '成员申请做一件花钱、对外发布或不可逆的事，内容见群里它的消息。你的决定会发给它并让它继续。'
          ] as const)
        : mentionGrant
          ? ([
              'agentStudio.roomV2.mentionGrantGuidance',
              '有成员在回复里 @ 了其他成员，但没有本群的协作授权。批准后授予它授权（最多来回 10 次），并立即发出这次 @。'
            ] as const)
          : ATTENTION_GUIDANCE[item.category]
  return (
    <div
      id={`room-attention-${item.id}`}
      ref={ref}
      tabIndex={-1}
      className="rounded border bg-muted/30 px-2.5 py-2"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{translate(key, fallback)}</p>
          <p className="mt-0.5 text-muted-foreground">{translate(guidanceKey, guidanceFallback)}</p>
          {item.source.kind === 'workflow' && onOpenWorkflowRun ? (
            <Button
              variant="link"
              size="xs"
              className="mt-1 h-auto px-0"
              onClick={() => onOpenWorkflowRun(item.source.id)}
            >
              {translate('agentStudio.roomV2.openRelatedWorkflow', '查看该工作流运行')}
            </Button>
          ) : null}
          {item.category === 'delivery_failed' && undelivered?.get(item.id) && onResend ? (
            <RoomUndeliveredMessageActions
              roomId={item.roomId}
              message={undelivered.get(item.id)!}
              agentName={agentName?.(undelivered.get(item.id)!.agentId) ?? ''}
              onResend={onResend}
              onResolved={() => onRecovered?.()}
            />
          ) : null}
          {studioApproval ? (
            <RoomStudioApprovalReview
              roomId={item.roomId}
              attentionId={item.id}
              detail={approvalDetail}
              connectorAgentId={connectorAgentId}
              planState={item.approvedPlan}
              proposalRuleException={proposalRuleException}
              onDecided={onRecovered}
            />
          ) : null}
          {mentionGrant ? (
            <RoomMentionGrantReview
              roomId={item.roomId}
              attentionId={item.id}
              onDecided={onRecovered}
            />
          ) : null}
          {quotaHeld ? (
            <RoomQuotaRecovery
              roomId={item.roomId}
              attentionId={item.id}
              agentName={agentName}
              onRecovered={onRecovered}
            />
          ) : null}
          {(item.category === 'human_required' ||
            (item.category === 'held' && item.id.startsWith('room-recovery-'))) &&
          (item.source.kind === 'delivery' || item.source.kind === 'wake') ? (
            <RoomRecoveryReview
              roomId={item.roomId}
              attentionId={item.id}
              onRecovered={onRecovered}
            />
          ) : null}
          <time className="mt-1 block text-[11px] text-muted-foreground" dateTime={item.updatedAt}>
            {new Intl.DateTimeFormat(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short'
            }).format(new Date(item.updatedAt))}
          </time>
          <details className="mt-1 text-[11px] text-muted-foreground">
            <summary className="w-fit cursor-pointer">
              {translate('agentStudio.roomV2.attentionTechnicalDetails', '技术详情')}
            </summary>
            <code className="mt-1 block break-all">
              {item.source.kind} · {item.source.id}
            </code>
          </details>
        </div>
      </div>
    </div>
  )
}

/**
 * What is waiting on the operator in this Room.
 *
 * Why the members are no longer listed here: a member's row is about what that Agent is doing right
 * now, which is live state and belongs with the rest of it in `RoomMemberStatusPanel`. A second
 * roster here would be two lists of the same Agents that can disagree, and it would spend the
 * details pane's narrow width printing each name twice. The workspace binding moved with the
 * members; a member leaving the Room is announced on the timeline by its own event.
 */
export function RoomFactsPanel({
  snapshot,
  standalone = false,
  onOpenWorkflowRun,
  onRecovered,
  agentName,
  onResend
}: Omit<UndeliveredHandlers, 'undelivered'> & {
  snapshot: RoomV2Snapshot
  standalone?: boolean
  onOpenWorkflowRun?: (runId: string) => void
  onRecovered?: () => void
}): React.JSX.Element {
  const attention = (snapshot.attentionItems ?? []).filter((item) => item.status === 'open')
  const [approvalReadFailed, setApprovalReadFailed] = useState(false)
  const [approvalEntries, setApprovalEntries] = useState<Map<string, StudioApprovalEntry>>(
    () => new Map()
  )
  const approvalKey = attention
    .filter(
      (item) =>
        item.category === 'approval_required' &&
        item.id.startsWith(STUDIO_APPROVAL_ATTENTION_PREFIX)
    )
    .map((item) => item.id)
    .sort()
    .join('|')
  const roomId = snapshot.room.id
  useEffect(() => {
    let active = true
    setApprovalEntries(new Map())
    setApprovalReadFailed(false)
    const list = window.api?.roomV2?.listApprovals
    if (approvalKey && list) {
      void list()
        .then((entries) => {
          if (active) {
            setApprovalEntries(
              new Map(
                entries
                  .filter((entry) => entry.roomId === roomId)
                  .map((entry) => [entry.attentionId, entry])
              )
            )
          }
        })
        .catch(() => {
          if (active) {
            setApprovalReadFailed(true)
          }
        })
    }
    return () => {
      active = false
    }
  }, [roomId, approvalKey])

  const undelivered = useRoomUndeliveredMessages(snapshot)
  return (
    <details
      open={standalone || undefined}
      className="shrink-0 border-b px-4 py-2 text-xs"
      data-room-attention-section
    >
      <summary className="cursor-pointer text-muted-foreground">
        {translate('agentStudio.roomV2.factsSummary', '待处理事项 · {{count}} 项', {
          count: attention.length
        })}
      </summary>
      <div
        className={
          standalone ? 'mt-2 space-y-2' : 'scrollbar-sleek mt-2 max-h-36 space-y-2 overflow-y-auto'
        }
      >
        {attention.length === 0 ? (
          <p className="text-muted-foreground">
            {translate('agentStudio.roomV2.noAttention', '暂无待处理事项')}
          </p>
        ) : (
          attention.map((item) => (
            <AttentionItem
              key={item.id}
              item={item}
              proposalRuleException={approvalEntries.get(item.id)?.proposalRuleException}
              approvalDetail={
                approvalEntries.get(item.id)?.body ??
                (approvalReadFailed && item.id.startsWith(STUDIO_APPROVAL_ATTENTION_PREFIX)
                  ? '审批详情读取失败，请到原群查看申请后再决定。'
                  : undefined)
              }
              connectorAgentId={
                approvalEntries.get(item.id)?.claudeAiConnectors
                  ? approvalEntries.get(item.id)?.requesterId
                  : undefined
              }
              onOpenWorkflowRun={onOpenWorkflowRun}
              onRecovered={onRecovered}
              undelivered={undelivered}
              agentName={agentName}
              onResend={onResend}
            />
          ))
        )}
      </div>
    </details>
  )
}
