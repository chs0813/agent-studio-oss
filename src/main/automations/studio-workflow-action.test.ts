import { expect, it, vi } from 'vitest'
import { workflowRunsFixture } from '../workflow-v2/studio-workflow-runs.fixture'
import { member } from '../studio-tickets/studio-ticket.fixture'
import { hour, monday8, studioAutomationFixture } from './studio-automation-actions.fixture'

it('keeps one original ticket pending until native admission is ready, then follows WP16', async () => {
  const native = workflowRunsFixture()
  try {
    const f = studioAutomationFixture(native.runs, native.dependencies.organization)
    f.state.automations[0] = {
      ...f.state.automations[0]!,
      action: {
        type: 'run_workflow',
        target: { kind: 'role', roleId: 'dev-eng' },
        workflowId: 'method',
        version: 1,
        title: 'Ship',
        goal: 'Original results',
        acceptance: 'Reviewed'
      }
    }
    const preview = vi.spyOn(native.runs, 'preview').mockReturnValueOnce({
      ready: false,
      reasons: ['workspace_preparing'],
      previewHash: null,
      directoryRevision: 1,
      targets: []
    })
    await f.tick(monday8 + 2 * hour)
    const retained = f.state.automationRuns[0]!
    expect(retained.status).toBe('pending')
    expect(retained.ticketId).toBeTruthy()
    expect(native.kernel.tickets.get(retained.ticketId!)?.assignee).toEqual({
      kind: 'role',
      roleId: 'dev-eng'
    })
    expect(native.kernel.tickets.get(retained.ticketId!)?.status).toBe('waiting')
    expect(native.createSession).not.toHaveBeenCalled()
    native.repository.putMember(member('dev-room', 'eng'))
    native.tickets.dispatchWaiting()
    await f.actions.reconcile(f.runs)
    expect(f.state.automationRuns[0]?.status).toBe('pending')
    expect(native.createSession).not.toHaveBeenCalled()
    await f.actions.reconcile(f.runs)
    expect(f.state.automationRuns[0]?.error).toBeNull()
    expect(f.state.automationRuns[0]).toMatchObject({
      id: retained.id,
      ticketId: retained.ticketId,
      status: 'dispatched'
    })
    const runId = f.state.automationRuns[0]!.workflowRunId!
    await vi.waitFor(() => expect(native.native.get(runId)?.status).toBe('waiting_approval'))
    const attention = native.repository
      .listAttentionItems('dev-room')
      .find(
        (item) =>
          native.repository.getEventById('dev-room', item.source.id)?.workflowApprovalAction
            ?.workflowRunId === runId
      )
    if (!attention) {
      throw new Error('missing original WP16 gate')
    }
    native.approvals.decide({ roomId: 'dev-room', attentionId: attention.id, decision: 'approve' })
    await vi.waitFor(() =>
      expect(native.kernel.tickets.get(retained.ticketId!)?.status).toBe('delivered')
    )
    expect(
      native.kernel.tickets.list().filter((ticket) => ticket.execution?.mode === 'workflow')
    ).toHaveLength(1)
    expect(native.kernel.tickets.get(retained.ticketId!)?.source).toEqual({
      kind: 'automation',
      automationId: f.state.automations[0]!.id,
      scheduledFor: retained.scheduledFor
    })
    expect(native.createSession).toHaveBeenCalledTimes(2)
    expect(native.sendWithReceipt).toHaveBeenCalledTimes(2)
    expect(preview).toHaveBeenCalledTimes(2)
  } finally {
    native.close()
  }
})
