import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Member } from '../../../../shared/room-v2-types'
import { findMentionQuery } from '../pull-request-page/mentions/query'
import { managedAgentNameKey as nameKey } from '../../../../shared/managed-agent-name'

export type RoomMentionOption = { agentId: string; name: string; system: string }
export type RoomSelectedMention = {
  agentId: string
  start: number
  text: string
  agentIds?: readonly string[]
}

export function roomMentionOptions(
  members: readonly RoomV2Member[],
  agents: ReadonlyMap<string, ManagedAgentInstance>
): RoomMentionOption[] {
  const counts = new Map<string, number>()
  for (const agent of agents.values()) {
    const key = nameKey(agent.displayName)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const activeIds = new Set(
    members.filter((member) => member.status === 'active').map((m) => m.agentId)
  )
  return [...agents.values()].flatMap((agent) => {
    const name = agent.displayName.trim()
    return activeIds.has(agent.id) &&
      name &&
      counts.get(nameKey(name)) === 1 &&
      !/[@\r\n`\\<>]/.test(name)
      ? [{ agentId: agent.id, name, system: agent.system }]
      : []
  })
}

function isProsePosition(value: string, position: number): boolean {
  const lines = value.slice(0, position).split('\n')
  let fence: string | null = null
  for (const line of lines.slice(0, -1)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker && !fence) {
      fence = marker
    } else if (marker && fence && marker[0] === fence[0] && marker.length >= fence.length) {
      fence = null
    }
  }
  const line = lines.at(-1) ?? ''
  if (
    fence ||
    /^\s*>/.test(line) ||
    /^(?: {4}|\t)/.test(line) ||
    /^ {0,3}(`{3,}|~{3,})/.test(line)
  ) {
    return false
  }
  let inline: string | null = null
  for (const marker of line.matchAll(/`+/g)) {
    inline = inline === marker[0] ? null : (inline ?? marker[0])
  }
  return inline === null && !line.endsWith('\\')
}

export function roomMentionQuery(value: string, caret: number) {
  const query = findMentionQuery(value, caret, true)
  return query && isProsePosition(value, query.atIndex) ? query : null
}

export function filterRoomMentionOptions(options: readonly RoomMentionOption[], query: string) {
  const needle = nameKey(query)
  return options.filter((option) => nameKey(option.name).includes(needle)).slice(0, 20)
}

export function roomMentionPresent(value: string, mention: RoomSelectedMention): boolean {
  const end = mention.start + mention.text.length
  return (
    value.slice(mention.start, end) === mention.text &&
    !/[\p{L}\p{N}_-]/u.test(value[end] ?? '') &&
    isProsePosition(value, mention.start)
  )
}

export function updateRoomMention(
  previous: string,
  next: string,
  mention: RoomSelectedMention | null
): RoomSelectedMention | null {
  if (!mention || !roomMentionPresent(previous, mention)) {
    return null
  }
  let prefix = 0
  while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix]) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < previous.length - prefix &&
    suffix < next.length - prefix &&
    previous[previous.length - suffix - 1] === next[next.length - suffix - 1]
  ) {
    suffix += 1
  }
  const end = mention.start + mention.text.length
  const changedEnd = previous.length - suffix
  const updated =
    changedEnd <= mention.start
      ? { ...mention, start: mention.start + next.length - previous.length }
      : prefix >= end
        ? mention
        : null
  return updated && roomMentionPresent(next, updated) ? updated : null
}
