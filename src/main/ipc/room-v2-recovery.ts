import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import { ipcMain } from 'electron'
import {
  RoomV2RecoveryRequestSchema,
  RoomV2ResendCheckRequestSchema,
  RoomV2QuotaResumeRequestSchema
} from '../../shared/room-v2-api-types'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

export function registerRoomV2RecoveryHandlers(
  runtime: Partial<
    Pick<
      RoomV2Runtime,
      | 'reviewNativeRecovery'
      | 'previewQuotaRecovery'
      | 'resumeQuotaDelivery'
      | 'recoverNativeReply'
      | 'abandonNativeDelivery'
      | 'checkMemberDeliverable'
    >
  >,
  requireReady: () => unknown
): void {
  ipcMain.handle('roomV2:checkResendable', (_event, input: unknown) => {
    requireReady()
    const { roomId, agentId } = RoomV2ResendCheckRequestSchema.parse(input)
    return runtime.checkMemberDeliverable?.(roomId, agentId) ?? null
  })
  ipcMain.handle('roomV2:reviewRecovery', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.reviewNativeRecovery) {
      throw new Error('room_recovery_unavailable')
    }
    const request = RoomV2RecoveryRequestSchema.parse(input)
    return runtime.reviewNativeRecovery(request.roomId, request.attentionId)
  })
  ipcMain.handle('roomV2:previewQuotaRecovery', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.previewQuotaRecovery) {
      throw new Error('room_quota_recovery_unavailable')
    }
    const request = RoomV2RecoveryRequestSchema.parse(input)
    return runtime.previewQuotaRecovery(request.roomId, request.attentionId)
  })
  ipcMain.handle('roomV2:resumeQuotaDelivery', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.resumeQuotaDelivery) {
      throw new Error('room_quota_recovery_unavailable')
    }
    const request = RoomV2QuotaResumeRequestSchema.parse(input)
    return runtime.resumeQuotaDelivery(
      request.roomId,
      request.attentionId,
      request.expectedPrivateItemIds
    )
  })
  ipcMain.handle('roomV2:recoverReply', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.recoverNativeReply) {
      throw new Error('room_recovery_unavailable')
    }
    const request = RoomV2RecoveryRequestSchema.parse(input)
    return runtime.recoverNativeReply(request.roomId, request.attentionId)
  })
  ipcMain.handle('roomV2:abandonDelivery', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.abandonNativeDelivery) {
      throw new Error('room_recovery_unavailable')
    }
    const request = RoomV2RecoveryRequestSchema.parse(input)
    return runtime.abandonNativeDelivery(request.roomId, request.attentionId, {
      actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
      assertCurrent: () => requireTrustedBrowserRenderer(event)
    })
  })
}
