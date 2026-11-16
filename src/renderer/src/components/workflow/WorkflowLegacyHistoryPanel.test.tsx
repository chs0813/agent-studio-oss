// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { TaskBusListResult } from '../../../../shared/agent-studio/task-bus-types'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { WorkflowLegacyHistoryPanel as WorkflowWorkspacePage } from './WorkflowLegacyHistoryPanel'
import { BusinessDetailsProvider, BusinessDetailsTarget } from '@/app-shell/business-details-slot'
import { useAppStore } from '@/store'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const agent: ManagedAgentInstance = {
  id: 'agent-openclaw',
  system: 'openclaw',
  displayName: 'OpenClaw P0',
  workspaceId: 'global-floating-terminal',
  workspacePath: null,
  createdAt: '2026-08-27T10:00:00.000Z',
  lastOpenedAt: '2026-08-27T10:00:00.000Z',
  tabId: 'tab-openclaw'
}

const blockedRun: WorkflowRunRecord = {
  schemaVersion: 1,
  workflowRunId: 'workflow-run-blocked',
  correlationId: 'workflow-correlation-blocked',
  definitionVersion: 1,
  executionPlanHash: `sha256:${'b'.repeat(64)}`,
  status: 'blocked',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow-blocked',
    title: 'Blocked workflow',
    nodes: [
      {
        id: 'task-1',
        kind: 'task',
        title: 'Recoverable task',
        dependsOn: [],
        task: {
          workspaceId: agent.workspaceId,
          targetAgentId: agent.id,
          prompt: 'Recover this task',
          maxAttempts: 2
        }
      }
    ]
  },
  nodes: [
    {
      nodeId: 'task-1',
      kind: 'task',
      status: 'blocked',
      attempts: 1,
      taskId: 'task-bus-task-1',
      runId: 'task-bus-run-1',
      idempotencyKey: 'task-bus-idempotency-1',
      failureReason: 'target_agent_not_attached',
      resultRefs: [],
      artifactRefs: [],
      valueRefs: [],
      updatedAt: '2026-08-27T10:00:00.000Z'
    }
  ],
  updatedAt: '2026-08-27T10:00:00.000Z'
}

function taskBus(dispatchEnabled: boolean): TaskBusListResult {
  return {
    enabled: true,
    dispatchEnabled,
    generatedAt: '2026-08-27T10:00:00.000Z',
    source: 'studio-task-ledger',
    deliveryModel: 'at-least-once-with-idempotent-consumer',
    tasks: []
  }
}

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  recover: vi.fn(),
  agents: vi.fn(),
  listV2: vi.fn(),
  getV2: vi.fn(),
  runV2: vi.fn()
}))

const mountedRoots: Root[] = []

function installApi(dispatchEnabled: boolean, agents: ManagedAgentInstance[] = [agent]): void {
  mocks.list.mockResolvedValue([])
  // Why the default is an empty list rather than an unmocked spy: the page now loads the
  // definitions for its left pane alongside the runs, so a test that only cares about runs still
  // has to answer for them. An unmocked spy resolves to undefined and breaks the load.
  mocks.listV2.mockResolvedValue([])
  mocks.getV2.mockResolvedValue(null)
  mocks.agents.mockResolvedValue(agents)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      taskBus: { list: vi.fn().mockResolvedValue(taskBus(dispatchEnabled)) },
      workflow: {
        list: mocks.list,
        // Why the base api carries it: the page loads the definitions for its left pane on every
        // load, so a test that never touches V2 still has to expose the call or the load throws and
        // the page falls into its error state instead of rendering.
        listV2: mocks.listV2,
        getV2: mocks.getV2,
        runV2: mocks.runV2,
        approve: mocks.approve,
        reject: mocks.reject,
        recover: mocks.recover
      },
      managedAgents: { list: mocks.agents }
    }
  })
}

async function renderWorkflowPage(withDetailsShell = false): Promise<HTMLDivElement> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  mountedRoots.push(root)
  await act(async () => {
    root.render(
      withDetailsShell ? (
        <BusinessDetailsProvider>
          <WorkflowWorkspacePage />
          <BusinessDetailsTarget />
        </BusinessDetailsProvider>
      ) : (
        <WorkflowWorkspacePage />
      )
    )
    await Promise.resolve()
  })
  return container
}

describe('WorkflowWorkspacePage', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await i18n.changeLanguage('zh')
  })

  afterEach(async () => {
    await act(async () => {
      for (const root of mountedRoots.splice(0)) {
        root.unmount()
      }
    })
    document.body.innerHTML = ''
    Reflect.deleteProperty(window, 'api')
    useAppStore.getState().clearPendingWorkflowRunId()
  })

  it('opens the exact run requested from a related Room workflow notice', async () => {
    installApi(true)
    const relatedRun = { ...blockedRun, workflowRunId: 'workflow-run-related' }
    mocks.list.mockResolvedValue([blockedRun, relatedRun])
    useAppStore.getState().openWorkflowPage(relatedRun.workflowRunId)

    const container = await renderWorkflowPage()
    expect(
      container
        .querySelector(`[data-workflow-run-id="${relatedRun.workflowRunId}"]`)
        ?.getAttribute('aria-pressed')
    ).toBe('true')
    expect(useAppStore.getState().pendingWorkflowRunId).toBeNull()
  })

  it('shows a persistent notice when the linked Room run is absent', async () => {
    installApi(true)
    mocks.list.mockResolvedValue([blockedRun])
    useAppStore.getState().openWorkflowPage('workflow-run-missing')

    const container = await renderWorkflowPage()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '关联的工作流运行未找到'
    )
    expect(useAppStore.getState().pendingWorkflowRunId).toBeNull()
  })

  it('keeps the canvas central while run selection updates the sole right details target', async () => {
    installApi(true)
    const secondRun = { ...blockedRun, workflowRunId: 'workflow-run-second' }
    mocks.list.mockResolvedValue([blockedRun, secondRun])
    const container = await renderWorkflowPage(true)
    for (const id of [
      blockedRun.workflowRunId,
      secondRun.workflowRunId,
      blockedRun.workflowRunId
    ]) {
      await act(async () => {
        container.querySelector<HTMLButtonElement>(`[data-workflow-run-id="${id}"]`)?.click()
      })
      expect(container.querySelectorAll('[data-workflow-context-id]')).toHaveLength(1)
      expect(
        container
          .querySelector('[data-business-details-target] [data-workflow-context-id]')
          ?.getAttribute('data-workflow-context-id')
      ).toBe(id)
      expect(container.querySelector('[data-workflow-panel] [data-workflow-context-id]')).toBeNull()
      expect(container.querySelector('[data-workflow-topology]')).not.toBeNull()
    }
    expect(mocks.runV2).not.toHaveBeenCalled()
    expect(mocks.recover).not.toHaveBeenCalled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it('refreshes an advancing run until its original approval state appears on the canvas', async () => {
    installApi(true)
    const approvalNode = {
      nodeId: 'approval-1',
      kind: 'approval' as const,
      status: 'queued' as const,
      attempts: 0,
      approvalId: 'approval-test',
      resultRefs: [],
      artifactRefs: [],
      valueRefs: [],
      updatedAt: '2026-08-27T10:00:00.000Z'
    }
    const running: WorkflowRunRecord = {
      ...blockedRun,
      status: 'running',
      definition: {
        ...blockedRun.definition,
        nodes: [
          ...blockedRun.definition.nodes,
          {
            id: 'approval-1',
            kind: 'approval',
            title: 'Approve',
            dependsOn: ['task-1'],
            approvalPrompt: 'Continue?'
          }
        ]
      },
      nodes: [blockedRun.nodes[0], approvalNode]
    }
    const waiting: WorkflowRunRecord = {
      ...running,
      status: 'waiting_approval',
      nodes: [running.nodes[0], { ...approvalNode, status: 'waiting_approval' }],
      updatedAt: '2026-08-27T10:00:01.000Z'
    }
    mocks.list.mockResolvedValueOnce([running]).mockResolvedValue([waiting])
    const container = await renderWorkflowPage()
    expect(container.querySelector('[data-canvas-approve]')).toBeNull()

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2_200))
    })
    expect(
      container.querySelector(
        '[data-canvas-node="approval-1"][data-canvas-status="waiting_approval"]'
      )
    ).not.toBeNull()
  })

  it('exposes unavailable Workflow capabilities as an accessible error state', async () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {}
    })
    const container = await renderWorkflowPage()

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Studio 工作流不可用')
    expect(container.querySelector('[role="alert"]')?.getAttribute('aria-live')).toBe('assertive')
    expect(container.querySelector('[data-workflow-loading]')).toBeNull()
  })
})
