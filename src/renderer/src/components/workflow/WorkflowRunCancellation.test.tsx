// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import { WorkflowRunDetail } from './WorkflowRunDetail'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('Workflow Run cancellation control', () => {
  const containers: HTMLDivElement[] = []

  afterEach(() => {
    for (const container of containers) {
      container.remove()
    }
    containers.length = 0
  })

  it.each(['native_orchestration', 'n8n'] as const)(
    'offers cancellation for a running %s Run with its original owner',
    async (authority) => {
      const onCancel = vi.fn()
      const container = document.createElement('div')
      containers.push(container)
      document.body.append(container)
      const root = createRoot(container)

      await act(async () => {
        root.render(
          <WorkflowRunDetail
            run={runningRun(authority)}
            taskByRunId={new Map()}
            agents={[]}

            onCancel={onCancel}
          />
        )
      })
      const cancelButton = [...container.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Cancel run')
      )
      expect(cancelButton).toBeDefined()
      await act(async () => cancelButton?.click())
      expect(onCancel).toHaveBeenCalledTimes(1)

      await act(async () => {
        root.render(
          <WorkflowRunDetail
            run={runningRun()}
            taskByRunId={new Map()}
            agents={[]}

            onCancel={onCancel}
          />
        )
      })
      expect(container.textContent).not.toContain('Cancel run')
      root.unmount()
    }
  )
})

function runningRun(executionAuthority?: 'native_orchestration' | 'n8n'): WorkflowRunRecord {
  const now = '2026-09-16T05:00:00.000Z'
  return {
    schemaVersion: 1,
    workflowRunId: 'workflow-run-1',
    correlationId: 'correlation-1',
    ...(executionAuthority ? { executionAuthority } : {}),
    ...(executionAuthority === 'n8n'
      ? {
          n8nExecution: {
            engineConnectionId: 'engine',
            workflowId: 'original-flow',
            versionId: '11111111-1111-4111-8111-111111111111',
            executionId: 'original-execution'
          }
        }
      : {}),
    status: 'running',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-1',
      title: 'Running workflow',
      nodes: [{ id: 'task', kind: 'task', title: 'Task', dependsOn: [] }]
    },
    nodes: [{ nodeId: 'task', kind: 'task', status: 'running', attempts: 1, updatedAt: now }],
    updatedAt: now
  }
}
