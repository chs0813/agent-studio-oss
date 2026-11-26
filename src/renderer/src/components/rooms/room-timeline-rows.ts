import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { isRoomPassReply } from '../../../../shared/room-v2-mention-text'
import { DECISION_MEMO_APPROVED_PREFIX } from '../../../../shared/studio-decision-memo'

/**
 * The timeline is read the way a chat is read, so it is grouped before it is rendered.
 *
 * Why this is a separate pure step rather than something the row component decides: grouping
 * depends on the neighbours on both sides, and a virtualized list renders rows in isolation. A
 * row that asked "is the previous event also from this sender?" would have to look outside its
 * own props, which the virtualizer deliberately does not give it. Grouping the whole slice once
 * keeps the decision in one place and keeps each row a function of its own props.
 *
 * The rules, and why each one exists:
 *
 * - Consecutive messages from one actor are one group. Agents emit multi-part output where people
 *   emit separate remarks, so repeating the sender name and timestamp on every line is noise.
 * - Any event that is not a message closes the group. A membership change or a room lifecycle
 *   notice is a fact about the room, not part of anybody's turn.
 * - A gap longer than `GROUP_GAP_MS` closes the group even for the same actor. The stored events
 *   carry no run identifier, so elapsed time is the only honest proxy for "this is a new turn",
 *   and without it one group's timestamp would claim two turns happened at the same moment.
 * - A calendar-date change closes the group, because a date separator is inserted there and a
 *   group must not span the separator it sits under.
 */

/** Elapsed time after which two messages from one actor are treated as separate turns. */
export const GROUP_GAP_MS = 5 * 60_000

export type RoomTimelineSenderKind = RoomV2Event['actor']['kind']

export type RoomTimelineRow =
  /** A local-calendar-date separator. `dateKey` is `YYYY-MM-DD` in the reader's own timezone. */
  | Readonly<{ kind: 'date'; key: string; dateKey: string }>
  /** A non-message event: membership, room lifecycle, or any future event type. */
  | Readonly<{ kind: 'system'; key: string; event: RoomV2Event }>
  /** One uninterrupted run of messages from a single actor, always at least one event. */
  | Readonly<{
      kind: 'group'
      key: string
      senderKind: RoomTimelineSenderKind
      senderId: string
      events: readonly RoomV2Event[]
    }>

/**
 * Local calendar day for an event, as `YYYY-MM-DD`.
 *
 * Why not `toISOString().slice(0, 10)`: that answers in UTC, so a message sent at 07:00 in UTC+8
 * would be filed under the previous day and the separator would contradict the timestamp printed
 * next to it.
 */
export function localDateKey(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) {
    return ''
  }
  const month = `${at.getMonth() + 1}`.padStart(2, '0')
  const day = `${at.getDate()}`.padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}

/** The sender shown for a message Studio routed on someone's behalf, or null for a real sender. */
function routedBy(event: RoomV2Event): 'studio-ticket' | 'studio-proposal' | null {
  const kind = event.sourceRef?.kind
  return kind === 'ticket' ? 'studio-ticket' : kind === 'proposal' ? 'studio-proposal' : null
}

function continuesGroup(previous: RoomV2Event, next: RoomV2Event): boolean {
  if (previous.type !== 'message' || next.type !== 'message') {
    return false
  }
  if (
    previous.actor.kind !== next.actor.kind ||
    previous.actor.id !== next.actor.id ||
    routedBy(previous) !== routedBy(next)
  ) {
    return false
  }
  if (localDateKey(previous.createdAt) !== localDateKey(next.createdAt)) {
    return false
  }
  const elapsed = Date.parse(next.createdAt) - Date.parse(previous.createdAt)
  return !Number.isFinite(elapsed) || elapsed <= GROUP_GAP_MS
}

/**
 * Flatten a timeline slice into date separators, system rows and message groups.
 *
 * `events` must be in ascending sequence order, which is what the timeline cache already
 * guarantees. Grouping only ever looks backwards, so a re-sorted input would silently produce
 * different groups rather than an error.
 */
export function buildRoomTimelineRows(events: readonly RoomV2Event[]): RoomTimelineRow[] {
  const rows: RoomTimelineRow[] = []
  let openGroupIndex = -1
  let openDateKey: string | null = null
  const shown = new Map<string, RoomV2Event>()

  for (const event of events) {
    // A member's reply that @-names another member is also recorded as the request delivered to
    // that member, with the same sender and text. The reply is already shown; showing the
    // request too would print the question twice.
    const cause = event.causationId ? shown.get(event.causationId) : undefined
    if (
      event.agentExchange?.phase === 'request' &&
      cause?.actor.id === event.actor.id &&
      cause.body === event.body
    ) {
      continue
    }
    if (!isRoomTimelineEventShown(event)) {
      continue
    }
    shown.set(event.id, event)
    // (pass) is a receipt, not a message: the receipt line under the message shows it.
    if (event.type === 'message' && event.actor.kind === 'agent' && isRoomPassReply(event.body)) {
      continue
    }
    const dateKey = localDateKey(event.createdAt)
    if (dateKey && dateKey !== openDateKey) {
      rows.push({ kind: 'date', key: `date:${dateKey}`, dateKey })
      openDateKey = dateKey
      openGroupIndex = -1
    }

    // A discussion round or memo request Studio opened is a marker, not something the user wrote.
    if (event.type !== 'message' || event.sourceRef?.kind.startsWith('discussion_')) {
      rows.push({ kind: 'system', key: `system:${event.id}`, event })
      openGroupIndex = -1
      continue
    }

    const openGroup = openGroupIndex < 0 ? undefined : rows[openGroupIndex]
    const previous = openGroup?.kind === 'group' ? openGroup.events.at(-1) : undefined
    if (openGroup?.kind === 'group' && previous && continuesGroup(previous, event)) {
      rows[openGroupIndex] = { ...openGroup, events: [...openGroup.events, event] }
      continue
    }

    // A ticket or proposal Studio routed is not the operator speaking; it reads as Studio's own.
    const routed = routedBy(event)
    rows.push({
      kind: 'group',
      key: `group:${event.id}`,
      senderKind: routed ? 'system' : event.actor.kind,
      senderId: routed ?? event.actor.id,
      events: [event]
    })
    openGroupIndex = rows.length - 1
  }

  return rows
}

const SHOWN_ROOM_MARKERS = new Set([
  'room.created',
  'room.archived',
  'room.stopped',
  'room.moderator.set',
  'room.moderator.cleared',
  'room.member.conversation_renewed'
])

/**
 * What the group sees. An approval decision is addressed to its requester only and reaches them
 * by delivery; approval cards live in the approval inbox; room edits and the owners' execution
 * notes are records, not conversation. None of these wake members either way.
 */
export function isRoomTimelineEventShown(event: RoomV2Event): boolean {
  if (event.type === 'message') {
    return event.sourceRef?.kind !== 'approval'
  }
  if (event.type === 'member_added' || event.type === 'member_removed') {
    return true
  }
  const body = event.body ?? ''
  return (
    !!event.sourceRef?.kind.startsWith('discussion_') ||
    SHOWN_ROOM_MARKERS.has(body) ||
    body.startsWith('room.discussion.ended:') ||
    body.startsWith(DECISION_MEMO_APPROVED_PREFIX)
  )
}
