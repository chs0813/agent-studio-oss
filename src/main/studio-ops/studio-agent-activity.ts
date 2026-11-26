import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { listRoomMemberActivity } from '../room-v2/room-v2-member-activity'
import type { StudioActivityRead } from './studio-activity-projection'

const priority: Record<StudioAgentActivity['state'], number> = {
  working: 5,
  attention: 4,
  queued: 3,
  unverifiable: 2,
  done: 1
}

/** The same Agent can have several live conversations; never let a later completion hide work. */
export function aggregateStudioAgentActivity(
  candidates: readonly StudioAgentActivity[]
): StudioAgentActivity[] {
  const result = new Map<string, StudioAgentActivity>()
  for (const activity of candidates) {
    const previous = result.get(activity.agentId)
    if (
      !previous ||
      priority[activity.state] > priority[previous.state] ||
      (priority[activity.state] === priority[previous.state] &&
        Date.parse(activity.since) > Date.parse(previous.since))
    ) {
      result.set(activity.agentId, activity)
    }
  }
  return [...result.values()].sort((left, right) => left.agentId.localeCompare(right.agentId))
}

export type StudioActivitySources = {
  rooms: Pick<
    RoomV2Repository,
    | 'listRooms'
    | 'listMembers'
    | 'listLatestMemberDeliveries'
    | 'getEventById'
    | 'findConversationRoom'
    | 'listAttentionItems'
  > | null
  agents: readonly ManagedAgentInstance[]
  queue: readonly StudioAgentActivity[]
  hooks: readonly AgentStatusIpcPayload[]
}

type Lazy<T> = T | (() => T)

export type StudioActivityLoad = {
  [Key in keyof StudioActivitySources]: Lazy<StudioActivitySources[Key]>
}

function isLoader<T>(value: Lazy<T>): value is () => T {
  return typeof value === 'function'
}

export function resolveActivitySource<T>(value: Lazy<T>): T {
  return isLoader(value) ? value() : value
}

/** `background` adds rows read fresh each time, outside the projection's cache. */
export function readStudioAgentActivity(
  input: StudioActivityLoad,
  read?: StudioActivityRead,
  background: readonly StudioAgentActivity[] = []
): StudioAgentActivity[] {
  const candidates = read
    ? read.projection.collect(input, read.reasons)
    : readStudioAgentActivityCandidates({
        rooms: resolveActivitySource(input.rooms),
        agents: resolveActivitySource(input.agents),
        queue: resolveActivitySource(input.queue),
        hooks: resolveActivitySource(input.hooks)
      })
  return aggregateStudioAgentActivity([...candidates, ...background])
}

/** Dashboard blockers retain separate conversations even when another conversation is working. */
export function readStudioAgentActivityCandidates(
  input: StudioActivitySources
): StudioAgentActivity[] {
  const candidates: StudioAgentActivity[] = []
  const registered = new Set(input.agents.map((agent) => agent.id))
  for (const room of input.rooms?.listRooms() ?? []) {
    if (room.status !== 'active' || !input.rooms) {
      continue
    }
    const members = new Set(
      input.rooms
        .listMembers(room.id)
        .filter((member) => member.status === 'active')
        .map((member) => member.agentId)
    )
    for (const activity of listRoomMemberActivity(
      input.rooms,
      room.id,
      input.rooms.listAttentionItems(room.id)
    )) {
      if (members.has(activity.agentId) && registered.has(activity.agentId)) {
        candidates.push({
          ...activity,
          where: { kind: 'room', roomId: room.id, title: room.title }
        })
      }
    }
  }
  for (const activity of input.queue) {
    if (!registered.has(activity.agentId) || activity.where.kind !== 'session') {
      continue
    }
    const binding = activity.where.binding
    const room = input.rooms?.findConversationRoom(
      binding.agent,
      activity.agentId,
      binding.sessionId
    )
    // A queued Room turn is not executing merely because its delivery has been accepted.
    if (room) {
      const index = candidates.findIndex(
        (candidate) =>
          candidate.agentId === activity.agentId &&
          candidate.where.kind === 'room' &&
          candidate.where.roomId === room.roomId
      )
      const local = candidates[index]
      if (local && activity.state !== 'done') {
        candidates[index] = {
          ...activity,
          where: local.where,
          ...(local.attentionId ? { attentionId: local.attentionId } : {})
        }
      }
      // Left/archived Room scopes must not reappear as private chats.
      continue
    }
    candidates.push(activity)
  }
  for (const row of input.hooks) {
    if (row.providerSessionOnly || !row.tabId || !row.worktreeId) {
      continue
    }
    const matches = input.agents.filter(
      (agent) =>
        agent.tabId === row.tabId &&
        agent.workspaceId === row.worktreeId &&
        agent.system === row.agentType
    )
    const agent = matches.length === 1 ? matches[0] : undefined
    if (!agent) {
      continue
    }
    const since = row.stateStartedAt
    if (!Number.isFinite(since)) {
      continue
    }
    candidates.push({
      agentId: agent.id,
      ...(row.model ? { model: row.model } : {}),
      state: row.restoredUnconfirmed
        ? 'unverifiable'
        : row.state === 'working'
          ? 'working'
          : row.state === 'done'
            ? 'done'
            : 'attention',
      since: new Date(since).toISOString(),
      ...(!row.restoredUnconfirmed && Number.isFinite(row.evidenceObservedAt)
        ? { lastActivityAt: new Date(row.evidenceObservedAt!).toISOString() }
        : {}),
      ...(row.restoredUnconfirmed ? { reasonCode: 'restored_unconfirmed' } : {}),
      where: {
        kind: 'terminal',
        title: '',
        connectionId: row.connectionId,
        tabId: row.tabId,
        worktreeId: row.worktreeId,
        paneKey: row.paneKey
      }
    })
  }
  return candidates
}
