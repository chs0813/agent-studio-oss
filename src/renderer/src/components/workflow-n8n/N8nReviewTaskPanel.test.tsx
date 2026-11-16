// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type {
  N8nReviewTaskApi,
  N8nReviewTaskView
} from '../../../../shared/workflow-n8n-review-task'
import { N8nReviewTaskPanel } from './N8nReviewTaskPanel'

vi.mock('./N8nReviewTaskForm', () => ({ N8nReviewTaskForm: () => null }))
vi.mock('@/components/workflow/WorkflowReviewDeliveryControl', () => ({
  WorkflowReviewDeliveryControl: () => null
}))
afterEach(cleanup)
describe('ticket member task status', () => {
  it.each([
    ['waiting_followup', /等待追加回合|Waiting for supplementary turn/],
    ['awaiting_lead', /待负责人审核|Awaiting lead review/],
    ['accepted', /负责人已验收|Accepted by lead/],
    ['cancelled', /任务已取消|Task cancelled/]
  ] as const)('shows %s instead of the old workflow promotion state', async (phase, label) => {
    const task: N8nReviewTaskView = {
      contractId: 'member-task',
      projectId: null,
      roomId: 'room',
      ticketId: 'ticket',
      title: '成员任务',
      coordinatorAgentId: 'lead',
      executorAgentId: 'worker',
      reviewerAgentId: 'lead',
      round: 0,
      maxRework: 2,
      intentStatus: 'dispatched',
      workflowRunId: 'run',
      runStatus: 'completed',
      contractStatus: null,
      workflowId: 'workflow',
      executionId: null,
      engineConnectionId: null,
      error: null,
      ticketState: { phase }
    }
    const api: N8nReviewTaskApi = {
      options: async () => ({ projects: [], rooms: [] }),
      list: async () => [task],
      create: vi.fn(),
      resume: vi.fn()
    }
    render(<N8nReviewTaskPanel api={api} openExecution={vi.fn()} />)
    expect(await screen.findByText(label)).toBeTruthy()
    expect(screen.getByText('ticket')).toBeTruthy()
  })
})
