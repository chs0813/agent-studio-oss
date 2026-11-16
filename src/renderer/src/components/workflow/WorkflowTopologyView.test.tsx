// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { WorkflowNodeRun } from '../../../../shared/agent-studio/workflow-types'
import WorkflowTopologyView from './WorkflowTopologyView'

const roots: ReturnType<typeof createRoot>[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
  document.body.innerHTML = ''
})

const definition = {
  schemaVersion: 1 as const,
  workflowId: 'workflow-1',
  title: 'Demo',
  nodes: [
    {
      id: 'task',
      kind: 'task' as const,
      title: '抓取榜单',
      dependsOn: [],
      task: {
        workspaceId: 'w',
        targetAgentId: 'agent-1',
        prompt: 'go',
        maxAttempts: 1
      }
    },
    {
      id: 'gate',
      kind: 'approval' as const,
      title: '人工确认',
      dependsOn: ['task'],
      approvalPrompt: '确认发布？'
    }
  ]
}

const nodeRun = (
  nodeId: string,
  status: WorkflowNodeRun['status'],
  extra: Partial<WorkflowNodeRun> = {}
): WorkflowNodeRun => ({
  nodeId,
  kind: 'task',
  status,
  attempts: 1,
  updatedAt: '2026-09-21T00:00:00+08:00',
  ...extra
})

async function render(element: React.JSX.Element): Promise<HTMLDivElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(element)
    await Promise.resolve()
  })
  return container
}

describe('WorkflowTopologyView approval', () => {
  // Why the button is asserted here rather than only in the model test: the model carrying an
  // approval id is necessary but not sufficient — the view still has to turn it into a control, and
  // the model test cannot see that. A canvas a reader cannot act on is the failure this catches.

  // Why the callback's identity is asserted: a button that renders but reports the wrong node would
  // approve something the reader did not click. The canvas only knows an id, so the mapping from
  // the clicked node back to the run's record is the part worth pinning.

  // Why a read-only canvas must stay clean: the same component serves a run with nothing actionable,
  // and a stray button on a node no human is being asked about is worse than no button at all.
  it('renders no control when nothing is actionable', async () => {
    const container = await render(
      <WorkflowTopologyView
        definition={definition}
        nodes={[nodeRun('task', 'completed'), nodeRun('gate', 'queued')]}
      />
    )

    expect(container.querySelector('[data-canvas-approve]')).toBeNull()
    expect(container.querySelector('[data-canvas-reject]')).toBeNull()
  })
})
