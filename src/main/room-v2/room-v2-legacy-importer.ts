import { createHash } from 'node:crypto'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomMessageSchema, type RoomMessage } from '../../shared/room-types'
import type {
  RoomV2,
  RoomV2Delivery,
  RoomV2EventDraft,
  RoomV2ImportReceipt,
  RoomV2Member
} from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'

type ImportInput = Readonly<{
  messages: readonly RoomMessage[]
  agents: readonly ManagedAgentInstance[]
  importedAt: string
}>

export class RoomV2LegacyImporter {
  constructor(private readonly repository: RoomV2Repository) {}

  import(input: ImportInput): RoomV2ImportReceipt {
    const messages = uniqueSourceMessages(
      input.messages.map((message) => RoomMessageSchema.parse(message))
    )
    const agents = [...input.agents].toSorted((left, right) =>
      `${left.workspaceId}:${left.id}`.localeCompare(`${right.workspaceId}:${right.id}`)
    )
    const sourceHash = sha256(stableJson({ messages, agents }))
    const workspaceIds = new Set([
      ...messages.map((message) => message.workspaceId),
      ...agents.map((agent) => agent.workspaceId)
    ])
    const roomIdByWorkspace = new Map(
      [...workspaceIds].sort().map((workspaceId) => [workspaceId, legacyRoomId(workspaceId)])
    )
    const rooms = [...roomIdByWorkspace.entries()].map(([workspaceId, roomId]) =>
      importedRoom(roomId, workspaceId, input.importedAt)
    )
    const members = buildMembers(messages, agents, roomIdByWorkspace, input.importedAt)
    const events: RoomV2EventDraft[] = messages.map((message) => ({
      schemaVersion: 2,
      id: `legacy-event-${message.id}`,
      roomId: requiredRoomId(roomIdByWorkspace, message.workspaceId),
      idempotencyKey: `legacy-event-${message.idempotencyKey}`,
      type: 'message',
      actor:
        message.sender === 'operator'
          ? { kind: 'operator', id: 'operator' }
          : { kind: 'agent', id: message.sender.agentId },
      correlationId: message.correlationId ?? `legacy-correlation-${message.id}`,
      causationId: message.causationId,
      body: message.body,
      sourceRef: { kind: 'legacy_message', id: message.id },
      createdAt: message.createdAt
    }))
    const deliveriesByEventId = new Map<string, Omit<RoomV2Delivery, 'roomId'>[]>()
    for (const message of messages) {
      const eventId = `legacy-event-${message.id}`
      deliveriesByEventId.set(
        eventId,
        message.deliveries.map((delivery, index) => ({
          schemaVersion: 2,
          id: `legacy-delivery-${message.id}-${delivery.recipientAgentId}-${index + 1}`,
          eventId,
          agentId: delivery.recipientAgentId,
          attemptId: 'legacy-import-1',
          status: legacyDeliveryStatus(delivery.status),
          transport: delivery.transport,
          wakeId: delivery.wakeId,
          reason: delivery.reason,
          updatedAt: delivery.updatedAt
        }))
      )
    }
    return this.repository.importLegacy({
      sourceHash,
      importedAt: input.importedAt,
      rooms,
      members,
      events,
      deliveriesByEventId
    })
  }
}

function importedRoom(roomId: string, workspaceId: string, importedAt: string): RoomV2 {
  return {
    schemaVersion: 2,
    id: roomId,
    idempotencyKey: `legacy-room-${sha256(workspaceId)}`,
    kind: 'group',
    title: `Imported ${workspaceId}`,
    goal: 'Imported from the legacy workspace-derived Room projection',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'system', id: 'legacy-importer' },
    legacyWorkspaceId: workspaceId,
    createdAt: importedAt,
    updatedAt: importedAt
  }
}

function buildMembers(
  messages: readonly RoomMessage[],
  agents: readonly ManagedAgentInstance[],
  roomIdByWorkspace: ReadonlyMap<string, string>,
  importedAt: string
): RoomV2Member[] {
  const keys = new Map<string, { roomId: string; agentId: string }>()
  for (const agent of agents) {
    const roomId = requiredRoomId(roomIdByWorkspace, agent.workspaceId)
    keys.set(`${roomId}\0${agent.id}`, { roomId, agentId: agent.id })
  }
  for (const message of messages) {
    const roomId = requiredRoomId(roomIdByWorkspace, message.workspaceId)
    for (const agentId of message.recipientAgentIds) {
      keys.set(`${roomId}\0${agentId}`, { roomId, agentId })
    }
    if (message.sender !== 'operator') {
      keys.set(`${roomId}\0${message.sender.agentId}`, {
        roomId,
        agentId: message.sender.agentId
      })
    }
  }
  return [...keys.values()]
    .sort((a, b) => `${a.roomId}:${a.agentId}`.localeCompare(`${b.roomId}:${b.agentId}`))
    .map(({ roomId, agentId }) => ({
      schemaVersion: 2,
      roomId,
      agentId,
      role: 'member',
      status: 'active',
      joinedAt: importedAt
    }))
}

function uniqueSourceMessages(messages: readonly RoomMessage[]): RoomMessage[] {
  const seen = new Map<string, string>()
  const unique: RoomMessage[] = []
  for (const message of messages) {
    const encoded = stableJson(message)
    const previous = seen.get(message.id)
    if (previous && previous !== encoded) {
      throw new Error('room_legacy_source_identity_conflict')
    }
    if (!previous) {
      seen.set(message.id, encoded)
      unique.push(message)
    }
  }
  return unique.toSorted((left, right) =>
    `${left.workspaceId}:${left.createdAt}:${left.id}`.localeCompare(
      `${right.workspaceId}:${right.createdAt}:${right.id}`
    )
  )
}

function requiredRoomId(roomIds: ReadonlyMap<string, string>, workspaceId: string): string {
  const roomId = roomIds.get(workspaceId)
  if (!roomId) {
    throw new Error('room_legacy_workspace_missing')
  }
  return roomId
}

function legacyRoomId(workspaceId: string): string {
  return `room-legacy-${sha256(workspaceId).slice(0, 24)}`
}

function legacyDeliveryStatus(
  status: RoomMessage['deliveries'][number]['status']
): RoomV2Delivery['status'] {
  switch (status) {
    case 'pending':
      return 'pending'
    case 'delivered':
      return 'completed'
    case 'blocked':
      return 'held'
    case 'failed':
      return 'failed'
    case 'unknown':
      return 'unknown'
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export type LegacyRoomSource = Readonly<{
  messages: readonly RoomMessage[]
  agents: readonly ManagedAgentInstance[]
}>

/** One-time cutover; later Agent registry changes never reimport mutable legacy JSON. */
export function importInitialRoomLegacy(repository: RoomV2Repository, legacy: LegacyRoomSource) {
  const previous = repository.getLatestLegacyImportReceipt()
  return previous
    ? { ...previous, replayed: true }
    : new RoomV2LegacyImporter(repository).import({
        messages: legacy.messages,
        agents: legacy.agents,
        importedAt: new Date().toISOString()
      })
}
