import { expect, it, vi } from 'vitest'
import type { StudioTicket } from '../../shared/studio-ticket'
import { StudioTicketSchema, StudioTicketWorkspaceSchema } from '../../shared/studio-ticket'
import { StudioTicketWorkspaces } from './studio-ticket-workspaces'

function fixture(execution?: ConstructorParameters<typeof StudioTicketWorkspaces>[0]['execution']) {
  let ticket = StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: 'ticket-d2',
    kind: 'work',
    parentTicketId: null,
    title: 'Cross department',
    goal: 'Share outputs',
    acceptance: 'Readable',
    priority: 'normal',
    department: 'Development',
    unitId: null,
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'inspection', eventId: 'inspection' },
    status: 'waiting',
    waitingReason: null,
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: '2026-10-31T00:00:00.000Z',
    updatedAt: '2026-10-31T00:00:00.000Z'
  })
  const rows = new Map<
    string,
    {
      id: string
      folderPath: string
      studioOwner: { kind: 'collaboration'; id: string }
      studioSetup: 'ready'
      isArchived: boolean
    }
  >()
  const gates = new Map<string, () => void>()
  const ensure = vi.fn(async (hostId: string) => {
    await new Promise<void>((resolve) => gates.set(hostId, resolve))
    const row = {
      id: `folder-${hostId}`,
      folderPath: '/same/path',
      studioOwner: { kind: 'collaboration' as const, id: ticket.ticketId },
      studioSetup: 'ready' as const,
      isArchived: false
    }
    rows.set(hostId, row)
    return row
  })
  const archive = vi.fn((hostId: string) => {
    const row = rows.get(hostId)
    if (row) {
      row.isArchived = true
    }
  })
  const resume = vi.fn()
  const idle = vi.fn(async () => false)
  const owner = new StudioTicketWorkspaces({
    execution,
    store: {
      list: () => [ticket],
      get: () => ticket,
      update: (_id, change) => (ticket = change(ticket))
    },
    hosts: () => ['local', 'ssh:remote'],
    directories: (hostId) => ({
      ensure: () => ensure(hostId),
      get: () => rows.get(hostId),
      archive: () => archive(hostId)
    }),
    canArchive: idle,
    resume,
    now: () => '2026-10-31T01:00:00.000Z'
  })
  return {
    owner,
    ticket: () => ticket,
    set: (patch: Partial<StudioTicket>) => (ticket = { ...ticket, ...patch }),
    ensure,
    archive,
    resume,
    idle,
    gates,
    rows
  }
}

it('waits for one original directory per execution host and resumes dispatch only once', async () => {
  const f = fixture()
  expect(f.owner.prepare(f.ticket(), 'lead')).toBe('workspace_preparing')
  f.owner.prepare(f.ticket(), 'lead')
  expect(f.ensure).toHaveBeenCalledTimes(2)
  f.gates.get('local')?.()
  f.gates.get('ssh:remote')?.()
  await vi.waitFor(() => expect(f.resume).toHaveBeenCalledTimes(1))
  expect(f.ticket().workspaces).toEqual([
    { hostId: 'local', workspaceId: 'folder:folder-local', workspacePath: '/same/path' },
    { hostId: 'ssh:remote', workspaceId: 'folder:folder-ssh:remote', workspacePath: '/same/path' }
  ])
  expect(f.owner.prepare(f.ticket(), 'lead')).toBeNull()
  expect(f.ensure).toHaveBeenCalledTimes(2)
  f.owner.close()
})

it('does not claim projectRef is ready when only collaboration directories can be prepared', () => {
  const f = fixture()
  f.set({
    projectRef: {
      projectId: 'registered-project',
      repoId: 'registered-repo',
      workspaceMode: 'isolated_worktree'
    }
  })
  expect(f.owner.prepare(f.ticket(), 'lead')).toBe('workspace_unavailable')
  expect(f.ensure).not.toHaveBeenCalled()
})

it('persists both collaboration and project execution references before resuming and never archives an execution directory', async () => {
  const ref = StudioTicketWorkspaceSchema.parse({
    hostId: 'local',
    workspaceId: 'repo::/owned-task',
    workspacePath: '/owned-task',
    execution: { agentId: 'lead', projectId: 'project', repoId: 'repo', mode: 'isolated_worktree' }
  })
  const prepare = vi.fn(async () => ref)
  const f = fixture({
    prepare,
    ready: (ticket) => !!ticket.workspaces?.some((workspace) => workspace.execution)
  })
  f.set({
    projectRef: { projectId: 'project', repoId: 'repo', workspaceMode: 'isolated_worktree' }
  })
  expect(f.owner.prepare(f.ticket(), 'lead')).toBe('workspace_preparing')
  f.gates.get('local')?.()
  f.gates.get('ssh:remote')?.()
  await vi.waitFor(() => expect(f.resume).toHaveBeenCalledOnce())
  expect(f.ticket().workspaces).toHaveLength(3)
  expect(f.owner.prepare(f.ticket(), 'lead')).toBeNull()
  expect(prepare).toHaveBeenCalledOnce()
  f.set({ status: 'accepted' })
  f.idle.mockResolvedValue(true)
  await f.owner.reconcile()
  expect(f.archive).toHaveBeenCalledTimes(2)
})

it('never archives an accepted ticket while activity is unavailable and keeps files when idle', async () => {
  const f = fixture()
  f.owner.prepare(f.ticket(), 'lead')
  f.gates.get('local')?.()
  f.gates.get('ssh:remote')?.()
  await vi.waitFor(() => expect(f.resume).toHaveBeenCalledOnce())
  f.set({ status: 'accepted' })
  await f.owner.reconcile()
  expect(f.archive).not.toHaveBeenCalled()
  f.idle.mockResolvedValue(true)
  await f.owner.reconcile()
  expect(f.archive).toHaveBeenCalledTimes(2)
  expect([...f.rows.values()].every((row) => row.isArchived)).toBe(true)
  expect([...f.rows.values()].every((row) => row.folderPath === '/same/path')).toBe(true)
  f.owner.close()
})

it('retains a waiting ticket on directory failure without recursive retries', async () => {
  const f = fixture()
  f.ensure.mockRejectedValue(new Error('host_unavailable'))
  f.owner.prepare(f.ticket(), 'lead')
  await vi.waitFor(() => expect(f.ticket().waitingReason).toBe('workspace_unavailable'))
  expect(f.resume).not.toHaveBeenCalled()
  expect(f.ticket().dispatch).toBeNull()
  f.owner.close()
})

it('does not archive when the ticket changes while the execution owner is checking', async () => {
  const f = fixture()
  f.owner.prepare(f.ticket(), 'lead')
  f.gates.get('local')?.()
  f.gates.get('ssh:remote')?.()
  await vi.waitFor(() => expect(f.resume).toHaveBeenCalledOnce())
  f.set({ status: 'accepted' })
  f.idle.mockImplementation(async () => {
    f.set({ status: 'open' })
    return true
  })
  await f.owner.reconcile()
  expect(f.archive).not.toHaveBeenCalled()
  f.owner.close()
})
