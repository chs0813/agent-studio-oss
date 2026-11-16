// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { taskBusScopeId } from '../../../../shared/agent-studio/task-bus-types'
import {
  WorkflowNodeRunSchema,
  WorkflowRunRecordSchema
} from '../../../../shared/agent-studio/workflow-types'
import type { ArtifactRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import type {
  WorkflowNodeDefinition,
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

const openInFileManager = vi.fn().mockResolvedValue({ ok: true })

vi.mock('@/components/artifacts/ArtifactPublishButton', () => ({
  ArtifactPublishButton: () => null
}))

import { WorkflowNodeArtifacts } from './WorkflowNodeArtifacts'
import { revealResultMessage } from './workflow-artifact-presentation'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const agent = {
  id: 'agent-1',
  system: 'codex',
  displayName: 'Codex',
  workspaceId: 'workspace-1',
  workspacePath: '/workspace',
  createdAt: '2026-09-06T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: 'tab-1',
  providerSession: { key: 'session_id', id: 'session-1' }
} satisfies ManagedAgentInstance

const scopeId = taskBusScopeId('task-1', 'run-1')

const artifact = {
  schemaVersion: 1 as const,
  refId: 'provider-artifact:aa',
  scope: { kind: 'task' as const, id: scopeId },
  kind: 'studio_file' as const,
  uri: 'file:///workspace/review-draft.json',
  mediaType: 'application/json',
  byteLength: 182,
  sha256: `sha256:${'a'.repeat(64)}` as const
}

const secondArtifact = {
  ...artifact,
  refId: 'provider-artifact:bb',
  uri: 'file:///workspace/second.json'
}

const node = {
  nodeId: 'executor',
  kind: 'task',
  status: 'completed',
  attempts: 1,
  taskId: 'task-1',
  runId: 'run-1',
  artifactRefs: [artifact],
  updatedAt: '2026-09-06T00:00:00.000Z'
} satisfies WorkflowNodeRun

const definition = {
  id: 'executor',
  kind: 'task',
  title: 'Produce report',
  dependsOn: [],
  task: {
    workspaceId: 'workspace-1',
    targetAgentId: 'agent-1',
    prompt: 'Produce report',
    maxAttempts: 1
  }
} satisfies WorkflowNodeDefinition

const run = {
  schemaVersion: 1,
  workflowRunId: 'workflow-1',
  correlationId: 'correlation-1',
  status: 'running',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow-1',
    title: 'Workflow',
    nodes: [definition]
  },
  nodes: [node],
  updatedAt: '2026-09-06T00:00:00.000Z'
} satisfies WorkflowRunRecord

let container: HTMLDivElement
let root: Root
const render = (ui: React.ReactElement) => {
  act(() => {
    root.render(<TooltipProvider>{ui}</TooltipProvider>)
  })
}
const buttonFor = (label: RegExp) =>
  [...container.querySelectorAll('button')].find((candidate) =>
    label.test(candidate.textContent ?? '')
  )

const renderReferences = (references: ArtifactRef[]) => {
  const currentNode = WorkflowNodeRunSchema.parse({ ...node, artifactRefs: references })
  const currentRun = WorkflowRunRecordSchema.parse({ ...run, nodes: [currentNode] })
  render(<WorkflowNodeArtifacts run={currentRun} node={currentNode} agents={[agent]} />)
}
const replacementArtifact = () => ({
  ...artifact,
  uri: 'file:///workspace/replacement.json',
  sha256: `sha256:${'b'.repeat(64)}`
})

// A reveal outcome renders as a muted span inside an artifact row; this finds it without matching
// the availability label ("Responsible Agent deleted") that would otherwise collide.
const REVEAL_PATTERN =
  /deleted or is currently unreachable|not absolute|cannot be opened from this machine|Unable to open target/i

const DOM_revealIn = (row: HTMLElement): boolean =>
  [...row.querySelectorAll('span.text-muted-foreground')].some((span) =>
    REVEAL_PATTERN.test(span.textContent ?? '')
  )

const findRevealMessage = (host: HTMLElement): string | null => {
  const spans = [
    ...host.querySelectorAll('[data-workflow-node-artifacts] span.text-muted-foreground')
  ]
  const match = spans
    .map((span) => span.textContent ?? '')
    .find((text) => REVEAL_PATTERN.test(text))
  return match ?? null
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('api', { shell: { openInFileManager } })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  vi.unstubAllGlobals()
  act(() => root.unmount())
  container.remove()
})

describe('WorkflowNodeArtifacts', () => {
  it('drops a pending response when the same refId changes URI/hash without a timestamp change', async () => {
    let complete: ((value: { ok: true }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    renderReferences([artifact])
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })
    renderReferences([replacementArtifact()])
    if (!complete) {
      throw new Error('Pending response was not captured')
    }
    await act(async () => {
      complete?.({ ok: true })
    })
    expect(container.textContent).not.toContain(revealResultMessage('opened'))
  })

  it('clears completed feedback when the same refId represents a different artifact', async () => {
    renderReferences([artifact])
    openInFileManager.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })
    expect(container.textContent).toContain(revealResultMessage('opened'))
    renderReferences([replacementArtifact()])
    expect(container.textContent).not.toContain(revealResultMessage('opened'))
  })

  it.each(['__proto__', 'constructor', 'toString'])(
    'supports schema-valid refId %s',
    async (refId) => {
      renderReferences([{ ...artifact, refId }])
      openInFileManager.mockResolvedValueOnce({ ok: true })
      await act(async () => {
        buttonFor(/Show artifact|显示产物|打开产物/)!.click()
      })
      expect(openInFileManager).toHaveBeenCalledWith('/workspace/review-draft.json')
      expect(container.textContent).toContain(revealResultMessage('opened'))
    }
  )

  it('does not revive a pending response after a reference is removed and restored', async () => {
    let complete: ((value: { ok: true }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    renderReferences([artifact])
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })
    renderReferences([])
    renderReferences([artifact])
    if (!complete) {
      throw new Error('Pending response was not captured')
    }
    await act(async () => {
      complete?.({ ok: true })
    })
    expect(container.textContent).not.toContain(revealResultMessage('opened'))
    openInFileManager.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })
    expect(container.textContent).toContain(revealResultMessage('opened'))
  })

  it('keeps another artifact request valid when only one reference changes', async () => {
    let complete: ((value: { ok: true }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    renderReferences([artifact, secondArtifact])
    const buttons = [...container.querySelectorAll('button')]
    await act(async () => {
      buttons[1]!.click()
    })
    renderReferences([replacementArtifact(), secondArtifact])
    if (!complete) {
      throw new Error('Pending response was not captured')
    }
    await act(async () => {
      complete?.({ ok: true })
    })
    const rows = [...container.querySelectorAll('[data-workflow-node-artifacts] > div')]
    expect(rows[0]!.textContent).not.toContain(revealResultMessage('opened'))
    expect(rows[1]!.textContent).toContain(revealResultMessage('opened'))
  })

  it('renders an openable control bound to the artifact sha256 when no receipt exists', () => {
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    expect(container.querySelector('[data-workflow-node-artifacts]')).not.toBeNull()
    expect(container.textContent).toContain('a'.repeat(8))
    expect(container.textContent).toMatch(/Artifact|产物/)
  })

  it('opens the artifact in the file manager from the rendered control', async () => {
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    const button = buttonFor(/Show artifact|显示产物|打开产物/)
    expect(button).toBeTruthy()
    await act(async () => {
      button!.click()
    })
    expect(openInFileManager).toHaveBeenCalledWith('/workspace/review-draft.json')
  })

  it('renders nothing when the node carries no artifacts', () => {
    const empty = { ...node, artifactRefs: [] } satisfies WorkflowNodeRun
    render(<WorkflowNodeArtifacts run={{ ...run, nodes: [empty] }} node={empty} agents={[agent]} />)
    expect(container.querySelector('[data-workflow-node-artifacts]')).toBeNull()
  })

  it('shows a distinct message for each shell failure reason', async () => {
    for (const [reason, expected] of [
      ['not-absolute', /not absolute|not absolute path|non-absolute|不是绝对/i],
      ['not-found', /deleted or is currently unreachable|已删除|无法访问/i],
      ['remote-runtime-unsupported', /remote runtime|cannot be opened from this machine|远程/i],
      ['launch-failed', /Unable to open target|无法打开|回退/i]
    ] as const) {
      openInFileManager.mockResolvedValueOnce({ ok: false, reason })
      render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
      await act(async () => {
        buttonFor(/Show artifact|显示产物|打开产物/)!.click()
      })
      expect(container.textContent).toMatch(expected)
      act(() => root.unmount())
      container.remove()
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
    }
  })

  it('reports a failure when the IPC promise rejects outright', async () => {
    openInFileManager.mockRejectedValueOnce(new Error('channel closed'))
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })
    expect(container.textContent).toMatch(/Unable to open target|无法打开|回退/)
  })

  it('keeps one artifact result from appearing beside another artifact', async () => {
    const twoNodes = { ...node, artifactRefs: [artifact, secondArtifact] } satisfies WorkflowNodeRun
    render(
      <WorkflowNodeArtifacts run={{ ...run, nodes: [twoNodes] }} node={twoNodes} agents={[agent]} />
    )
    const buttons = [...container.querySelectorAll('button')].filter((candidate) =>
      /Show artifact|显示产物|打开产物/.test(candidate.textContent ?? '')
    )
    expect(buttons).toHaveLength(2)
    openInFileManager.mockResolvedValueOnce({ ok: false, reason: 'not-found' })
    await act(async () => {
      buttons[0]!.click()
    })
    const rows = [
      ...container.querySelectorAll<HTMLElement>('[data-workflow-node-artifacts] > div')
    ]
    const firstRowHasMessage = DOM_revealIn(rows[0]!)
    const secondRowHasMessage = DOM_revealIn(rows[1]!)
    expect(firstRowHasMessage).toBe(true)
    expect(secondRowHasMessage).toBe(false)
  })

  it('drops a slow reply whose node the viewer already left, even on returning to it', async () => {
    // Why: the row key stops a message rendering on the wrong row, but a reply still in flight when
    // the node changes must not be stored at all — otherwise navigating back to the node revives a
    // result the viewer saw for a stale interaction.
    let resolveReveal: (value: { ok: boolean; reason?: string }) => void = () => {}
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReveal = resolve
        })
    )
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })

    // Leave for another node before the reply lands.
    const otherNode = {
      ...node,
      nodeId: 'reviewer',
      updatedAt: '2026-09-06T01:00:00.000Z'
    } satisfies WorkflowNodeRun
    render(
      <WorkflowNodeArtifacts
        run={{ ...run, nodes: [otherNode] }}
        node={otherNode}
        agents={[agent]}
      />
    )

    // The stale reply resolves after the viewer left.
    await act(async () => {
      resolveReveal({ ok: false, reason: 'not-found' })
    })

    // Return to the original node: no message from the abandoned interaction may appear.
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    expect(findRevealMessage(container)).toBeNull()
  })

  it('keeps the newest result for one artifact when an earlier request resolves late', async () => {
    // Why: the node epoch does not change between two clicks on the SAME artifact, so without a
    // per-artifact sequence the slower (earlier) reply would overwrite the newer result.
    let resolveOld: ((value: { ok: false; reason: 'not-found' }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        })
    )
    openInFileManager.mockResolvedValueOnce({ ok: true })
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    const button = buttonFor(/Show artifact|显示产物|打开产物/)!
    await act(async () => {
      button.click()
    })
    await act(async () => {
      button.click()
    })
    expect(container.textContent).toContain(revealResultMessage('opened'))

    // The first click's reply lands last; it must not replace the newer success.
    await act(async () => {
      resolveOld!({ ok: false, reason: 'not-found' })
    })
    expect(container.textContent).toContain(revealResultMessage('opened'))
  })

  it('gives each artifact its own result when both are located', async () => {
    // Why: locating B must not erase A's feedback; each ref owns its own entry.
    const second = {
      ...artifact,
      refId: 'provider-artifact:bb',
      uri: 'file:///workspace/second.json'
    }
    const twoNodes = { ...node, artifactRefs: [artifact, second] } satisfies WorkflowNodeRun
    render(
      <WorkflowNodeArtifacts run={{ ...run, nodes: [twoNodes] }} node={twoNodes} agents={[agent]} />
    )
    const buttons = [...container.querySelectorAll('button')].filter((candidate) =>
      /Show artifact|显示产物|打开产物/.test(candidate.textContent ?? '')
    )
    expect(buttons).toHaveLength(2)
    openInFileManager.mockResolvedValueOnce({ ok: true })
    openInFileManager.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      buttons[0]!.click()
    })
    await act(async () => {
      buttons[1]!.click()
    })
    const rows = [
      ...container.querySelectorAll<HTMLElement>('[data-workflow-node-artifacts] > div')
    ]
    expect(rows[0]!.textContent).toContain(revealResultMessage('opened'))
    expect(rows[1]!.textContent).toContain(revealResultMessage('opened'))
  })

  it('drops a superseded reply from an earlier request for the other artifact', async () => {
    // Why: a per-artifact sequence must not let one artifact's late reply cancel the OTHER
    // artifact's legitimate concurrent request.
    const second = {
      ...artifact,
      refId: 'provider-artifact:bb',
      uri: 'file:///workspace/second.json'
    }
    const twoNodes = { ...node, artifactRefs: [artifact, second] } satisfies WorkflowNodeRun
    let resolveB: ((value: { ok: true }) => void) | undefined
    openInFileManager.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveB = resolve
        })
    )
    openInFileManager.mockResolvedValueOnce({ ok: true })
    render(
      <WorkflowNodeArtifacts run={{ ...run, nodes: [twoNodes] }} node={twoNodes} agents={[agent]} />
    )
    const buttons = [...container.querySelectorAll('button')].filter((candidate) =>
      /Show artifact|显示产物|打开产物/.test(candidate.textContent ?? '')
    )
    // B is requested first and is still in flight when A completes.
    await act(async () => {
      buttons[1]!.click()
    })
    await act(async () => {
      buttons[0]!.click()
    })
    await act(async () => {
      resolveB!({ ok: true })
    })
    const rows = [
      ...container.querySelectorAll<HTMLElement>('[data-workflow-node-artifacts] > div')
    ]
    expect(rows[0]!.textContent).toContain(revealResultMessage('opened'))
    expect(rows[1]!.textContent).toContain(revealResultMessage('opened'))
  })

  it('does not carry a previous node result onto a newly rendered node', async () => {
    render(<WorkflowNodeArtifacts run={run} node={node} agents={[agent]} />)
    openInFileManager.mockResolvedValueOnce({ ok: false, reason: 'not-found' })
    await act(async () => {
      buttonFor(/Show artifact|显示产物|打开产物/)!.click()
    })
    // The reveal message is present for the node it was raised on.
    expect(findRevealMessage(container)).not.toBeNull()

    // A different node renders its own row with no message from the previous node.
    const otherNode = {
      ...node,
      nodeId: 'reviewer',
      updatedAt: '2026-09-06T01:00:00.000Z'
    } satisfies WorkflowNodeRun
    render(
      <WorkflowNodeArtifacts
        run={{ ...run, nodes: [otherNode] }}
        node={otherNode}
        agents={[agent]}
      />
    )
    expect(findRevealMessage(container)).toBeNull()
  })
})
