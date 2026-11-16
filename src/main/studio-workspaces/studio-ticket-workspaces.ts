import type { StudioTicket, StudioTicketWorkspace } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioWorkspaceOwner } from '../../shared/studio-workspace-owner'
import type { StudioTicketProjectWorkspaces } from './studio-ticket-project-workspaces'
import { isDeepStrictEqual } from 'node:util'

type Directory = {
  id: string
  folderPath: string
  studioOwner?: StudioWorkspaceOwner
  studioSetup?: string
  isArchived: boolean
}
type Dependencies = {
  store: Pick<StudioTicketStore, 'list' | 'get' | 'update'>
  hosts(ticket: StudioTicket, leadAgentId: string): string[]
  directories(hostId: string): {
    ensure(ticket: StudioTicket): Promise<Directory>
    get(id: string): Directory | undefined
    archive(id: string): void
  }
  canArchive(ticket: StudioTicket, workspace: StudioTicketWorkspace): Promise<boolean>
  resume(): void
  now?: () => string
  execution?: Pick<StudioTicketProjectWorkspaces, 'prepare' | 'ready'>
  /** An accepted ticket's isolated worktree: whether it is provably merged and clean, and removal. */
  retirement?: {
    allowed(workspace: StudioTicketWorkspace): Promise<boolean>
    remove(ticket: StudioTicket, workspace: StudioTicketWorkspace): Promise<void>
  }
}

/** Directory references live on the original ticket; files and ownership stay in the catalog. */
export class StudioTicketWorkspaces {
  private readonly preparing = new Map<string, Promise<void>>()
  private readonly archiving = new Map<string, Promise<void>>()
  private closed = false
  constructor(private readonly deps: Dependencies) {}

  prepare(ticket: StudioTicket, leadAgentId: string) {
    if (ticket.kind !== 'work') {
      return null
    }
    if (this.closed) {
      return 'workspace_unavailable' as const
    }
    if (ticket.projectRef && !this.deps.execution) {
      return 'workspace_unavailable' as const
    }
    let hosts: string[]
    try {
      hosts = [...new Set(this.deps.hosts(ticket, leadAgentId))]
      if (!hosts.length) {
        throw new Error('studio_ticket_workspace_host_unavailable')
      }
      if (
        hosts.every((hostId) =>
          ticket.workspaces?.some((ref) => ref.hostId === hostId && this.owned(ticket, ref))
        ) &&
        (!ticket.projectRef || this.deps.execution?.ready(ticket, leadAgentId))
      ) {
        return null
      }
    } catch {
      return 'workspace_unavailable' as const
    }
    if (!this.preparing.has(ticket.ticketId)) {
      const work = this.prepareHosts(ticket, hosts, leadAgentId).finally(() => {
        this.preparing.delete(ticket.ticketId)
      })
      this.preparing.set(ticket.ticketId, work)
    }
    return 'workspace_preparing' as const
  }

  private async prepareHosts(
    ticket: StudioTicket,
    hosts: string[],
    leadAgentId: string
  ): Promise<void> {
    try {
      const references = await Promise.all(
        hosts.map(async (hostId) => {
          const row = await this.deps.directories(hostId).ensure(ticket)
          return { hostId, workspaceId: `folder:${row.id}`, workspacePath: row.folderPath }
        })
      )
      const execution = ticket.projectRef
        ? await this.deps.execution?.prepare(ticket, leadAgentId)
        : undefined
      if (this.closed) {
        return
      }
      this.deps.store.update(ticket.ticketId, (current) =>
        current.status !== 'waiting' || !isDeepStrictEqual(current.projectRef, ticket.projectRef)
          ? current
          : {
              ...current,
              workspaces: [
                ...(current.workspaces ?? []).filter(
                  (ref) => !hosts.includes(ref.hostId) && (!execution || !ref.execution)
                ),
                ...references,
                ...(execution ? [execution] : [])
              ],
              updatedAt: this.stamp()
            }
      )
      this.deps.resume()
    } catch {
      if (!this.closed) {
        this.deps.store.update(ticket.ticketId, (current) =>
          current.status === 'waiting'
            ? {
                ...current,
                waitingReason: 'workspace_unavailable',
                updatedAt: this.stamp()
              }
            : current
        )
      }
    }
  }

  async reconcile(): Promise<void> {
    if (this.closed) {
      return
    }
    await Promise.all(
      this.deps.store
        .list()
        .filter((ticket) => ticket.status === 'accepted')
        .flatMap((ticket) =>
          (ticket.workspaces ?? []).map((ref) => {
            const key = `${ticket.ticketId}:${ref.hostId}:${ref.workspaceId}`
            const pending = this.archiving.get(key)
            if (pending) {
              return pending
            }
            const work = this.archive(ticket, ref).finally(() => {
              this.archiving.delete(key)
            })
            this.archiving.set(key, work)
            return work
          })
        )
    )
  }

  private async archive(ticket: StudioTicket, ref: StudioTicketWorkspace): Promise<void> {
    try {
      if (ref.execution) {
        await this.retire(ticket, ref)
        return
      }
      if (!this.owned(ticket, ref) || !(await this.deps.canArchive(ticket, ref)) || this.closed) {
        return
      }
      const current = this.deps.store.get(ticket.ticketId)
      if (
        current?.status !== 'accepted' ||
        current.updatedAt !== ticket.updatedAt ||
        !this.owned(current, ref)
      ) {
        return
      }
      this.deps.directories(ref.hostId).archive(ref.workspaceId)
    } catch {
      // An unavailable execution host leaves its original directory unarchived.
    }
  }

  /**
   * Why: isolated ticket worktrees are full checkouts; left behind after acceptance they hold
   * disk until someone remembers them. Only the per-ticket worktree goes, never a reused
   * workspace, and only once the ticket is still accepted and nothing is running in it.
   */
  private async retire(ticket: StudioTicket, ref: StudioTicketWorkspace): Promise<void> {
    if (
      ref.execution?.mode !== 'isolated_worktree' ||
      !this.deps.retirement ||
      !(await this.deps.retirement.allowed(ref)) ||
      !(await this.deps.canArchive(ticket, ref)) ||
      this.closed
    ) {
      return
    }
    const current = this.deps.store.get(ticket.ticketId)
    if (current?.status !== 'accepted' || current.updatedAt !== ticket.updatedAt) {
      return
    }
    await this.deps.retirement.remove(current, ref)
  }

  private owned(ticket: StudioTicket, ref: StudioTicketWorkspace): boolean {
    if (ref.execution) {
      return false
    }
    const row = this.deps.directories(ref.hostId).get(ref.workspaceId)
    return Boolean(
      row &&
      !row.isArchived &&
      row.studioSetup === 'ready' &&
      row.folderPath === ref.workspacePath &&
      row.studioOwner?.kind === 'collaboration' &&
      row.studioOwner.id === ticket.ticketId
    )
  }

  close(): void {
    this.closed = true
  }

  private stamp(): string {
    return this.deps.now?.() ?? new Date().toISOString()
  }
}
