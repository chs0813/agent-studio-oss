import type { RoomV2Event } from '../../shared/room-v2-types'
import { isStudioOpened } from './room-v2-room-halt'

export const ROOM_CONTEXT_MESSAGE_LIMIT = 24
export const ROOM_CONTEXT_TEXT_LIMIT = 1_500

export type RoomAgentNameResolver = (agentId: string) => string | null
/** Whom a recipient may address with `@`: other members' names (empty when it may not ask),
 *  and whether `@所有人` is allowed in this Room. */
export type RoomPeers = { names: readonly string[]; mentionAll: boolean }
/** What a recipient is told around a Room message: whom it may @, and the Room messages it has
 *  not seen since its previous turn (oldest first, already rendered as `name: text` lines). */
export type RoomTurnContext = RoomPeers & {
  unseen: readonly string[]
  /** Other members the operator sent the same message to; each answers it on its own. */
  alsoAsked?: readonly string[]
  /** Set in a discussion-mode Room: the other members, who all receive every message. */
  discussionMembers?: readonly string[]
}
export type RoomPeerNameResolver = (event: RoomV2Event, agentId: string) => RoomTurnContext

/**
 * The text a Room event becomes in the recipient's native turn. Agent-to-Agent traffic names
 * its sender: without it an answer reads as if the operator typed it. Delivery and recovery
 * must both use this so a turn can be proven against exactly what was sent.
 */
export function roomNativeTurnText(
  event: RoomV2Event,
  describeAgent?: RoomAgentNameResolver,
  peers: RoomTurnContext = { names: [], mentionAll: false, unseen: [] }
) {
  const body = event.body ?? ''
  // Members ask each other by writing `@name` in a reply; Studio delivers it to that member.
  const everyone = peers.mentionAll ? '需要所有成员都看到或回答时写 @所有人；' : ''
  const roster = peers.names.length
    ? `${[
        `[Room 成员：${peers.names.map((name) => `@${name}`).join('、')}。`,
        `@ 表示让对方看到并请他回应：需要某位成员看到或回答时写 @名字，需要多人时同时 @ 多位；${everyone}`,
        '只写你自己的内容，不要替别人回答或编造别人的回复。',
        '回答别人的提问时，你的回复会自动送回提问的人，可以 @ 对方让群里看清是回给谁，但不是必须；',
        '不需要别人看到时不要 @。只是提到某位成员而不需要他看到时，写名字但不要加 @。',
        // Why: members otherwise answer in their own default language (often English).
        '用你的用户在这个 Room 里使用的语言回复：用户写中文就用中文]'
      ].join('')}\n`
    : ''
  // A member @-ed by another member may stay silent; (pass) is recorded as received, shown as
  // such and never relayed. The operator's own messages always get an answer.
  const pass =
    event.actor.kind === 'agent' && peers.names.length
      ? '[如果这条消息只是让你知道、你没有需要补充的内容，只回复 (pass)]\n'
      : ''
  const unseen = peers.unseen.length
    ? `[你上次回复之后 Room 里的其他消息（按时间先后）]\n${peers.unseen.join('\n')}\n[以上为背景；下面是发给你的消息]\n`
    : ''
  const alsoAsked = peers.alsoAsked?.length
    ? `[你的用户把这条消息同时发给了${peers.alsoAsked.join('、')}，他们会各自回答；直接回答你自己的部分，不要 @ 他们重复或转述这个问题]\n`
    : ''
  // A Studio-opened round, memo request or ticket explains itself in its body; the operator's
  // own message opens round 1.
  const discussion =
    peers.discussionMembers && !isStudioOpened(event)
      ? `\n\n[讨论模式${peers.discussionMembers.length ? `，成员还有${peers.discussionMembers.join('、')}` : ''}：第 1 轮请独立评估并给出你的建议，只写你自己的观点，不引用同轮其他成员意见；所有人回复后由主持人整理待决事项]`
      : ''
  if (event.actor.kind !== 'agent' || !event.agentExchange) {
    // The discussion note follows the question: weaker models tend to repeat a leading note
    // instead of answering what comes after it.
    return `${roster}${alsoAsked}${unseen}${pass}${body}${discussion}`
  }
  const name = describeAgent?.(event.actor.id)
  const sender = name ? `「${name}」（${event.actor.id}）` : `（${event.actor.id}）`
  return event.agentExchange.phase === 'request'
    ? `${roster}${unseen}${pass}[Room 成员${sender}向你提问；直接回答即可，你的最终回复会送回给对方]\n${body}`
    : `${roster}${unseen}${pass}[Room 成员${sender}回复了你先前的提问]\n${body}`
}
