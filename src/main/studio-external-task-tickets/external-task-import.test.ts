import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { StudioExternalTaskTickets } from './external-task-tickets'
import type { StudioExternalTaskSnapshot } from '../../shared/studio-external-task-ticket'

const folders: string[] = []
const kernels: CollaborationKernelRepository[] = []
afterEach(() => {
  kernels.splice(0).forEach((k) => k.close())
  folders.splice(0).forEach((p) => rmSync(p, { recursive: true, force: true }))
})
const context = {
  kind: 'task-source' as const,
  provider: 'github' as const,
  projectId: 'registered',
  repoId: 'repo',
  hostId: 'local' as const,
  providerIdentity: { provider: 'github' as const, owner: 'test', repo: 'repo' }
}
const input = {
  sourceContext: context,
  item: { kind: 'issue' as const, id: '7' },
  department: '开发部',
  projectRef: { projectId: 'registered', repoId: 'repo' }
}
function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'studio-external-task-'))
  folders.push(folder)
  const kernel = new CollaborationKernelRepository(join(folder, 'kernel.sqlite'))
  kernels.push(kernel)
  const snapshot: StudioExternalTaskSnapshot = {
    source: {
      kind: 'external_issue',
      context,
      item: input.item,
      providerItemId: 'immutable-7',
      url: 'https://github.example/test/repo/issues/7'
    },
    title: 'Actual title',
    body: 'Actual body',
    state: 'open',
    revision: 'r1',
    labels: [],
    comments: []
  }
  const read = vi.fn(async () => snapshot)
  const open = vi.fn(
    (ticket: Parameters<typeof kernel.tickets.create>[0]) => kernel.tickets.create(ticket).ticket
  )
  const service = new StudioExternalTaskTickets({
    store: kernel.tickets,
    tickets: { open },
    read,
    validateProject: vi.fn((ref) => {
      if (ref.projectId === 'wrong') {
        throw new Error('studio_external_task_project_unregistered')
      }
    }),
    now: () => new Date('2026-11-01T00:00:00Z')
  })
  return { service, read, open, kernel, snapshot }
}
it('imports original provider content and retries into the same durable ticket, without conflating organization scope', async () => {
  const f = fixture()
  const ticket = await f.service.import(input)
  const again = await f.service.import(input)
  expect(ticket.ticketId).toBe(again.ticketId)
  expect(f.kernel.tickets.list()).toHaveLength(1)
  expect(ticket.source.kind).toBe('external_issue')
  expect(ticket.projectId).toBeNull()
  expect(ticket.projectRef).toEqual(input.projectRef)
  expect(ticket.title).toBe('Actual title')
  expect(ticket.goal).toBe('Actual body')
  expect(ticket.requester).toEqual({ kind: 'operator' })
})
it('refuses source/provider item drift and project source mismatch before creating anything', async () => {
  const f = fixture()
  f.snapshot.source.item = { kind: 'issue', id: '8' }
  await expect(f.service.import(input)).rejects.toThrow('studio_external_task_source_changed')
  expect(f.open).not.toHaveBeenCalled()
  await expect(
    f.service.import({ ...input, projectRef: { projectId: 'wrong', repoId: 'repo' } })
  ).rejects.toThrow('studio_external_task_project_unregistered')
})
it('reads external status without overwriting the ticket status or report', async () => {
  const f = fixture()
  const ticket = await f.service.import(input)
  f.snapshot.state = 'closed'
  f.snapshot.revision = 'r2'
  const source = await f.service.readSource({ ticketId: ticket.ticketId })
  expect(source.state).toBe('closed')
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('waiting')
})

it('allows an independently registered target and coalesces incidental source project/label changes', async () => {
  const f = fixture()
  const first = await f.service.import({
    ...input,
    projectRef: { projectId: 'target-project', repoId: 'target-repo' }
  })
  f.snapshot.source.context = {
    ...context,
    projectId: 'another-source-pointer',
    accountLabel: 'Display label only'
  }
  const repeated = await f.service.import({ ...input, sourceContext: f.snapshot.source.context })
  expect(repeated.ticketId).toBe(first.ticketId)
  expect(f.kernel.tickets.list()).toHaveLength(1)
  expect(repeated.projectRef).toEqual({ projectId: 'target-project', repoId: 'target-repo' })
})
