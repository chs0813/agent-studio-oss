import type { ExecutionHostId } from './execution-host'
import type { NativeSessionPendingApproval } from './native-session-controls'
import type { NativeSessionBinding } from './native-session-adapter-types'
import type { StudioApprovalKind } from './studio-approval-policy'

export type StudioPendingActionSource =
  | 'rooms'
  | 'native'
  | 'tickets'
  | 'hooks'
  | 'quota'
  | 'operations'

export type StudioPendingActionTarget =
  | { kind: 'native_approval'; request: NativeSessionPendingApproval }
  | { kind: 'session'; binding: NativeSessionBinding }
  | {
      kind: 'terminal'
      connectionId: string | null
      tabId: string | null
      paneKey: string
      worktreeId: string | null
    }
  | {
      kind: 'room_attention'
      roomId: string
      attentionId: string
      eventId?: string
      action: 'inspect' | 'studio_approval' | 'mention_grant'
      /** Lets the inbox offer the Room's own handling (recovery, resend) without navigating. */
      category?: 'delivery_failed' | 'held' | 'approval_required' | 'human_required'
      binding?: NativeSessionBinding
    }
  | {
      kind: 'decision_memo'
      roomId: string
      eventId: string
      sequence: number
      requestSequence: number
    }
  | {
      kind: 'ticket'
      ticketId: string
      roomId: string | null
      /** Escalated to the operator: the inbox offers accept and return in place. */
      reviewable?: boolean
    }
  | { kind: 'quota'; binding: NativeSessionBinding }
  | { kind: 'automation'; automationId: string; runId?: string; hostId: ExecutionHostId }
  | {
      kind: 'workflow_run'
      ticketId: string
      roomId: string | null
      runId: string
      nodeId?: string
    }

/** Read-only references: decisions always go back to the original owner's API. */
export type StudioPendingActionCandidate = {
  id: string
  priority: 'permission' | 'blocking' | 'approval'
  actor: string
  location: string
  summary: string
  /** Original-source classification only; this never authorizes a decision or a replay. */
  approvalKind?: StudioApprovalKind
  createdAt: string | null
  target: StudioPendingActionTarget
}

export type StudioPendingAction = Omit<StudioPendingActionCandidate, 'createdAt'> & {
  source: StudioPendingActionSource
  since: string
  timeBasis: 'source' | 'observed'
}

export type StudioPendingActionsSnapshot = {
  revision: number
  items: StudioPendingAction[]
  unavailableSources: StudioPendingActionSource[]
}

export type StudioPendingActionsUpdate = {
  revision: number
  upserted: StudioPendingAction[]
  removed: string[]
  unavailableSources: StudioPendingActionSource[]
}

export type StudioPendingActionsApi = {
  getSnapshot(): Promise<StudioPendingActionsSnapshot>
  onChanged(listener: (update: StudioPendingActionsUpdate) => void): () => void
  onNotification(listener: (notice: StudioPendingActionNotice) => void): () => void
}
export type StudioPendingActionNotice = { kind: 'new' | 'open'; ids: string[]; durationMs: number }

const priority = { permission: 0, blocking: 1, approval: 2 }
export function compareStudioPendingActions(
  a: StudioPendingAction,
  b: StudioPendingAction
): number {
  return (
    priority[a.priority] - priority[b.priority] ||
    Date.parse(a.since) - Date.parse(b.since) ||
    a.id.localeCompare(b.id)
  )
}

/** null requests a fresh snapshot after a missed push; older pushes never rewind the view. */
export function applyStudioPendingActionsUpdate(
  snapshot: StudioPendingActionsSnapshot,
  update: StudioPendingActionsUpdate
): StudioPendingActionsSnapshot | null {
  if (update.revision <= snapshot.revision) {
    return snapshot
  }
  if (update.revision !== snapshot.revision + 1) {
    return null
  }
  const items = new Map(snapshot.items.map((item) => [item.id, item]))
  for (const id of update.removed) {
    items.delete(id)
  }
  for (const item of update.upserted) {
    items.set(item.id, item)
  }
  return {
    revision: update.revision,
    items: [...items.values()].sort(compareStudioPendingActions),
    unavailableSources: update.unavailableSources
  }
}
