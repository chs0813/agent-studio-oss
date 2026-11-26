import type { RoomV2Repository } from './room-v2-repository'
import { isAbsolute } from 'node:path'
import { normalizeHermesProfileName } from '../../shared/hermes-profile-identity'
import {
  hasUnsafeProviderSessionIdChars,
  normalizeAgentProviderSession
} from '../../shared/agent-session-resume'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  RoomV2CreationContextSchema,
  isRoomNativeProvider,
  type RoomV2CreationContext
} from '../../shared/room-v2-conversation-types'

export type BoundRoomNativeContext = {
  sessionId: string
  context: RoomV2CreationContext
}

export type RoomNativeContextResolver = (
  agentId: string,
  bound?: BoundRoomNativeContext
) => RoomV2CreationContext | null

export function resolveRoomNativeContext(
  resolveContext: RoomNativeContextResolver,
  agentId: string,
  bound?: BoundRoomNativeContext
): RoomV2CreationContext {
  const input = resolveContext(agentId, bound)
  if (!input) {
    throw new Error('room_native_owner_unavailable')
  }
  const parsed = RoomV2CreationContextSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error('room_native_context_invalid')
  }
  const context = parsed.data
  if (!isRoomNativeProvider(context.provider)) {
    throw new Error('room_native_provider_not_ready')
  }
  if (
    (context.cwd !== null &&
      (!isAbsolute(context.cwd) || hasUnsafeProviderSessionIdChars(context.cwd))) ||
    (context.model !== null && hasUnsafeProviderSessionIdChars(context.model)) ||
    ((context.provider === 'claude' ||
      context.provider === 'codex' ||
      context.provider === 'grok' ||
      context.provider === 'openclaw' ||
      context.provider === 'workbuddy' ||
      context.provider === 'antigravity' ||
      context.provider === 'opencode') &&
      context.agentInstanceId !== null) ||
    (context.provider === 'hermes' &&
      context.agentInstanceId !== null &&
      !normalizeHermesProfileName(context.agentInstanceId))
  ) {
    throw new Error('room_native_context_invalid')
  }
  return context
}

export function resolveRoomNativeConversationContext(
  repository: Pick<RoomV2Repository, 'getConversationCreation' | 'getConversationBinding'>,
  resolveContext: RoomNativeContextResolver,
  agentId: string,
  roomId?: string
): RoomV2CreationContext {
  const claim = roomId ? repository.getConversationCreation(roomId, agentId) : null
  const saved = roomId ? repository.getConversationBinding(roomId, agentId) : null
  return resolveRoomNativeContext(
    resolveContext,
    agentId,
    claim?.state === 'bound' && saved && saved.provider === claim.context.provider
      ? { sessionId: saved.sessionRef, context: claim.context }
      : undefined
  )
}

export function roomNativeSessionBinding(
  agentId: string,
  sessionId: string,
  context: RoomV2CreationContext
): NativeSessionBinding {
  return {
    agent: context.provider,
    sessionId,
    managedAgentId: agentId,
    ...(context.sourceSessionId ? { sourceSessionId: context.sourceSessionId } : {}),
    ...(context.cwd ? { cwd: context.cwd } : {}),
    ...(context.agentInstanceId ? { agentInstanceId: context.agentInstanceId } : {}),
    ...(context.model ? { model: context.model } : {})
  }
}

export function isRoomNativeSessionId(value: string): boolean {
  return (
    typeof value === 'string' &&
    value === value.trim() &&
    value.length <= 200 &&
    normalizeAgentProviderSession({ key: 'session_id', id: value }) !== null
  )
}

export function requireActiveRoomConversationMember(
  repository: Pick<RoomV2Repository, 'getRoom' | 'listMembers'>,
  roomId: string,
  agentId: string
): void {
  if (repository.getRoom(roomId)?.status !== 'active') {
    throw new Error('room_creation_room_inactive')
  }
  if (
    !repository
      .listMembers(roomId)
      .some((member) => member.agentId === agentId && member.status === 'active')
  ) {
    throw new Error('room_creation_member_inactive')
  }
}

export function requireRoomMembershipGeneration(
  repository: Pick<RoomV2Repository, 'listMembers'>,
  roomId: string,
  agentId: string,
  epoch = 0
): void {
  const member = repository.listMembers(roomId).find((entry) => entry.agentId === agentId)
  if (!member || (member.membershipEpoch ?? 0) !== epoch) {
    throw new Error('room_membership_generation_changed')
  }
}
