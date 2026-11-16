import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { ManagedAgentSource } from './studio-orchestration-runtime'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { StudioTicket, StudioTicketWorkspace } from '../../shared/studio-ticket'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { isPathInsideOrEqual } from '../../shared/cross-platform-path'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { studioHostWorkspaces } from '../studio-workspaces/studio-host-workspaces'
import { StudioTicketWorkspaces } from '../studio-workspaces/studio-ticket-workspaces'
import { existingNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { nativeSessionAdapters } from '../ipc/native-chat-session-adapters'
import { agentHookServer } from '../agent-hooks/server'
import { readStudioAgentActivityCandidates } from '../studio-ops/studio-agent-activity'
import {
  studioTicketProjectWorkspaceOwner,
  type StudioTicketProjectWorkspaceRuntime
} from '../studio-workspaces/studio-ticket-project-workspace-owner'
import type { StudioTicketProjectWorkspaces } from '../studio-workspaces/studio-ticket-project-workspaces'
import { canRetireStudioTicketWorktree } from '../studio-workspaces/studio-ticket-worktree-retirement'
import { studioWorkspaceSelector } from '../studio-workspaces/studio-workspace-selector'

type Runtime = Partial<
  Pick<OrcaRuntimeService, 'listTerminals' | 'onMobileSessionTabsChanged' | 'removeManagedWorktree'>
> &
  StudioTicketProjectWorkspaceRuntime

/** Attach to the existing ticket, queue, hook and terminal owners; no polling or second queue. */
export function attachStudioTicketWorkspaces(
  room: RoomV2Runtime,
  source: ManagedAgentSource,
  kernel: CollaborationKernelRepository,
  runtime: Runtime,
  projectWorkspaces: StudioTicketProjectWorkspaces | undefined = studioTicketProjectWorkspaceOwner(
    source,
    runtime
  )
): void {
  const tickets = room.tickets
  if (tickets) {
    tickets.projectSource = source
  }
  if (
    !tickets ||
    tickets.workspaces ||
    !source.getFolderWorkspaces ||
    !source.updateFolderWorkspace
  ) {
    return
  }
  let closed = false
  let generation = 0
  let reconciling = false
  let dirty = false
  let removeQueueListener: (() => void) | undefined
  const verified = new Map<string, number>()
  const unsubscribers: (() => void)[] = []
  let subscribedQueue: ReturnType<typeof existingNativeChatMessageQueue>
  const quiet = (ticket: StudioTicket, ref: StudioTicketWorkspace): boolean => {
    const queue = existingNativeChatMessageQueue(nativeSessionAdapters)
    if (
      !queue ||
      typeof agentHookServer.getStatusSnapshot !== 'function' ||
      !room.getStatus().ready
    ) {
      return false
    }
    if (queue.hasWorkingFolderWithin(ref.workspacePath)) {
      return false
    }
    const actors = new Set([ticket.dispatch?.leadAgentId])
    if (ticket.requester.kind === 'agent') {
      actors.add(ticket.requester.agentId)
    }
    for (const contractId of ticket.taskContractIds) {
      const contract = kernel.getWorkflowReviewContract(contractId)
      if (!contract || !['accepted', 'delivered'].includes(contract.status)) {
        return false
      }
      for (const participant of Object.values(contract.participants)) {
        if (participant.roomBinding) {
          actors.add(participant.roomBinding.agentId)
        }
      }
    }
    return !readStudioAgentActivityCandidates({
      rooms: room.repository,
      agents: source.getManagedAgentInstances(),
      queue: queue.listOpenActivity(),
      hooks: agentHookServer.getStatusSnapshot()
    }).some(
      (activity) =>
        activity.state !== 'done' &&
        (actors.has(activity.agentId) ||
          (activity.where.kind === 'session' &&
            activity.where.binding.cwd &&
            isPathInsideOrEqual(ref.workspacePath, activity.where.binding.cwd)) ||
          (activity.where.kind === 'terminal' && activity.where.worktreeId === ref.workspaceId))
    )
  }
  const removeWorktree = runtime.removeManagedWorktree
  const owner = new StudioTicketWorkspaces({
    execution: projectWorkspaces,
    ...(removeWorktree
      ? {
          retirement: {
            allowed: (ref) => canRetireStudioTicketWorktree(ref),
            // Why no force: Git itself refuses a checkout that changed after the check above.
            remove: async (_ticket, ref) => {
              await removeWorktree.call(
                runtime,
                studioWorkspaceSelector(ref.workspaceId),
                false,
                false,
                false,
                ref.hostId
              )
            }
          }
        }
      : {}),
    store: kernel.tickets,
    hosts: (ticket, leadAgentId) => {
      const ids = [
        leadAgentId,
        ...(ticket.requester.kind === 'agent' ? [ticket.requester.agentId] : [])
      ]
      return ids.map((id) => {
        const agent = source.getManagedAgentInstances().find((row) => row.id === id)
        const host = agent && managedAgentWorkspaceHost(agent.workspaceId, source)
        if (!host) {
          throw new Error('studio_ticket_workspace_host_unavailable')
        }
        return host
      })
    },
    directories: (hostId) => {
      const context = studioHostWorkspaces(source, hostId)
      if (!context) {
        throw new Error('studio_ticket_workspace_catalog_unavailable')
      }
      const get = (workspaceId: string) => {
        const scope = parseWorkspaceKey(workspaceId)
        return scope?.type === 'folder'
          ? source
              .getFolderWorkspaces?.()
              .find(
                (row) =>
                  row.id === scope.folderWorkspaceId &&
                  managedAgentWorkspaceHost(workspaceId, source) === hostId
              )
          : undefined
      }
      return {
        ensure: (ticket) =>
          context.directories.ensure(
            { kind: 'collaboration', id: ticket.ticketId },
            { kind: 'collaboration', id: ticket.ticketId, name: ticket.title }
          ),
        get,
        archive: (workspaceId) => {
          const row = get(workspaceId)
          const ticket =
            row?.studioOwner?.kind === 'collaboration'
              ? kernel.tickets.get(row.studioOwner.id)
              : null
          const ref = ticket?.workspaces?.find(
            (entry) => entry.hostId === hostId && entry.workspaceId === workspaceId
          )
          if (
            !row ||
            !ticket ||
            !ref ||
            verified.get(workspaceId) !== generation ||
            !quiet(ticket, ref)
          ) {
            throw new Error('studio_ticket_workspace_activity_unverifiable')
          }
          context.directories.archiveCollaboration(ticket.ticketId)
          verified.delete(workspaceId)
        }
      }
    },
    canArchive: async (ticket, ref) => {
      if (!runtime.listTerminals || !quiet(ticket, ref)) {
        return false
      }
      const before = generation
      const listed = await runtime.listTerminals(undefined, 1000, { requireFreshPtyLiveness: true })
      if (
        closed ||
        before !== generation ||
        listed.truncated ||
        listed.terminals.some((terminal) => !terminal.executionHostId) ||
        !listed.hostScope?.hostIds.some((hostId) => hostId === ref.hostId) ||
        listed.hostScope.omittedHostIds.some((hostId) => hostId === ref.hostId) ||
        listed.terminals.some(
          (terminal) =>
            terminal.executionHostId === ref.hostId &&
            isPathInsideOrEqual(ref.workspacePath, terminal.worktreePath) &&
            (terminal.ptyId !== null || !terminal.exitCause || terminal.orphaned)
        ) ||
        !quiet(ticket, ref)
      ) {
        return false
      }
      verified.set(ref.workspaceId, generation)
      return true
    },
    resume: () => tickets.dispatchWaiting()
  })
  const reconcile = () => {
    if (closed) {
      return
    }
    generation += 1
    const queue = existingNativeChatMessageQueue(nativeSessionAdapters)
    if (queue && queue !== subscribedQueue) {
      subscribedQueue = queue
      removeQueueListener?.()
      removeQueueListener = queue.subscribeAll(reconcile)
    }
    dirty = true
    if (reconciling) {
      return
    }
    reconciling = true
    void (async () => {
      try {
        while (dirty && !closed) {
          dirty = false
          await owner.reconcile()
        }
      } finally {
        verified.clear()
        reconciling = false
      }
    })().catch(() => console.warn('studio_ticket_workspace_archive_unavailable'))
  }
  tickets.workspaces = owner
  unsubscribers.push(
    tickets.subscribe(reconcile),
    room.repository.activityChanges.subscribe(reconcile)
  )
  if (typeof agentHookServer.subscribeStatusRowMutations === 'function') {
    unsubscribers.push(agentHookServer.subscribeStatusRowMutations(reconcile))
  }
  if (runtime.onMobileSessionTabsChanged) {
    unsubscribers.push(runtime.onMobileSessionTabsChanged(reconcile))
  }
  const close = owner.close.bind(owner)
  owner.close = () => {
    closed = true
    close()
    removeQueueListener?.()
    verified.clear()
    unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe())
  }
  reconcile()
}
