import type { StudioRoomPermissionReceipt } from '../../shared/studio-room-permissions'
import {
  resolveEffectivePermissions,
  type StudioPermissionContext
} from './studio-tool-permissions'

export function studioRoomPermissionReceipt(
  context: StudioPermissionContext | undefined,
  agentId: string,
  projectId: string | null = context?.projectId ?? null
): StudioRoomPermissionReceipt | undefined {
  if (!context) {
    return undefined
  }
  const resolve = (permissionId: 'room.invite' | 'room.mention_all') =>
    resolveEffectivePermissions({
      snapshot: context.snapshot,
      agentId,
      projectId,
      permissionId
    }).mode
  return {
    schemaVersion: 1,
    policyRevision: context.snapshot.directoryRevision,
    projectId,
    invite: resolve('room.invite'),
    mentionAll: resolve('room.mention_all')
  }
}
