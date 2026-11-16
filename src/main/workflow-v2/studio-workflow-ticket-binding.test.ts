import { expect, it, vi } from 'vitest'
import { isWorkflowTicketRun } from '../../shared/agent-studio/studio-workflow-ticket-binding'
import { workflowRunsFixture } from './studio-workflow-runs.fixture'

it('requires an actual plan hash and version before proving a ticket/run binding', async () => {
  const f = workflowRunsFixture()
  try {
    const ticket = f.runs.createTicket({
      workflowId: 'method',
      version: 1,
      requestId: 'binding',
      unitId: 'dev',
      title: 'Work',
      goal: 'Goal',
      acceptance: 'Result'
    })
    const request = {
      workflowId: 'method',
      version: 1,
      workflowRunId: 'binding-run',
      correlationId: ticket.ticketId,
      ticketId: ticket.ticketId,
      expectedTicketUpdatedAt: ticket.updatedAt
    }
    const preview = f.runs.preview(request)
    if (!preview.previewHash) {
      throw new Error(preview.reasons.join(','))
    }
    await f.runs.start({ ...request, previewHash: preview.previewHash })
    await vi.waitFor(() => expect(f.native.get('binding-run')?.status).toBe('waiting_approval'))
    const current = f.kernel.tickets.get(ticket.ticketId)
    const run = f.native.get('binding-run')
    if (!current || !run || current.execution?.mode !== 'workflow') {
      throw new Error('missing source')
    }
    expect(isWorkflowTicketRun(current, run)).toBe(true)
    expect(
      isWorkflowTicketRun(
        { ...current, execution: { ...current.execution, executionPlanHash: undefined } },
        { ...run, executionPlanHash: undefined }
      )
    ).toBe(false)
    expect(isWorkflowTicketRun(current, { ...run, executionPlanHash: 'sha256:invalid' })).toBe(
      false
    )
    expect(isWorkflowTicketRun(current, { ...run, definitionVersion: undefined })).toBe(false)
    expect(isWorkflowTicketRun(current, { ...run, definitionVersion: 0 })).toBe(false)
    expect(isWorkflowTicketRun(current, { ...run, correlationId: 'other' })).toBe(false)
  } finally {
    f.close()
  }
})
