import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../shared/constants'
import { useAppStore } from '../store'
import type { WorkspaceSurface } from './workspace-surface-projection'

export function useGlobalTerminalWorkspaceSurface(
  activeWorkspaceId: string | null
): WorkspaceSurface | null {
  const configuredPath = useAppStore((state) => state.settings?.floatingTerminalCwd)
  const [resolved, setResolved] = useState<{
    configuredPath: string | undefined
    surface: WorkspaceSurface
  } | null>(null)
  const active = activeWorkspaceId === FLOATING_TERMINAL_WORKTREE_ID

  useEffect(() => {
    if (!active) {
      return
    }
    let cancelled = false
    void window.api.app.getFloatingTerminalCwd({ path: configuredPath }).then(
      (path) => {
        if (!cancelled) {
          setResolved({ configuredPath, surface: { id: FLOATING_TERMINAL_WORKTREE_ID, path } })
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          toast.error(String(error))
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [active, configuredPath])

  return active && resolved?.configuredPath === configuredPath ? (resolved?.surface ?? null) : null
}
