import { MessageSquare, Users } from 'lucide-react'

import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type { RoomV2Overview } from '../../../../shared/room-v2-api-types'
import { PendingApprovalBadge } from '../native-chat/PendingApprovalBadge'
import { RoomAvatar } from './RoomAvatar'
import { formatRoomRecency } from './room-relative-time'

export type RoomListItemProps = Readonly<{
  overview: RoomV2Overview
  current: boolean
  onSelect: () => void
  /** A member's native request in this Room waits for the user. */
  awaitingApproval?: boolean
}>

/**
 * One row of the Room list, laid out the way a chat list is scanned rather than the way a
 * record is described.
 *
 * The difference from a plain row is what carries the glance: a coloured avatar fixed by the
 * room's id, the title, a one-line summary under it, and recency with an unread count to the
 * right. A reader looking for "where did something happen" reads the right column first; a
 * reader looking for "what is this room for" reads the summary. A flat row with a member count
 * answers neither.
 *
 * The summary prefers the room's goal because that is the field that says what the room is
 * for, and falls back to the member count when no goal is set — an empty subtitle would leave
 * the row looking broken.
 */
export default function RoomListItem({
  overview,
  current,
  onSelect,
  awaitingApproval = false
}: RoomListItemProps): React.JSX.Element {
  const { room, memberCount, unreadCount } = overview
  const summary =
    room.goal?.trim() || `${memberCount} ${translate('agentStudio.roomV2.membersShort', '成员')}`

  return (
    <button
      type="button"
      data-current={current ? 'true' : 'false'}
      data-room-list-item={room.id}
      data-awaiting-approval={awaitingApproval ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        current && 'bg-sidebar-accent'
      )}
      aria-label={`${room.title}，${summary}`}
    >
      <RoomAvatar id={room.id} name={room.title} icon={MessageSquare} className="mt-0.5" />

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{room.title}</span>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            {formatRoomRecency(room.updatedAt)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
            {summary}
          </span>
          {awaitingApproval ? <PendingApprovalBadge /> : null}
          {room.kind === 'group' ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground">
              <Users className="size-2.5" />
              {memberCount}
            </span>
          ) : null}
        </span>
      </span>

      {unreadCount > 0 ? (
        <span
          data-room-unread-count={unreadCount}
          className="mt-1 flex size-4.5 shrink-0 items-center justify-center rounded-full bg-destructive text-[10px] font-medium text-destructive-foreground"
        >
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      ) : null}
    </button>
  )
}
