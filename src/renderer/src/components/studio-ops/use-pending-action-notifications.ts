import { createElement, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import {
  getStudioPendingActionsSnapshot,
  refreshStudioPendingActions,
  useStudioPendingActions
} from './use-studio-pending-actions'
import { openStudioPendingAction } from './open-studio-pending-action'
import { StudioPendingActionToast } from './StudioPendingActionToast'
import { isNativeApprovalOnScreen } from '../native-chat/native-approvals-on-screen'

const TOAST_ID = 'studio-pending-actions'
/** Decisions need reading time; hovering pauses the toast as well. */
const MIN_ACTIONABLE_TOAST_MS = 30_000

export function usePendingActionNotifications(
  openList: () => void,
  selectRoom?: (roomId: string) => void
): void {
  const snapshot = useStudioPendingActions()
  const activeToast = useRef<{ id: string | number; ids: string[] } | null>(null)
  useEffect(() => {
    const current = new Set(snapshot.items.map((item) => item.id))
    if (activeToast.current?.ids.every((id) => !current.has(id))) {
      toast.dismiss(activeToast.current.id)
      activeToast.current = null
    }
  }, [snapshot.items])
  useEffect(() => {
    const close = (): void => {
      toast.dismiss(TOAST_ID)
      activeToast.current = null
    }
    const show = (ids: string[], duration: number): void => {
      const id = toast.custom(
        () =>
          createElement(StudioPendingActionToast, {
            ids,
            onOpen: async (item) => {
              close()
              await openStudioPendingAction(item, selectRoom)
            },
            onOpenList: () => {
              close()
              openList()
            },
            onClose: close
          }),
        { id: TOAST_ID, duration: Math.max(duration, MIN_ACTIONABLE_TOAST_MS) }
      )
      activeToast.current = { id, ids }
    }
    // A clicked system notification brings the same decision controls up in the app.
    const reopen = async (ids: string[], duration: number): Promise<void> => {
      await refreshStudioPendingActions()
      const snapshot = getStudioPendingActionsSnapshot()
      const pending = ids.filter((id) => snapshot.items.some((item) => item.id === id))
      if (pending.length) {
        show(pending, duration)
      } else if (snapshot.loadFailed || snapshot.unavailableSources.length) {
        openList()
      } else {
        toast.info(translate('agentStudio.pendingActions.handled', '已被处理'))
      }
    }
    // A provider approval already answerable in the open chat is not announced a second time.
    const announce = async (ids: string[], duration: number): Promise<void> => {
      await refreshStudioPendingActions()
      const items = getStudioPendingActionsSnapshot().items
      const fresh = ids.filter((id) => {
        const target = items.find((item) => item.id === id)?.target
        return !(
          target?.kind === 'native_approval' && isNativeApprovalOnScreen(target.request.approval.id)
        )
      })
      if (fresh.length) {
        show(fresh, duration)
      }
    }
    const unsubscribe = window.api?.studioPendingActions?.onNotification?.((notice) => {
      if (notice.kind === 'open') {
        void reopen(notice.ids, notice.durationMs).catch((error: unknown) =>
          toast.error(error instanceof Error ? error.message : String(error))
        )
        return
      }
      void announce(notice.ids, notice.durationMs).catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
    })
    return () => {
      unsubscribe?.()
      close()
    }
  }, [openList, selectRoom])
}
