import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { OpenRoomConversation } from './room-v2-native-conversations'

/** Guarded sends carry the pre-send checks and the Room origin; adapters without a guard take none. */
export function roomNativeSendOptions(
  adapter: OpenRoomConversation['adapter'],
  event: RoomV2Event,
  request: WakeRequest,
  beforeSend: (identity?: NativeQuotaIdentity) => void,
  beforeMutation: (identity?: NativeQuotaIdentity) => void
) {
  return adapter.supportsSendGuard
    ? [
        {
          beforeSend,
          beforeMutation,
          roomWakeId: request.wakeId,
          requestOrigin: {
            owner: 'room_delivery' as const,
            requestId: event.id,
            attemptId: request.wakeId
          }
        }
      ]
    : []
}
