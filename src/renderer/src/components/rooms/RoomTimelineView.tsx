import { RoomApprovalPlanDetails } from './RoomApprovalPlanDetails'
import { RoomClaudeAiConnectorEvent } from './RoomClaudeAiConnectorEvent'
import { roomDiscussionMessages } from './room-discussion-messages'
import { roomDiscussionLabel } from './room-discussion-label'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Bot, User } from 'lucide-react'

import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import type { AgentStateVisualStatus } from '@/lib/agent-status'
import { Button } from '@/components/ui/button'
import { CommentMarkdownAsync } from '@/components/sidebar/comment-markdown-lazy'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import { RoomAvatar } from './RoomAvatar'
import { RoomMessageReceipts } from './RoomMessageReceipts'
import { useRoomMessageReceipts } from './use-room-message-receipts'
import type { RoomV2MessageReceipt } from '../../../../shared/room-v2-api-types'
import {
  buildRoomTimelineRows,
  type RoomTimelineRow,
  type RoomTimelineSenderKind
} from './room-timeline-rows'
import { formatRoomDateSeparator, formatRoomMessageTime } from './room-relative-time'
import { roomAgentName } from './room-agent-name'
import { DECISION_MEMO_APPROVED_PREFIX } from '../../../../shared/studio-decision-memo'
import * as memoViews from '../../../../shared/room-decision-memos'
import { RoomDecisionMemoCard } from './RoomDecisionMemoCard'
import { RoomMemberSessionControls } from './RoomMemberSessionControls'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/**
 * The Room conversation, laid out to be read rather than to be complete.
 *
 * Why the grouping and the date separators exist: a Room is read the way a chat is read, so the
 * reader's question is "who said what, in what order, and what changed since I last looked".
 * A flat one-row-per-event list answers none of those well — it repeats the sender on every line
 * and gives no purchase on where one day ends and the next begins.
 *
 * Why an Agent's state is shown on its avatar rather than in the timeline: the work happens in the
 * Agent's workspace, and Room is only told that it started and that it finished. The state here is
 * therefore a single current value per member, correct on every turn that member takes — not a
 * progress log. Anything finer would be inventing evidence the host never reported.
 */
export function RoomTimelineView({
  events,
  loading,
  onLoadOlder,
  agentById,
  statusByAgentId
}: {
  events: readonly RoomV2Event[]
  loading: boolean
  onLoadOlder: () => Promise<void>
  agentById?: ReadonlyMap<string, Pick<ManagedAgentInstance, 'displayName'>>
  /** Current state per Agent id; a missing entry means no report, and renders nothing. */
  statusByAgentId?: ReadonlyMap<string, AgentStateVisualStatus>
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const followingRef = useRef(true)
  const previousLatestRef = useRef<string | null>(null)
  const olderAnchorRef = useRef<string | null>(null)
  const rows = useMemo(() => buildRoomTimelineRows(events), [events])
  const receipts = useRoomMessageReceipts(events)
  const memos = useMemo(() => memoViews.roomDecisionMemos(events), [events])
  const discussionBodies = useMemo(() => roomDiscussionMessages(events), [events])
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 72,
    overscan: 8,
    getItemKey: (index) => rows[index]?.key ?? index
  })

  const firstId = events[0]?.id
  const latestId = events.at(-1)?.id
  useLayoutEffect(() => {
    const anchor = olderAnchorRef.current
    if (anchor) {
      const index = rowIndexForEvent(rows, anchor)
      if (index !== -1) {
        virtualizer.scrollToIndex(index, { align: 'start' })
      }
      olderAnchorRef.current = null
    } else if (latestId && latestId !== previousLatestRef.current && followingRef.current) {
      virtualizer.scrollToIndex(rows.length - 1, { align: 'end' })
    }
    previousLatestRef.current = latestId ?? null
  }, [rows, firstId, latestId, virtualizer])

  const loadOlder = async (): Promise<void> => {
    const scrollTop = scrollRef.current?.scrollTop ?? 0
    const visible = virtualizer.getVirtualItems().find((item) => item.start + item.size > scrollTop)
    olderAnchorRef.current = firstEventIdFrom(rows, visible?.index ?? 0)
    await onLoadOlder()
  }

  if (events.length === 0 && loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
        {translate('agentStudio.roomV2.loadingTimeline', '正在加载 Room 历史…')}
      </div>
    )
  }

  if (events.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <p className="text-sm font-medium">
          {translate('agentStudio.roomV2.emptyTimeline', '这个 Room 还没有消息')}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {translate('agentStudio.roomV2.emptyTimelineHint', '发送第一条消息开始协作。')}
        </p>
      </div>
    )
  }

  return (
    <div
      ref={scrollRef}
      onScroll={(event) => {
        const node = event.currentTarget
        followingRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100
      }}
      className="scrollbar-sleek flex-1 overflow-y-auto px-4 py-3"
      data-room-v2-timeline
    >
      {events[0]?.sequence > 1 ? (
        <div className="flex justify-center pb-2">
          <Button variant="ghost" size="xs" onClick={() => void loadOlder()} disabled={loading}>
            {loading
              ? translate('agentStudio.roomV2.loadingOlder', '加载中…')
              : translate('agentStudio.roomV2.loadOlder', '加载更早消息')}
          </Button>
        </div>
      ) : null}
      {/* Why the list role sits on the positioning box rather than the scroll container: the
          "load earlier" button is a sibling of the rows, and a list whose children are not all
          list items is worse for assistive tech than no list at all. */}
      <div role="list" className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const row = rows[virtualRow.index]
          if (!row) {
            return null
          }
          return (
            <div
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className="absolute left-0 top-0 w-full"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <TimelineRowView
                row={row}
                agentById={agentById}
                statusByAgentId={statusByAgentId}
                receipts={receipts}
                memos={memos}
                discussionBodies={discussionBodies}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TimelineRowView({
  row,
  agentById,
  statusByAgentId,
  receipts,
  memos,
  discussionBodies
}: {
  receipts?: Readonly<Record<string, RoomV2MessageReceipt[]>>
  memos?: ReadonlyMap<string, memoViews.RoomDecisionMemoView>
  discussionBodies?: ReadonlyMap<string, string>
  row: RoomTimelineRow
  agentById?: ReadonlyMap<string, Pick<ManagedAgentInstance, 'displayName'>>
  statusByAgentId?: ReadonlyMap<string, AgentStateVisualStatus>
}): React.JSX.Element | null {
  if (row.kind === 'date') {
    return (
      <div className="flex items-center gap-3 px-1 py-3">
        <span className="h-px flex-1 bg-border" />
        <span
          data-room-date-separator={row.dateKey}
          className="shrink-0 text-[10px] font-medium text-muted-foreground"
        >
          {formatRoomDateSeparator(row.dateKey)}
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>
    )
  }

  if (row.kind === 'system') {
    return (
      <div role="listitem" className="flex justify-center px-1 py-1.5">
        <span
          data-room-system-event={row.event.type}
          className="rounded-full bg-muted/60 px-2.5 py-0.5 text-[10px] text-muted-foreground"
        >
          {systemEventLabel(row.event, agentById)}
        </span>
      </div>
    )
  }

  const isOperator = row.senderKind === 'operator'
  const first = row.events[0]
  if (!first) {
    return null
  }
  const senderLabel = senderLabelFor(row.senderKind, row.senderId, agentById)
  return (
    <div
      role="listitem"
      data-room-message-group={row.key}
      className={cn('flex gap-2.5 px-1 py-1.5', isOperator && 'flex-row-reverse')}
    >
      {row.senderKind === 'agent' ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="mt-5 self-start rounded"
              aria-label={translate('agentStudio.roomV2.memberSessionOpen', '模型与权限')}
              data-room-avatar-settings={row.senderId}
            >
              <RoomAvatar
                id={row.senderId}
                name={senderLabel}
                size="sm"
                icon={Bot}
                status={statusByAgentId?.get(row.senderId)}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 grid gap-2">
            <p className="text-sm font-medium">{senderLabel}</p>
            <RoomMemberSessionControls
              roomId={first.roomId}
              agentId={row.senderId}
              isWorking={statusByAgentId?.get(row.senderId) === 'working'}
            />
          </PopoverContent>
        </Popover>
      ) : (
        <RoomAvatar
          id={row.senderId}
          name={senderLabel}
          size="sm"
          icon={isOperator ? User : Bot}
          status={statusByAgentId?.get(row.senderId)}
          // Aligns the square with the first bubble rather than with the name above it.
          className="mt-5"
        />
      )}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-1',
          isOperator ? 'items-end' : 'items-start'
        )}
      >
        <div className={cn('flex items-baseline gap-2 px-1', isOperator && 'flex-row-reverse')}>
          <span data-room-message-sender className="text-[11px] font-medium text-muted-foreground">
            {senderLabel}
          </span>
          <time dateTime={first.createdAt} className="text-[10px] text-muted-foreground">
            {formatRoomMessageTime(first.createdAt)}
          </time>
        </div>
        {row.events.map((event) => {
          const memo = memos?.get(event.id)
          return (
            <div
              key={event.id}
              className={cn('flex min-w-0 max-w-[78%] flex-col gap-0.5', isOperator && 'items-end')}
            >
              <div
                className={cn(
                  'min-w-0 break-words rounded-lg px-3 py-2 text-sm',
                  isOperator
                    ? 'bg-secondary text-secondary-foreground'
                    : 'border bg-card text-card-foreground'
                )}
              >
                {event.claudeAiConnectorsRequest || event.claudeAiConnectorsGrant ? (
                  <RoomClaudeAiConnectorEvent event={event} />
                ) : isOperator ? (
                  // The operator's words are shown as typed; only agent replies are Markdown.
                  <p data-room-operator-text className="whitespace-pre-wrap">
                    {event.body ?? ''}
                  </p>
                ) : memo ? (
                  <RoomDecisionMemoCard
                    roomId={event.roomId}
                    eventId={event.id}
                    body={event.body ?? ''}
                    view={memo}
                  />
                ) : discussionBodies?.has(event.id) ? (
                  <p className="whitespace-pre-wrap">{discussionBodies.get(event.id)}</p>
                ) : (
                  <CommentMarkdownAsync
                    content={event.body ?? ''}
                    fallbackClassName="whitespace-pre-wrap"
                  />
                )}
                <RoomApprovalPlanDetails event={event} />
              </div>
              <RoomMessageReceipts receipts={receipts?.[event.id]} agentById={agentById} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** The first event id a row stands for, used to hold the reading position while older pages load. */
function firstEventIdOf(row: RoomTimelineRow | undefined): string | null {
  if (!row) {
    return null
  }
  if (row.kind === 'group') {
    return row.events[0]?.id ?? null
  }
  if (row.kind === 'system') {
    return row.event.id
  }
  return null
}

/**
 * The first event id at or after `startIndex`.
 *
 * Why it scans forward instead of reading one row: the row at the top of the viewport is often a
 * date separator, which carries no event of its own. Anchoring on that row would resolve to
 * nothing and the reader would be dropped at the bottom of the room when the older page arrived.
 */
function firstEventIdFrom(rows: readonly RoomTimelineRow[], startIndex: number): string | null {
  for (let index = Math.max(0, startIndex); index < rows.length; index += 1) {
    const id = firstEventIdOf(rows[index])
    if (id) {
      return id
    }
  }
  return null
}

function rowIndexForEvent(rows: readonly RoomTimelineRow[], eventId: string): number {
  return rows.findIndex((row) => {
    if (row.kind === 'group') {
      return row.events.some((event) => event.id === eventId)
    }
    return row.kind === 'system' && row.event.id === eventId
  })
}

function senderLabelFor(
  senderKind: RoomTimelineSenderKind,
  senderId: string,
  agentById?: ReadonlyMap<string, Pick<ManagedAgentInstance, 'displayName'>>
): string {
  if (senderKind === 'operator') {
    return translate('agentStudio.roomV2.senderMe', '我')
  }
  if (senderKind === 'agent') {
    return roomAgentName(agentById, senderId)
  }
  return senderId === 'studio-ticket'
    ? translate('agentStudio.roomV2.senderTicket', '工单')
    : senderId === 'studio-proposal'
      ? translate('agentStudio.roomV2.senderProposal', '商机提案')
      : translate('agentStudio.roomV2.senderSystem', '系统')
}

function systemEventLabel(
  event: RoomV2Event,
  agentById?: ReadonlyMap<string, Pick<ManagedAgentInstance, 'displayName'>>
): string {
  if (event.type === 'member_added') {
    return translate('agentStudio.roomV2.memberAdded', '成员已加入：{{agentId}}', {
      agentId: roomAgentName(agentById, event.subjectAgentId ?? '')
    })
  }
  if (event.type === 'member_removed') {
    return translate('agentStudio.roomV2.memberRemoved', '成员已移出：{{agentId}}', {
      agentId: roomAgentName(agentById, event.subjectAgentId ?? '')
    })
  }
  const discussionLabel = roomDiscussionLabel(
    event,
    roomAgentName(agentById, event.targetAgentIds?.[0] ?? '')
  )
  if (discussionLabel) {
    return discussionLabel
  }
  if (event.body?.startsWith(DECISION_MEMO_APPROVED_PREFIX)) {
    return event.actor.kind === 'operator'
      ? translate('agentStudio.roomV2.memoApprovedEvent', '已批准决策纪要')
      : event.discussionDecision
        ? translate('agentStudio.roomV2.memoSuperiorApproved', '上一级已批准')
        : translate(
            'agentStudio.roomV2.memoSelfApprovedEvent',
            '智囊团已自行批准决策纪要，工单已派出'
          )
  }
  if (event.body === 'room.moderator.set') {
    return translate('agentStudio.roomV2.moderatorSet', '{{agentId}} 成为主持人', {
      agentId: roomAgentName(agentById, event.subjectAgentId ?? '')
    })
  }
  if (event.body === 'room.moderator.cleared') {
    return translate('agentStudio.roomV2.moderatorCleared', '已取消主持人')
  }
  if (event.body === 'room.member.conversation_renewed') {
    return translate('agentStudio.roomV2.memberConversationRenewed', '已为 {{agentId}} 换新会话', {
      agentId: roomAgentName(agentById, event.subjectAgentId ?? '')
    })
  }
  if (event.body === 'room.stopped') {
    return translate('agentStudio.roomV2.stopped', '已停止')
  }
  return event.body === 'room.created'
    ? translate('agentStudio.roomV2.roomCreated', 'Room 已创建')
    : event.body === 'room.archived'
      ? translate('agentStudio.roomV2.roomArchived', 'Room 已归档')
      : translate('agentStudio.roomV2.roomUpdated', 'Room 信息已更新')
}
