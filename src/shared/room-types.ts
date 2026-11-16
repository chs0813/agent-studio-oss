import { z } from 'zod'
import type { ManagedAgentInstance, ManagedAgentSystem } from './managed-agent-types'

/**
 * Room membership is projected from Studio-owned Agent identities. Messages
 * are a separate bounded Studio ledger; native transcripts stay provider-owned.
 */

const boundedId = z.string().trim().min(1).max(200)
const boundedContent = z.string().trim().min(1).max(12_000)
const boundedReason = z.string().trim().min(1).max(240)

export const RoomDeliveryStatusSchema = z.enum([
  'pending',
  'delivered',
  'blocked',
  'failed',
  'unknown'
])
export type RoomDeliveryStatus = z.infer<typeof RoomDeliveryStatusSchema>

export const RoomDeliveryTransportSchema = z.enum(['native_session', 'terminal'])
export type RoomDeliveryTransport = z.infer<typeof RoomDeliveryTransportSchema>

export const RoomMessageDeliverySchema = z
  .object({
    recipientAgentId: boundedId,
    status: RoomDeliveryStatusSchema,
    /** The concrete Studio transport that accepted this delivery attempt. */
    transport: RoomDeliveryTransportSchema.optional(),
    terminalHandle: boundedId.optional(),
    wakeId: boundedId.optional(),
    wakeState: z
      .enum([
        'requested',
        'accepted',
        'coalesced',
        'starting',
        'running',
        'completed',
        'failed',
        'rejected',
        'expired',
        'cancelled',
        'unknown'
      ])
      .optional(),
    reason: boundedReason.optional(),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()
export type RoomMessageDelivery = z.infer<typeof RoomMessageDeliverySchema>

/**
 * `sender` is `'operator'` or an Agent identity that posted through a
 * Studio-granted send authorization. Agent-originated messages are only
 * accepted when the Room service holds a matching grant policy decision;
 * the ledger alone never authorizes a sender.
 */
export const RoomSenderSchema = z.union([
  z.literal('operator'),
  z.object({ kind: z.literal('agent'), agentId: boundedId }).strict()
])
export type RoomSender = z.infer<typeof RoomSenderSchema>

export const RoomMessageSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: boundedId,
    idempotencyKey: boundedId,
    correlationId: boundedId.optional(),
    causationId: boundedId.optional(),
    grantId: boundedId.optional(),
    roomId: boundedId,
    workspaceId: boundedId,
    sender: RoomSenderSchema,
    body: boundedContent,
    recipientAgentIds: z.array(boundedId).min(1).max(50),
    deliveries: z.array(RoomMessageDeliverySchema).min(1).max(50),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.recipientAgentIds).size !== value.recipientAgentIds.length) {
      context.addIssue({ code: 'custom', message: 'room_recipient_duplicate' })
    }
    const deliveryIds = value.deliveries.map((delivery) => delivery.recipientAgentId)
    if (
      deliveryIds.length !== value.recipientAgentIds.length ||
      new Set(deliveryIds).size !== deliveryIds.length ||
      deliveryIds.some((id) => !value.recipientAgentIds.includes(id))
    ) {
      context.addIssue({ code: 'custom', message: 'room_delivery_recipient_mismatch' })
    }
  })
export type RoomMessage = z.infer<typeof RoomMessageSchema>

export const RoomPostMessageRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    roomId: boundedId,
    idempotencyKey: boundedId,
    correlationId: boundedId.optional(),
    causationId: boundedId.optional(),
    grantId: boundedId.optional(),
    senderAgentId: boundedId.optional(),
    /** Last message id the sender saw before composing. Required for agent senders. */
    seenUpToMessageId: boundedId.nullish(),
    body: boundedContent,
    recipientAgentIds: z.array(boundedId).min(1).max(50)
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.recipientAgentIds).size !== value.recipientAgentIds.length) {
      context.addIssue({ code: 'custom', message: 'room_recipient_duplicate' })
    }
  })
export type RoomPostMessageRequest = z.infer<typeof RoomPostMessageRequestSchema>

export type RoomParticipant = Readonly<{
  agentId: string
  displayName: string
  system: ManagedAgentSystem
  workspaceId: string
  workspacePath: string | null
  /** Whether the identity currently has an Orca tab binding. */
  attachment: 'attached' | 'unattached'
  lastOpenedAt: string | null
}>

export type RoomSummary = Readonly<{
  id: string
  title: string
  workspaceId: string
  workspacePath: string | null
  participantCount: number
  attachedParticipantCount: number
  updatedAt: string | null
}>

export type RoomDetail = RoomSummary &
  Readonly<{
    participants: readonly RoomParticipant[]
  }>

export type RoomListResult = Readonly<{
  enabled: boolean
  generatedAt: string
  source: 'managed-agent-registry'
  rooms: readonly RoomSummary[]
  deliveryEnabled: boolean
}>

export type RoomDetailResult = Readonly<{
  enabled: boolean
  generatedAt: string
  source: 'managed-agent-registry'
  room: RoomDetail | null
  deliveryEnabled: boolean
}>

export type RoomMessageListRequest = Readonly<{
  roomId: string
  before?: string
  limit?: number
}>

export type RoomMessageListResult = Readonly<{
  enabled: boolean
  generatedAt: string
  source: 'studio-room-ledger'
  messages: readonly RoomMessage[]
  nextBefore: string | null
}>

export type RoomPostMessageResult = Readonly<{
  accepted: boolean
  replayed: boolean
  featureEnabled: boolean
  reason?: string
  /** Messages newer than the sender's anchor when a post is held as stale. */
  heldDelta?: readonly RoomMessage[]
  message: RoomMessage | null
}>

export function roomIdForWorkspace(workspaceId: string): string {
  return `room:${workspaceId}`
}

export function workspaceIdFromRoomId(roomId: string): string | null {
  return roomId.startsWith('room:') && roomId.length > 'room:'.length
    ? roomId.slice('room:'.length)
    : null
}

function compareIsoDescending(a: string | null, b: string | null): number {
  const aTime = a ? Date.parse(a) : Number.NEGATIVE_INFINITY
  const bTime = b ? Date.parse(b) : Number.NEGATIVE_INFINITY
  if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
    return bTime - aTime
  }
  if (aTime !== bTime) {
    return bTime - aTime
  }
  return (b ?? '').localeCompare(a ?? '')
}

function latestTimestamp(instances: readonly ManagedAgentInstance[]): string | null {
  return instances.reduce<string | null>((latest, instance) => {
    const candidate = instance.lastOpenedAt ?? instance.createdAt
    if (latest === null) {
      return candidate
    }
    return compareIsoDescending(latest, candidate) > 0 ? candidate : latest
  }, null)
}

function workspaceTitle(workspaceId: string, workspacePath: string | null): string {
  const pathTitle = workspacePath?.match(/[^/]+$/)?.[0]?.trim()
  return pathTitle || workspaceId
}

export function buildRoomReadModel(instances: readonly ManagedAgentInstance[]): {
  summaries: RoomSummary[]
  details: RoomDetail[]
} {
  const grouped = new Map<string, ManagedAgentInstance[]>()
  for (const instance of instances) {
    const group = grouped.get(instance.workspaceId) ?? []
    group.push(instance)
    grouped.set(instance.workspaceId, group)
  }

  const details = [...grouped.entries()]
    .map(([workspaceId, members]) => {
      const sortedMembers = [...members].sort((a, b) =>
        compareIsoDescending(a.lastOpenedAt ?? a.createdAt, b.lastOpenedAt ?? b.createdAt)
      )
      const [first] = sortedMembers
      const workspacePath = first?.workspacePath ?? null
      const participants: RoomParticipant[] = sortedMembers.map((instance) => ({
        agentId: instance.id,
        displayName: instance.displayName,
        system: instance.system,
        workspaceId: instance.workspaceId,
        workspacePath: instance.workspacePath,
        attachment: instance.tabId ? 'attached' : 'unattached',
        lastOpenedAt: instance.lastOpenedAt
      }))
      const summary: RoomSummary = {
        id: roomIdForWorkspace(workspaceId),
        title: workspaceTitle(workspaceId, workspacePath),
        workspaceId,
        workspacePath,
        participantCount: participants.length,
        attachedParticipantCount: participants.filter((entry) => entry.attachment === 'attached')
          .length,
        updatedAt: latestTimestamp(sortedMembers)
      }
      return { summary, detail: { ...summary, participants } }
    })
    .sort((a, b) => compareIsoDescending(a.summary.updatedAt, b.summary.updatedAt))

  return {
    summaries: details.map((entry) => entry.summary),
    details: details.map((entry) => entry.detail)
  }
}
