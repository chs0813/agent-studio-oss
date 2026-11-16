// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { TaskBusReadModel } from '../../../../shared/agent-studio/task-bus-types'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

const navigation = vi.hoisted(() => ({
  focusAgent: vi.fn(),
  focusWorkspace: vi.fn()
}))
const providerResultRead = vi.hoisted(() => vi.fn())

vi.mock('./workflow-evidence-navigation', () => ({
  focusExistingWorkflowAgent: navigation.focusAgent,
  focusExistingWorkflowWorkspace: navigation.focusWorkspace
}))
vi.mock('./workflow-provider-result-read', () => ({
  canReadWorkflowProviderResult: () => true,
  readWorkflowProviderResult: providerResultRead
}))

import { WorkflowRunDetail } from './WorkflowRunDetail'
import { WorkflowExecutionEvidence } from './WorkflowExecutionEvidence'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const taskKey = 'task-1:run-1'
const resultRef = {
  schemaVersion: 1 as const,
  refId: 'result-1',
  scope: { kind: 'task' as const, id: taskKey },
  kind: 'provider_message' as const,
  provider: 'codex',
  sessionId: 'session-1',
  messageId: 'message-1',
  ownerAgentId: 'agent-1'
}
const artifactRef = {
  schemaVersion: 1 as const,
  refId: 'artifact-1',
  scope: { kind: 'task' as const, id: taskKey },
  kind: 'studio_file' as const,
  uri: 'file:///workspace/report.txt',
  mediaType: 'text/plain',
  sha256: `sha256:${'a'.repeat(64)}` as const
}
const agent: ManagedAgentInstance = {
  id: 'agent-1',
  system: 'codex',
  displayName: 'Codex Reviewer',
  workspaceId: 'workspace-1',
  workspacePath: '/workspace',
  createdAt: '2026-09-06T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: 'tab-1',
  providerSession: { key: 'session_id', id: 'session-1' }
}
const run: WorkflowRunRecord = {
  schemaVersion: 1,
  workflowRunId: 'workflow-run-1',
  correlationId: 'correlation-1',
  status: 'completed',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow-1',
    title: 'Evidence workflow',
    nodes: [
      {
        id: 'node-1',
        kind: 'task',
        title: 'Produce report',
        dependsOn: [],
        task: {
          workspaceId: 'workspace-1',
          targetAgentId: 'agent-1',
          prompt: 'Produce report',
          maxAttempts: 1,
          output: { mode: 'structured', schema: { type: 'object' } }
        }
      }
    ]
  },
  nodes: [
    {
      nodeId: 'node-1',
      kind: 'task',
      status: 'completed',
      attempts: 1,
      taskId: 'task-1',
      runId: 'run-1',
      resultRefs: [resultRef],
      artifactRefs: [artifactRef],
      valueRefs: [
        {
          schemaVersion: 1,
          refId: 'value-1',
          scope: { kind: 'workflow', id: 'workflow-run-1' },
          kind: 'inline_json',
          value: { ok: true }
        }
      ],
      updatedAt: '2026-09-06T00:00:00.000Z'
    }
  ],
  updatedAt: '2026-09-06T00:00:00.000Z'
}
const receipt: TaskBusReadModel = {
  taskKey,
  taskId: 'task-1',
  runId: 'run-1',
  correlationId: 'correlation-1',
  causationId: undefined,
  idempotencyKey: 'idempotency-1',
  workspaceId: 'workspace-1',
  targetAgentId: 'agent-1',
  title: 'Produce report',
  status: 'completed',
  lease: undefined,
  execution: {
    attemptId: 'attempt-1',
    runtimeId: 'runtime-1',
    transport: 'native_session',
    nativeSessionRef: 'native-session-reference',
    nativeTurnRef: 'native-turn-reference',
    state: 'terminal'
  },
  resultRefs: [resultRef],
  artifactRefs: [artifactRef],
  valueRefs: undefined,
  blockedReason: undefined,
  blockedDiagnostic: undefined,
  updatedAt: '2026-09-06T00:00:00.000Z',
  readOnly: true
}
const blockedDiagnosticReceipt: TaskBusReadModel = {
  ...receipt,
  status: 'blocked',
  blockedReason: 'native_send_failed',
  blockedDiagnostic: {
    stage: 'native_session_send',
    code: 'wake_rejected'
  }
}

let root: Root | null = null
let container: HTMLDivElement | null = null

function button(label: string): HTMLButtonElement {
  const found = [...(container?.querySelectorAll('button') ?? [])].find((entry) =>
    entry.textContent?.includes(label)
  )
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error(`button not found: ${label}`)
  }
  return found
}

describe('WorkflowRunDetail evidence navigation', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  beforeEach(() => {
    navigation.focusAgent.mockResolvedValue({ ok: true })
    navigation.focusWorkspace.mockReturnValue({ ok: true })
    providerResultRead.mockResolvedValue({
      ok: true,
      text: 'Exact provider result'
    })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        shell: {
          openInFileManager: vi.fn().mockResolvedValue({ ok: true })
        }
      }
    })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root?.unmount())
    container?.remove()
    root = null
    container = null
    vi.clearAllMocks()
  })

  it('renders exact execution evidence while keeping business acceptance unknown', async () => {
    await act(async () => {
      root?.render(
        <WorkflowRunDetail
          run={{
            ...run,
            definitionVersion: 1,
            executionPlanHash: `sha256:${'c'.repeat(64)}`
          }}
          taskByRunId={new Map([['run-1', receipt]])}
          agents={[agent]}
        />
      )
    })

    expect(container?.textContent).toContain('Machine output verified')
    expect(container?.querySelector('[data-workflow-run-plan]')).not.toBeNull()
    expect(container?.querySelector('[data-workflow-run-plan] code')?.className).toBe(
      'min-w-0 max-w-full break-all'
    )
    expect(container?.textContent).toContain('Definition version: v1')
    expect(container?.textContent).toContain(`Plan hash：sha256:${'c'.repeat(64)}`)
    expect(container?.textContent).toContain('Business acceptance: unknown')
    expect(container?.textContent).toContain('Codex Reviewer')
    expect(container?.textContent).toContain('Result · provider_message')
    expect(container?.textContent).toContain('Artifact')
    expect(container?.textContent).toContain('Debug snapshot')
    expect(container?.textContent).toContain('Declared input (read-only)')
    expect(container?.textContent).toContain('Produce report')
    expect(container?.textContent).toContain('Result · provider_message · result-1')
    expect(container?.textContent).toContain('Artifact · studio_file · artifact-1')
    expect(container?.textContent).toContain('Value · inline_json · value-1')
    expect(container?.textContent).toContain('Shows only the current persisted projection')
    expect(container?.textContent).toContain('Node · Completed · 2026-09-06T00:00:00.000Z')
    expect(container?.textContent).toContain('Task Bus · Completed · 2026-09-06T00:00:00.000Z')

    await act(async () => button('View raw result').click())
    expect(providerResultRead).toHaveBeenCalledWith(resultRef, agent)
    expect(container?.textContent).toContain('Exact provider result')

    await act(async () => button('Locate this execution session').click())
    expect(navigation.focusAgent).toHaveBeenCalledWith(agent, {
      provider: 'codex',
      sessionId: 'session-1',
      nativeSessionRef: 'native-session-reference'
    })

    await act(async () => button('Return to workspace').click())
    expect(navigation.focusWorkspace).toHaveBeenCalledWith('workspace-1')

    await act(async () => button('Show artifact').click())
    expect(window.api.shell.openInFileManager).toHaveBeenCalledWith('/workspace/report.txt')
  })

  it('shows only the redacted Task Bus dispatch diagnostic', async () => {
    await act(async () => {
      root?.render(
        <WorkflowRunDetail
          run={{
            ...run,
            status: 'blocked',
            nodes: [
              {
                ...run.nodes[0]!,
                status: 'blocked',
                failureReason: 'target_agent_not_attached'
              }
            ]
          }}
          taskByRunId={new Map([['run-1', blockedDiagnosticReceipt]])}
          agents={[agent]}
        />
      )
    })

    expect(container?.textContent).toContain(
      'Dispatch diagnostic: native_session_send/wake_rejected'
    )
    expect(container?.textContent).not.toContain('provider secret')
  })

  it('does not publish a delayed result after the evidence identity changes', async () => {
    let resolveRead!: (value: { ok: true; text: string }) => void
    providerResultRead.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRead = resolve
      })
    )
    const node = run.nodes[0]!
    await act(async () => {
      root?.render(<WorkflowExecutionEvidence node={node} receipt={receipt} agents={[agent]} />)
    })
    await act(async () => button('View raw result').click())

    const nextReference = { ...resultRef, refId: 'result-2', messageId: 'message-2' }
    await act(async () => {
      root?.render(
        <WorkflowExecutionEvidence
          node={{ ...node, resultRefs: [nextReference] }}
          receipt={{ ...receipt, resultRefs: [nextReference] }}
          agents={[agent]}
        />
      )
    })
    await act(async () => {
      resolveRead({
        ok: true,
        text: 'stale provider result'
      })
    })
    expect(container?.textContent).not.toContain('stale provider result')
  })

  it('shows explicit unavailable evidence and never falls back to another Agent', async () => {
    navigation.focusWorkspace.mockReturnValue({ ok: false, reason: 'workspace_unavailable' })
    await act(async () => {
      root?.render(
        <WorkflowRunDetail run={run} taskByRunId={new Map([['run-1', receipt]])} agents={[]} />
      )
    })

    expect(container?.textContent).toContain('Responsible Agent deleted')
    expect(container?.textContent).not.toContain('Locate this execution session')
    expect(container?.textContent).not.toContain('Show artifact')

    await act(async () => button('Return to workspace').click())
    expect(container?.textContent).toContain(
      'Target workspace was deleted or is currently unreachable'
    )
    expect(navigation.focusAgent).not.toHaveBeenCalled()
  })

  it('reports an archived or unreachable session and a deleted artifact without fallback', async () => {
    navigation.focusAgent.mockResolvedValue({ ok: false, reason: 'session_not_live' })
    vi.mocked(window.api.shell.openInFileManager).mockResolvedValue({
      ok: false,
      reason: 'not-found'
    })
    await act(async () => {
      root?.render(
        <WorkflowRunDetail run={run} taskByRunId={new Map([['run-1', receipt]])} agents={[agent]} />
      )
    })

    await act(async () => button('Locate this execution session').click())
    expect(container?.textContent).toContain(
      'Target session is archived, exited, or currently unreachable'
    )

    await act(async () => button('Show artifact').click())
    expect(container?.textContent).toContain('Artifact was deleted or is currently unreachable')
    expect(navigation.focusWorkspace).not.toHaveBeenCalled()
  })

  it('keeps native artifact sharing scoped to a locatable text artifact', async () => {
    const shareableArtifact = { ...artifactRef, mediaType: 'text/markdown' as const }
    const shareableNode = { ...run.nodes[0]!, artifactRefs: [shareableArtifact] }
    const shareableReceipt = { ...receipt, artifactRefs: [shareableArtifact] }
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <WorkflowExecutionEvidence
            node={shareableNode}
            receipt={shareableReceipt}
            agents={[agent]}
          />
        </TooltipProvider>
      )
    })

    expect(container?.querySelector('button[aria-label="Share as artifact"]')).not.toBeNull()
    expect(container?.textContent).toContain('Show artifact')
  })
})
