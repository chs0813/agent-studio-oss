import { useAppStore } from '@/store'
import { setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'

export function openWorkflowApprovalQueue(roomId?: string): void {
  const state = useAppStore.getState()
  if (roomId) {
    setPendingRoomFocus({ target: { kind: 'room', roomId }, events: [] })
    state.openProjectExtension('rooms')
  } else {
    state.setStudioDashboardView('pending')
    state.openProjectExtension('studio-dashboard')
  }
}
