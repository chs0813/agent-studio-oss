// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  WorkflowDefinition,
  WorkflowNodeRun
} from '../../../../shared/agent-studio/workflow-types'
import { WorkflowRunTimeline } from './WorkflowRunTimeline'

afterEach(cleanup)
const definition: WorkflowDefinition = {
  schemaVersion: 1,
  workflowId: 'workflow',
  title: 'Release',
  nodes: [
    {
      id: 'draft',
      kind: 'task',
      title: 'Write',
      dependsOn: [],
      task: { workspaceId: 'w', targetAgentId: 'a', prompt: 'Write', maxAttempts: 1 }
    },
    {
      id: 'gate',
      kind: 'approval',
      title: 'Publish',
      dependsOn: ['draft'],
      approvalPrompt: 'Approve external publication?'
    }
  ]
}
const gate: WorkflowNodeRun = {
  nodeId: 'gate',
  kind: 'approval',
  status: 'waiting_approval',
  attempts: 0,
  approvalId: 'approval',
  updatedAt: '2026-11-01T10:00:00Z'
}

describe('original workflow run timeline', () => {
  it('projects original node state and original approval, without inventing elapsed execution', () => {
    const decide = vi.fn()
    render(
      <WorkflowRunTimeline
        definition={definition}
        nodes={[gate]}
        agentName={() => 'Writer'}
        onOpenApproval={decide}
      />
    )
    const steps = screen.getAllByRole('listitem')
    expect(within(steps[0]).getByText('Write')).toBeTruthy()
    expect(within(steps[0]).getByText('Writer')).toBeTruthy()
    expect(steps[0].querySelector('time')).toBeNull()
    expect(within(steps[1]).getByText('Approve external publication?')).toBeTruthy()
    fireEvent.click(within(steps[1]).getByRole('button', { name: 'Open original approval queue' }))
    expect(decide).toHaveBeenCalledOnce()
    expect(screen.queryByText(/\d+\s*(seconds|minutes|秒|分钟)/)).toBeNull()
  })
})
