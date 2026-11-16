import { useCallback } from 'react'
import { useAppStore } from '@/store'
import { useRoomWorkspace } from '../rooms/room-workspace-context'
import { usePendingActionNotifications } from './use-pending-action-notifications'

/** Keeps pending-action toasts and system notifications; clicking one opens 驾驶舱 → 待我处理. */
export function StudioPendingActionsWatcher(): null {
  const rooms = useRoomWorkspace()
  const setDashboardView = useAppStore((state) => state.setStudioDashboardView)
  const openProjectExtension = useAppStore((state) => state.openProjectExtension)
  const openPending = useCallback(() => {
    setDashboardView('pending')
    openProjectExtension('studio-dashboard')
  }, [setDashboardView, openProjectExtension])
  usePendingActionNotifications(openPending, rooms?.model.selectRoom)
  return null
}
