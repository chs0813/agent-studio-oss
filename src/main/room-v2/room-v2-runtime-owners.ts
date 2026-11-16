import type { RoomV2NativeRecovery } from './room-v2-native-recovery'
import type { RoomV2OperatorGrants } from './room-v2-operator-grants'

export function nativeRecovery(owner: RoomV2NativeRecovery | null): RoomV2NativeRecovery {
  if (!owner) {
    throw new Error('room_recovery_unavailable')
  }
  return owner
}
export function operatorGrants(owner: RoomV2OperatorGrants | null): RoomV2OperatorGrants {
  if (!owner) {
    throw new Error('room_operator_grants_unavailable')
  }
  return owner
}
