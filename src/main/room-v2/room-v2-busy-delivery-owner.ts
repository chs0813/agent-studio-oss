import {
  type RoomV2NativeCallLifetime,
  waitForRoomNativeCall
} from './room-v2-native-call-lifetime'
import type { RoomV2Delivery, RoomV2Event } from '../../shared/room-v2-types'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomNativeDeliveryDependencies } from './room-v2-native-delivery-types'
import { RoomBusyDeliveryQueue } from './room-v2-busy-delivery-queue'
import { ROOM_NATIVE_OPEN_TIMEOUT_MS } from './room-v2-native-delivery-records'

const BUSY_INSPECT_MS = 30 * 60_000

export function createRoomBusyDeliveryQueue(
  deps: RoomNativeDeliveryDependencies,
  now: () => Date,
  retry: (event: RoomV2Event, previousAttemptId: string, targetAgentId: string) => Promise<unknown>,
  retryBatch: (members: readonly RoomV2Delivery[]) => Promise<unknown>,
  calls: RoomV2NativeCallLifetime,
  onExecutionExited: (wakeId: string) => void
): RoomBusyDeliveryQueue {
  return new RoomBusyDeliveryQueue({
    repository: deps.repository,
    kernel: deps.kernel,
    now,
    retry,
    retryBatch,
    // Optional: test doubles of the kernel may not carry the shared budget.
    canWake: (agentId) => deps.kernel.wakeBudget?.canAdmit(agentId) ?? true,
    subscribeTick: deps.subscribeTick,
    ready: (roomId, agentId) => {
      try {
        deps.conversations.preflight(roomId, agentId)
        return true
      } catch (error) {
        return !(error instanceof Error && error.message === 'room_native_owner_unavailable')
      }
    },
    busy: (request, at) => roomMemberBusy(deps, request, at, calls, onExecutionExited)
  })
}

export async function roomMemberBusy(
  deps: RoomNativeDeliveryDependencies,
  request: WakeRequest,
  at: Date,
  calls: RoomV2NativeCallLifetime,
  onExecutionExited: (wakeId: string) => void
): Promise<boolean> {
  const blockers = deps.kernel.listWakeRequests().filter((wake) => {
    if (
      wake.wakeId === request.wakeId ||
      wake.targetAgentId !== request.targetAgentId ||
      wake.conversationKey !== request.conversationKey
    ) {
      return false
    }
    const receipt = deps.kernel.getWakeReceipt(wake.wakeId)
    if (
      receipt?.reason === 'room_busy_execution_exited' ||
      receipt?.reason === 'room_recovery_abandoned_unverifiable' ||
      receipt?.reason === 'room_recovery_superseded'
    ) {
      return false
    }
    return (
      !!receipt &&
      (['requested', 'accepted', 'starting', 'running', 'unknown'].includes(receipt.state) ||
        (!!receipt.executionRef &&
          (receipt.state === 'cancelled' || receipt.reason === 'room_operator_abandoned')))
    )
  })
  for (const wake of blockers) {
    const receipt = deps.kernel.getWakeReceipt(wake.wakeId)
    const cancelled =
      receipt?.state === 'cancelled' || receipt?.reason === 'room_operator_abandoned'
    if (!cancelled && at.getTime() - Date.parse(wake.createdAt) < BUSY_INSPECT_MS) {
      return true
    }
    if (!receipt) {
      return true
    }
    const settleExitedBusyWake = deps.settleExitedBusyWake
    try {
      const result = await calls.run(
        (signal) =>
          waitForRoomNativeCall(
            settleExitedBusyWake(request.correlation.scope.id, wake.wakeId),
            signal
          ),
        ROOM_NATIVE_OPEN_TIMEOUT_MS
      )
      if (!result.released) {
        return true
      }
      // The owner released the kernel slot; detach only this delivery's old local listener.
      onExecutionExited(wake.wakeId)
    } catch {
      return true
    }
  }
  return false
}
