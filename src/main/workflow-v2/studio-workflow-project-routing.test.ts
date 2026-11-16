import { expect, it, vi } from 'vitest'
import { workflowRunsFixture } from './studio-workflow-runs.fixture'
import { installWorkflowProjectRouting } from './studio-workflow-project-routing.fixture'

async function readyProjectTicket(
  f: ReturnType<typeof workflowRunsFixture>,
  project: ReturnType<typeof installWorkflowProjectRouting>
) {
  const ticket = f.runs.createTicket({
    workflowId: 'method',
    version: 1,
    requestId: 'project-work',
    unitId: 'dev',
    title: 'Project work',
    goal: 'Use registered project',
    acceptance: 'Original result',
    projectRef: project.projectRef
  })
  expect(ticket.status).toBe('waiting')
  await vi.waitFor(() =>
    expect(f.runs.getTicket({ ticketId: ticket.ticketId })?.status).toBe('open')
  )
  const ready = f.runs.getTicket({ ticketId: ticket.ticketId })
  if (!ready) {
    throw new Error('missing original ticket')
  }
  const request = {
    workflowId: 'method',
    version: 1,
    workflowRunId: 'project-run',
    correlationId: ticket.ticketId,
    ticketId: ticket.ticketId,
    expectedTicketUpdatedAt: ready.updatedAt
  }
  const preview = f.runs.preview(request)
  expect(preview.reasons).toEqual([])
  if (!preview.previewHash) {
    throw new Error('missing project preview')
  }
  return { ticket: ready, start: { ...request, previewHash: preview.previewHash } }
}

it('runs original native nodes in the WP8 task worktree while preserving private workspace and session identities', async () => {
  const f = workflowRunsFixture()
  try {
    const project = installWorkflowProjectRouting(f)
    const { ticket, start } = await readyProjectTicket(f, project)
    expect(ticket.projectId).toBeNull()
    await f.runs.start(start)
    await vi.waitFor(() => expect(f.native.get('project-run')?.status).toBe('waiting_approval'))
    const firstSession = f.native.readNodeSession('project-run', 'first')
    expect(firstSession).toMatchObject({
      executionHostId: 'local',
      binding: { cwd: project.taskPath, sourceSessionId: 'private-eng' }
    })
    expect(f.native.readNodeSession('project-run', 'last')).toBeNull()
    if (!firstSession) {
      throw new Error('missing bound original node session')
    }
    firstSession.binding.sessionId = 'mutated-view-only'
    expect(f.native.readNodeSession('project-run', 'first')?.binding.sessionId).not.toBe(
      'mutated-view-only'
    )
    const attention = f.repository
      .listAttentionItems('dev-room')
      .find(
        (item) =>
          f.repository.getEventById('dev-room', item.source.id)?.workflowApprovalAction
            ?.workflowRunId === 'project-run'
      )
    if (!attention) {
      throw new Error('missing original approval')
    }
    f.approvals.decide({ roomId: 'dev-room', attentionId: attention.id, decision: 'approve' })
    await vi.waitFor(() => expect(f.native.get('project-run')?.status).toBe('completed'))
    expect(f.native.readNodeSession('project-run', 'last')?.binding.cwd).toBe(project.taskPath)
    expect(project.create).toHaveBeenCalledOnce()
    expect(
      f.sendWithReceipt.mock.calls.every(
        ([binding]) => binding.cwd === project.taskPath && binding.sessionId.startsWith('child-')
      )
    ).toBe(true)
    expect(
      f.instances.every(
        (agent) => agent.workspacePath === f.cwd && agent.workspaceId === 'global-floating-terminal'
      )
    ).toBe(true)
    expect(f.runs.getTicket({ ticketId: ticket.ticketId })?.artifacts).toHaveLength(2)
  } finally {
    f.close()
  }
})

it('refuses a host change after preview before creating or sending a native child turn', async () => {
  const f = workflowRunsFixture()
  try {
    const project = installWorkflowProjectRouting(f)
    const { start } = await readyProjectTicket(f, project)
    project.setTaskHost('ssh:other')
    await expect(f.runs.start(start)).rejects.toThrow(
      'studio_ticket_workspace_binding_unverifiable'
    )
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.sendWithReceipt).not.toHaveBeenCalled()
    expect(f.native.list()).toEqual([])
  } finally {
    f.close()
  }
})
