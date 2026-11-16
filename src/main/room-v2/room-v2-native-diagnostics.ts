import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Delivery, RoomV2Event } from '../../shared/room-v2-types'
import { startSpan } from '../observability/tracer'
import {
  studioDiagnosticErrorCode,
  studioDiagnosticRef
} from '../observability/studio-diagnostic-fields'

export function roomNativeOpenError(
  error: unknown,
  fallback: string,
  target?: { wakeId?: string; targetAgentId: string }
): Error {
  if (target) {
    recordRoomNativeCallFailure('open', target, error)
  }
  return new Error(
    error instanceof Error &&
      ['native_tool_reconnect_required', 'room_native_tool_reconnect_required'].includes(
        error.message
      )
      ? 'room_native_tool_reconnect_required'
      : fallback,
    { cause: error }
  )
}

export function recordRoomContextDiagnostic(agentId: string, error: unknown): void {
  startSpan('room.native_context', {
    kind: 'internal',
    attributes: {
      agent_ref: studioDiagnosticRef(agentId),
      error_code: studioDiagnosticErrorCode(error, 'room_native_owner_unavailable')
    }
  }).end()
}

export function recordRoomReplyFailure(request: WakeRequest, error: unknown): void {
  startSpan('room.native_reply_failure', {
    kind: 'internal',
    attributes: {
      wake_ref: studioDiagnosticRef(request.wakeId),
      agent_ref: studioDiagnosticRef(request.targetAgentId),
      error_code: studioDiagnosticErrorCode(error, 'room_native_reply_cause_unavailable')
    }
  }).end()
}

const PROVIDER_ERROR_CODE = /^[a-z][a-z0-9_]{2,80}$/
const PROVIDER_ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,39}$/

/** Why: the delivery catches collapse every provider failure into one `*_unconfirmed` code, which hides the real cause. */
function recordRoomNativeCallFailure(
  stage: 'create' | 'open' | 'send',
  target: { wakeId?: string; targetAgentId: string },
  error: unknown
): void {
  const message = error instanceof Error ? error.message : undefined
  const name = error instanceof Error ? error.name : undefined
  startSpan('room.native_call_failure', {
    kind: 'internal',
    attributes: {
      stage,
      wake_ref: studioDiagnosticRef(target.wakeId),
      agent_ref: studioDiagnosticRef(target.targetAgentId),
      // Only code-shaped text is kept; free-form provider messages may carry paths or secrets.
      error_code: message && PROVIDER_ERROR_CODE.test(message) ? message : 'unclassified',
      error_name: name && PROVIDER_ERROR_NAME.test(name) ? name : 'unknown'
    }
  }).end()
}

/** Records the real cause, then returns the stable code the delivery state machine already keys on. */
export function roomNativeCallFailure(
  stage: 'create' | 'open' | 'send',
  target: { wakeId?: string; targetAgentId: string },
  cause: unknown,
  code: string
): Error {
  recordRoomNativeCallFailure(stage, target, cause)
  return new Error(code)
}

export function roomNativeCreateUnconfirmed(agentId: string, cause: unknown): Error {
  return roomNativeCallFailure(
    'create',
    { targetAgentId: agentId },
    cause,
    'room_native_create_unconfirmed'
  )
}

export function recordRoomDeliveryDiagnostic(
  event: RoomV2Event,
  request: WakeRequest,
  status: RoomV2Delivery['status'],
  reason?: string
): void {
  const span = startSpan('room.native_delivery', {
    kind: 'internal',
    attributes: {
      room_ref: studioDiagnosticRef(event.roomId),
      wake_ref: studioDiagnosticRef(request.wakeId),
      agent_ref: studioDiagnosticRef(request.targetAgentId),
      status,
      ...(reason
        ? { error_code: studioDiagnosticErrorCode(reason, 'room_native_delivery_unknown') }
        : {})
    }
  })
  span.end()
}

export function recordRoomRestartDiagnostic(
  request: WakeRequest,
  outcome: 'durable_reply_recovered' | 'unconfirmed'
): void {
  const span = startSpan('room.native_restart_reconciliation', {
    kind: 'internal',
    attributes: {
      wake_ref: studioDiagnosticRef(request.wakeId),
      agent_ref: studioDiagnosticRef(request.targetAgentId),
      room_ref:
        request.correlation.scope.kind === 'room'
          ? studioDiagnosticRef(request.correlation.scope.id)
          : undefined,
      outcome
    }
  })
  span.end()
}

export function recordRoomRecoveryDiagnostic(
  request: WakeRequest,
  outcome: 'verified' | 'unconfirmed' | 'unsupported' | 'completed' | 'failed',
  reason?: unknown
): void {
  const span = startSpan('room.native_recovery', {
    kind: 'internal',
    attributes: {
      wake_ref: studioDiagnosticRef(request.wakeId),
      agent_ref: studioDiagnosticRef(request.targetAgentId),
      room_ref:
        request.correlation.scope.kind === 'room'
          ? studioDiagnosticRef(request.correlation.scope.id)
          : undefined,
      outcome,
      ...(reason
        ? {
            error_code: studioDiagnosticErrorCode(
              reason instanceof Error ? reason.message : String(reason),
              'room_recovery_failed'
            )
          }
        : {})
    }
  })
  span.end()
}
