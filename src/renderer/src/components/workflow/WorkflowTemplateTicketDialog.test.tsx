// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { WorkflowDefinitionV2Record } from '../../../../shared/agent-studio/workflow-v2-types'
import { WorkflowTemplateTicketDialog } from './WorkflowTemplateTicketDialog'
import { ticketFixture } from './workflow-ticket-test-fixtures'

const record: WorkflowDefinitionV2Record = {
  definition: {
    schemaVersion: 2,
    workflowId: 'method',
    version: 4,
    lifecycle: 'published',
    title: 'Published report',
    inputSchema: { type: 'object', properties: { count: { type: 'number' } }, required: ['count'] },
    outputSchema: {},
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'finish',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z'
  }
}
beforeEach(async () => {
  await i18n.changeLanguage('en')
  useAppStore.setState({ workflowTicketLaunchDrafts: [] })
})
afterEach(cleanup)
it('creates from the immutable template and original department/project IDs, then locks the original request', async () => {
  const create = vi.fn(async () =>
    ticketFixture({ status: 'waiting', waitingReason: 'workspace_preparing' })
  )
  const start = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      workflow: {
        getV2: async () => record,
        createTicketV2: create,
        getTicketV2: async () => ticketFixture(),
        get: async () => null,
        startV2: start
      }
    }
  })
  const template = { workflowId: 'method', version: 4 }
  render(
    <WorkflowTemplateTicketDialog
      template={template}
      directory={{
        ...emptyDirectoryGovernance(),
        projects: [{ id: 'project', displayName: 'Project A' }],
        organizationUnits: [
          {
            id: 'dev',
            name: 'Development',
            kind: 'department',
            parentId: null,
            projectId: 'project'
          }
        ]
      }}
      directoryError={null}
      onClose={vi.fn()}
      onViewRun={vi.fn()}
    />
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Work order title')).toHaveProperty('value', 'Published report')
  )
  await userEvent.click(screen.getByRole('combobox', { name: 'Receiving department' }))
  await userEvent.click(screen.getByRole('option', { name: 'Development' }))
  expect(screen.getByRole('combobox', { name: 'Project' }).textContent).toContain('Project A')
  fireEvent.change(screen.getByLabelText('Goal'), { target: { value: 'Deliver report' } })
  fireEvent.change(screen.getByLabelText('Acceptance criteria'), {
    target: { value: 'Review passed' }
  })
  fireEvent.change(screen.getByLabelText('count *'), { target: { value: '3' } })
  await userEvent.click(screen.getByRole('button', { name: 'Create work order' }))
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
  expect(create.mock.calls[0]).toEqual([
    expect.objectContaining({
      ...template,
      unitId: 'dev',
      projectId: 'project',
      goal: 'Deliver report',
      acceptance: 'Review passed',
      input: { count: 3 }
    })
  ])
  expect(screen.queryByLabelText('Goal')).toBeNull()
  expect(screen.getByText('ticketId')).toBeTruthy()
  expect(start).not.toHaveBeenCalled()
})
