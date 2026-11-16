import type { RuntimeStatus } from '../../../shared/runtime-types'
import type { RuntimeHostStatusSnapshot } from '../../../shared/runtime-host-status'
import { runtimeHostConnectionState } from '../../../shared/runtime-host-connection-state'
import type { RuntimeHostConnectionState } from '../../../shared/runtime-host-connection-state'

export { runtimeHostConnectionState }
export type {
  RuntimeHostConnectionState,
  RuntimeHostTransportState
} from '../../../shared/runtime-host-connection-state'
export type HostStatus = 'connected' | 'disconnected' | 'connecting'

export function runtimeStatusForOverall(state: RuntimeHostConnectionState): HostStatus {
  switch (state) {
    // Why: a closed workspace window is a degraded host, not a lost connection —
    // it must keep counting toward the connected-host total.
    case 'connected':
    case 'runtime-unavailable':
    case 'workspace-window-closed':
      return 'connected'
    case 'checking':
    case 'reconnecting':
      return 'connecting'
    case 'disconnected':
      return 'disconnected'
  }
}

export function isConnectedRuntimeHostState(state: RuntimeHostConnectionState): boolean {
  return (
    state === 'connected' || state === 'runtime-unavailable' || state === 'workspace-window-closed'
  )
}

/**
 * Only this verdict earns the destructive glyph. 'checking' and 'reconnecting' are
 * unverifiable, not down, per docs/reference/ssh-execution-boundary.md.
 */
export function isDisconnectedRuntimeHostState(state: RuntimeHostConnectionState): boolean {
  return state === 'disconnected'
}

/** The same derivation, read straight off a recorded status entry. */
export function runtimeHostConnectionStateForEntry(
  entry:
    | {
        status: RuntimeStatus | null
        remoteControl?: RuntimeStatus['remoteControl'] | null
        snapshot?: RuntimeHostStatusSnapshot
      }
    | null
    | undefined
): RuntimeHostConnectionState {
  if (entry?.snapshot) {
    const snapshot = entry.snapshot
    if (snapshot.retired || snapshot.verification === 'blocked') {
      return 'disconnected'
    }
    if (snapshot.transport === 'disconnected') {
      return 'reconnecting'
    }
    if (snapshot.verification === 'checking' && !entry.status) {
      return 'checking'
    }
    if (snapshot.transport === 'ready' && snapshot.verification !== 'verified') {
      return 'runtime-unavailable'
    }
  }
  return runtimeHostConnectionState({
    hasStatusEntry: Boolean(entry),
    status: entry?.status ?? null,
    remoteControl: entry?.remoteControl ?? entry?.status?.remoteControl ?? null
  })
}
