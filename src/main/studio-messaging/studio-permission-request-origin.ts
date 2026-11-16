import { z } from 'zod'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { StudioPermissionId } from '../../shared/studio-role-permissions'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { createHash } from 'node:crypto'
import type { StudioPermissionAction } from '../../shared/studio-permission-action'

export function canonicalPermissionArguments(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalPermissionArguments)
  }
  return value !== null && typeof value === 'object'
    ? Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, entry]) => [key, canonicalPermissionArguments(entry)])
      )
    : value
}

/** Attempts and native call IDs change on retry; the original host request does not. */
export function studioPermissionOriginKey(
  action: Pick<
    StudioPermissionAction,
    'requestOrigin' | 'actionId' | 'agentId' | 'permissionId' | 'projectId' | 'argumentsHash'
  > & { system: string }
): string {
  const origin = action.requestOrigin
  return origin
    ? `permission-origin-${createHash('sha256')
        .update(
          JSON.stringify([
            origin.owner,
            origin.requestId,
            action.agentId,
            action.system,
            action.permissionId,
            action.argumentsHash
          ])
        )
        .digest('hex')}`
    : action.actionId
}

export type StudioPermissionOriginInput = {
  agentId: string
  roomId: string
  projectId: string | null
  permissionId: StudioPermissionId
  request: NativeSessionToolRequest
}
export function originalPermissionExecutionUnverifiable(
  repository: Pick<RoomV2Repository, 'unresolvedPermissionExecution'>,
  input: StudioPermissionOriginInput
): boolean {
  if (!input.request.requestOrigin) {
    return false
  }
  const key = studioPermissionOriginKey({
    actionId: input.request.callId,
    requestOrigin: input.request.requestOrigin,
    agentId: input.agentId,
    system: input.request.binding.agent,
    permissionId: input.permissionId,
    projectId: input.projectId,
    argumentsHash: permissionArgumentsHash(
      JSON.stringify(canonicalPermissionArguments(z.json().parse(input.request.arguments)))
    )
  })
  return !!repository.unresolvedPermissionExecution(input.roomId, key)
}

const permissionArgumentsHash = (value: string) => createHash('sha256').update(value).digest('hex')

export function recordOriginalPermissionExecution(
  repository: Pick<RoomV2Repository, 'appendEvent' | 'getAttentionItem'>,
  action: StudioPermissionAction,
  roomId: string,
  attentionId: string | undefined,
  phase: 'not_started' | 'claimed' | 'returned' | 'unverifiable'
): boolean {
  const id = `permission-execution-${permissionArgumentsHash(`${action.actionId}:${phase}`)}`
  return repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: roomId,
    type: 'system',
    actor: { kind: 'system', id: 'studio:permission-action' },
    correlationId: studioPermissionOriginKey(action),
    causationId: attentionId
      ? repository.getAttentionItem(roomId, attentionId)?.source.id
      : undefined,
    permissionExecution: {
      schemaVersion: 1,
      actionId: action.actionId,
      phase,
      argumentsHash: action.argumentsHash
    },
    body:
      phase === 'not_started'
        ? '权限调用已失效，未开始执行；请检查原回合。'
        : phase === 'unverifiable'
          ? '权限调用结果无法确认；请检查原执行记录，不要重复执行。'
          : phase === 'claimed'
            ? '原工具调用开始执行。'
            : '原工具处理器已返回；业务结果以原任务记录为准。',
    createdAt: new Date().toISOString()
  }).replayed
}
