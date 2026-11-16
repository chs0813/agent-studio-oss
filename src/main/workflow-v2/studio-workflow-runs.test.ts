import { expect, it, vi } from 'vitest'
import { workflowRunsFixture } from './studio-workflow-runs.fixture'
import { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import { StudioWorkflowRuns } from './studio-workflow-runs'

function requestFor(f: ReturnType<typeof workflowRunsFixture>, requestId = 'request') {
  const ticket = f.runs.createTicket({
    workflowId: 'method',
    version: 1,
    requestId,
    unitId: 'dev',
    title: 'Ship change',
    goal: 'Goal',
    acceptance: 'Original results'
  })
  const request = {
    workflowId: 'method',
    version: 1,
    workflowRunId: `run-${requestId}`,
    correlationId: ticket.ticketId,
    ticketId: ticket.ticketId,
    expectedTicketUpdatedAt: ticket.updatedAt
  }
  const preview = f.runs.preview(request)
  if (!preview.previewHash) {
    throw new Error(preview.reasons.join(','))
  }
  return { ticket, request, start: { ...request, previewHash: preview.previewHash } }
}

it('runs an authored method through original ticket, isolated native tasks, WP16 and result feedback', async () => {
  const f = workflowRunsFixture()
  try {
    const ticket = f.runs.createTicket({
      workflowId: 'method',
      version: 1,
      requestId: 'request',
      unitId: 'dev',
      title: 'Ship change',
      goal: 'Keep {{literal}} goal',
      acceptance: 'Reviewed original results'
    })
    expect(ticket.status).toBe('open')
    expect(ticket.source).toEqual({ kind: 'user' })
    expect(f.deliver).not.toHaveBeenCalled()
    const request = {
      workflowId: 'method',
      version: 1,
      workflowRunId: 'run',
      correlationId: ticket.ticketId,
      ticketId: ticket.ticketId,
      expectedTicketUpdatedAt: ticket.updatedAt
    }
    const preview = f.runs.preview(request)
    expect(preview.reasons).toEqual([])
    if (!preview.previewHash) {
      throw new Error('missing preview')
    }
    const start = { ...request, previewHash: preview.previewHash }
    await Promise.all([f.runs.start(start), f.runs.start(start)])
    await vi.waitFor(() => expect(f.native.get('run')?.status).toBe('waiting_approval'))
    const attention = f.repository.listAttentionItems('dev-room').find((item) => {
      const event = f.repository.getEventById('dev-room', item.source.id)
      return event?.workflowApprovalAction?.workflowRunId === 'run'
    })
    if (!attention) {
      throw new Error('missing WP16 gate')
    }
    f.approvals.decide({ roomId: 'dev-room', attentionId: attention.id, decision: 'approve' })
    await vi.waitFor(() => expect(f.native.get('run')?.status).toBe('completed'))
    await vi.waitFor(() => expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('delivered'))
    expect(f.createSession).toHaveBeenCalledTimes(2)
    expect(f.sendWithReceipt).toHaveBeenCalledTimes(2)
    const sends = f.sendWithReceipt.mock.calls
    expect(new Set(sends.map(([binding]) => binding.sessionId)).size).toBe(2)
    expect(sends.every(([binding]) => binding.model === 'native-current')).toBe(true)
    expect(
      sends.every(
        ([binding, prompt]) =>
          binding.sessionId.startsWith('child-') && prompt.includes('{{literal}}')
      )
    ).toBe(true)
    expect(f.instances.map((agent) => agent.providerSession?.id)).toEqual([
      'private-lead',
      'private-eng'
    ])
    expect(
      f.native
        .get('run')
        ?.nodes.filter((node) => node.kind === 'task')
        .every((node) => node.resultRefs?.length === 1)
    ).toBe(true)
    await f.runs.start(start)
    expect(f.sendWithReceipt).toHaveBeenCalledTimes(2)
    f.tickets.review(
      { kind: 'operator' },
      { ticketId: ticket.ticketId, verdict: 'return', note: 'Revise result' }
    )
    f.runs.reconcile()
    expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('open')
  } finally {
    f.close()
  }
})

it('takes automation origin only from its original internal caller and preserves template in execution', () => {
  const f = workflowRunsFixture()
  try {
    const input = {
      workflowId: 'method',
      version: 1,
      requestId: 'automation-run',
      unitId: 'dev',
      title: 'Scheduled work',
      goal: 'Goal',
      acceptance: 'Done'
    }
    const origin = {
      kind: 'automation',
      automationId: 'scheduled-owner',
      scheduledFor: 1000
    } as const
    const ticket = f.runs.createTicket(input, origin)
    expect(ticket.source).toEqual(origin)
    expect(ticket.execution).toMatchObject({
      mode: 'workflow',
      workflowId: 'method',
      definitionVersion: 1
    })
    expect(() => f.runs.createTicket(input)).toThrow('studio_workflow_ticket_identity_conflict')
    expect(() =>
      f.runs.createTicket({ ...input, requestId: 'renderer-claim', source: origin })
    ).toThrow()
  } finally {
    f.close()
  }
})

it('reports an original provider failure without retrying an uncertain turn or delivering the ticket', async () => {
  const f = workflowRunsFixture()
  try {
    const { ticket, start } = requestFor(f)
    f.sendWithReceipt.mockRejectedValueOnce(new Error('transport_lost'))
    await f.runs.start(start)
    await vi.waitFor(() => expect(f.native.get(start.workflowRunId)?.status).toBe('failed'))
    expect(f.sendWithReceipt).toHaveBeenCalledOnce()
    expect(f.kernel.tickets.get(ticket.ticketId)).toMatchObject({
      status: 'open',
      report: expect.stringContaining('failed')
    })
    await f.runs.start(start)
    expect(f.sendWithReceipt).toHaveBeenCalledOnce()
  } finally {
    f.close()
  }
})

it('projects original cancellation into the ticket without inventing a delivery', async () => {
  const f = workflowRunsFixture()
  try {
    const { ticket, start } = requestFor(f)
    await f.runs.start(start)
    await vi.waitFor(() =>
      expect(f.native.get(start.workflowRunId)?.status).toBe('waiting_approval')
    )
    const attention = f.repository
      .listAttentionItems('dev-room')
      .find(
        (item) =>
          f.repository.getEventById('dev-room', item.source.id)?.workflowApprovalAction
            ?.workflowRunId === start.workflowRunId
      )
    if (!attention) {
      throw new Error('missing original gate')
    }
    await f.native.cancel({ workflowRunId: start.workflowRunId, actorId: 'studio:local-user' })
    expect(f.repository.getAttentionItem('dev-room', attention.id)?.status).toBe('resolved')
    expect(
      f.approvals.decide({ roomId: 'dev-room', attentionId: attention.id, decision: 'approve' })
    ).toBe('already_handled')
    expect(f.approvals.decision('dev-room', attention.id)).toBeNull()
    expect(f.kernel.tickets.get(ticket.ticketId)).toMatchObject({
      status: 'open',
      report: expect.stringContaining('cancelled')
    })
    expect(f.sendWithReceipt).toHaveBeenCalledOnce()
  } finally {
    f.close()
  }
})

it('recovers a pending original approval and prepared child identities without creating replacement sessions', async () => {
  const f = workflowRunsFixture()
  let recovered: StudioWorkflowRuns | null = null
  try {
    const { ticket, start } = requestFor(f)
    await f.runs.start(start)
    await vi.waitFor(() =>
      expect(f.native.get(start.workflowRunId)?.status).toBe('waiting_approval')
    )
    f.runs.close()
    const native = new NativeWorkflowExecutionAuthority({
      ...f.nativeDependencies,
      onRunSettled: (id) => recovered?.observe(id)
    })
    native.reconcileInterruptedRuns()
    recovered = new StudioWorkflowRuns({ ...f.dependencies, native })
    recovered.reconcile()
    const attention = f.repository
      .listAttentionItems('dev-room')
      .find(
        (item) =>
          f.repository.getEventById('dev-room', item.source.id)?.workflowApprovalAction
            ?.workflowRunId === start.workflowRunId
      )
    if (!attention) {
      throw new Error('missing recovered gate')
    }
    f.approvals.decide({ roomId: 'dev-room', attentionId: attention.id, decision: 'approve' })
    await vi.waitFor(() => expect(native.get(start.workflowRunId)?.status).toBe('completed'))
    expect(f.createSession).toHaveBeenCalledTimes(2)
    expect(f.sendWithReceipt).toHaveBeenCalledTimes(2)
    expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('delivered')
  } finally {
    recovered?.close()
    f.close()
  }
})

it('rejects a changed directory preview before creating a child session or native run', async () => {
  const f = workflowRunsFixture()
  try {
    const { start } = requestFor(f)
    f.directory.revision += 1
    await expect(f.runs.start(start)).rejects.toThrow('studio_workflow_preview_changed')
    expect(f.createSession).not.toHaveBeenCalled()
    expect(f.native.list()).toEqual([])
  } finally {
    f.close()
  }
})

it('retains ticket identity after an uncertain creation and does not create a replacement on retry', async () => {
  const f = workflowRunsFixture()
  try {
    const { ticket, start } = requestFor(f)
    f.createSession.mockRejectedValueOnce(new Error('creation_response_lost'))
    await expect(f.runs.start(start)).rejects.toThrow('creation_response_lost')
    const bound = f.kernel.tickets.get(ticket.ticketId)
    if (!bound) {
      throw new Error('missing bound ticket')
    }
    expect(bound?.execution?.mode === 'workflow' ? bound.execution.workflowRunId : null).toBe(
      start.workflowRunId
    )
    const retry = { ...start, expectedTicketUpdatedAt: bound.updatedAt }
    const { previewHash: _previewHash, ...retryRequest } = retry
    expect(f.runs.preview(retryRequest).reasons).toEqual([
      'workflow_native_session_creation_unconfirmed'
    ])
    await expect(f.runs.start(retry)).rejects.toThrow(
      'workflow_native_session_creation_unconfirmed'
    )
    expect(f.createSession).toHaveBeenCalledOnce()
    expect(f.sendWithReceipt).not.toHaveBeenCalled()
    expect(f.native.list()).toEqual([])
  } finally {
    f.close()
  }
})

it('journals a created child but blocks dispatch if the original target changes during creation', async () => {
  const f = workflowRunsFixture()
  try {
    const { start } = requestFor(f)
    f.createSession.mockImplementationOnce(async () => {
      const agent = f.instances.find((entry) => entry.id === 'eng')
      if (agent) {
        agent.disabled = true
      }
      return { runtimeSessionId: 'created-before-target-change' }
    })
    await expect(f.runs.start(start)).rejects.toThrow('workflow_target_agent_unavailable:first')
    expect(f.createSession).toHaveBeenCalledOnce()
    expect(f.sendWithReceipt).not.toHaveBeenCalled()
    expect(f.native.list()).toEqual([])
  } finally {
    f.close()
  }
})
