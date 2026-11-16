import { createHash } from 'node:crypto'
import { StudioRoomExecutionReviewReferenceSchema } from '../../shared/studio-execution-review'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { RecoveryCandidate } from './room-v2-native-recovery-review'

/** The original candidate and recovery binding remain the only execution identity authority. */
export function roomNativeRecoveryReference(
  roomId: string,
  attentionId: string,
  candidate: RecoveryCandidate,
  binding: NativeSessionBinding
) {
  return StudioRoomExecutionReviewReferenceSchema.parse({
    schemaVersion: 1,
    kind: 'room_native',
    roomId,
    attentionId,
    wakeId: candidate.request.wakeId,
    eventId: candidate.event.id,
    agentId: candidate.request.targetAgentId,
    provider: binding.agent,
    sessionId: binding.sessionId,
    turnId: candidate.turnId,
    sourceHash: createHash('sha256')
      .update(
        JSON.stringify({
          request: candidate.request,
          eventId: candidate.event.id,
          turnId: candidate.turnId,
          binding
        })
      )
      .digest('hex')
  })
}
