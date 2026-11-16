import type { RoomNativeDeliveryDependencies } from './room-v2-native-delivery-types'
import { settleFencedRoomMember } from './room-v2-member-settlement'
import {
  type RoomV2NativeCallLifetime,
  waitForRoomNativeCall
} from './room-v2-native-call-lifetime'
import {
  ROOM_NATIVE_OPEN_TIMEOUT_MS,
  recordUndeliveredRoomMessage,
  type requireStoredAddressedEvent,
  type wakeRequest
} from './room-v2-native-delivery-records'

type Admission = {
  deps: RoomNativeDeliveryDependencies
  calls: RoomV2NativeCallLifetime
  closed: () => boolean
  now: () => Date
  event: ReturnType<typeof requireStoredAddressedEvent>
  request: ReturnType<typeof wakeRequest>
  /** A member whose conversation is still being set up: the message waits instead of failing. */
  onNotReady?: () => void
}

/**
 * Runs the checks that precede any provider effect. A failure here never reached the
 * Agent, so it is kept in the Room as an undelivered message the operator can resend,
 * edit or cancel, instead of surfacing only as a dismissible error.
 */
export function admitRoomNativeDelivery(admission: Admission): void | Promise<void> {
  const fail = (error: unknown): never => {
    if (
      admission.onNotReady &&
      error instanceof Error &&
      error.message === 'room_native_owner_unavailable' &&
      waitable(admission)
    ) {
      admission.onNotReady()
    } else {
      recordUndelivered(admission, error)
    }
    throw error
  }
  try {
    const { roomId, subjectAgentId } = admission.event
    const conversations = admission.deps.conversations
    // A member fenced by unproven turns is settled first, or every delivery to it would fail.
    const settled = settleFencedRoomMember(conversations, roomId, subjectAgentId)
    const preparation = settled
      ? settled.then(() => conversations.prepare(roomId, subjectAgentId))
      : conversations.prepare(roomId, subjectAgentId)
    // Why synchronous when nothing is prepared: callers rely on reaching the provider
    // call in the same tick, exactly as before this admission step existed.
    if (!preparation) {
      checkPreflight(admission)
      return
    }
    return waitForPreparation(admission, preparation)
      .then(() => checkPreflight(admission))
      .catch(fail)
  } catch (error) {
    return fail(error)
  }
}

function waitable({ deps, closed, event, request }: Admission): boolean {
  const member = deps.repository
    .listMembers(event.roomId)
    .find((entry) => entry.agentId === event.subjectAgentId)
  return !closed() && member?.status === 'active' && !deps.kernel.getWakeReceipt(request.wakeId)
}

function recordUndelivered({ deps, closed, now, event, request }: Admission, error: unknown) {
  const member = deps.repository
    .listMembers(event.roomId)
    .find((entry) => entry.agentId === event.subjectAgentId)
  // A departed member or a delivery that already reached the kernel is not undelivered.
  if (closed() || member?.status !== 'active' || deps.kernel.getWakeReceipt(request.wakeId)) {
    return
  }
  recordUndeliveredRoomMessage(
    deps.repository,
    event,
    request,
    error instanceof Error && error.message.startsWith('room_')
      ? error.message
      : 'room_native_delivery_failed',
    now().toISOString()
  )
}

async function waitForPreparation(
  { calls, closed, now, request }: Admission,
  preparation: Promise<void>
): Promise<void> {
  try {
    await calls.run(
      (signal) => waitForRoomNativeCall(preparation, signal),
      Math.min(ROOM_NATIVE_OPEN_TIMEOUT_MS, Date.parse(request.expiresAt) - now().getTime())
    )
  } catch (error) {
    if (closed()) {
      throw new Error('room_native_delivery_closed')
    }
    throw error
  }
  if (closed()) {
    throw new Error('room_native_delivery_closed')
  }
}

function checkPreflight({ deps, event }: Admission): void {
  const preflight = deps.conversations.forEvent(event).preflight(event.roomId, event.subjectAgentId)
  if (event.agentExchange && !preflight.adapter.supportsSendGuard) {
    throw new Error('room_native_send_guard_unsupported')
  }
  if (!deps.conversations.supportsExactTurn(event.subjectAgentId)) {
    throw new Error('room_native_turn_correlation_unsupported')
  }
}
