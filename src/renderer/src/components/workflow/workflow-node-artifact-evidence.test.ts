import { describe, expect, it } from 'vitest'
import { taskBusScopeId } from '../../../../shared/agent-studio/task-bus-types'
import { taskBusAttemptScopeId } from '../../../../shared/agent-studio/workflow-artifact-scope'
import {
  WorkflowNodeDefinitionSchema,
  WorkflowNodeRunSchema,
  WorkflowRunRecordSchema,
  type WorkflowNodeDefinition,
  type WorkflowNodeRun,
  type WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import { resolveNodeArtifactEvidence } from './workflow-node-artifact-evidence'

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

const otherAgent = {
  ...agent,
  id: 'agent-2',
  workspaceId: 'workspace-2',
  workspacePath: '/other-workspace'
} satisfies ManagedAgentInstance

// The scope id a node's refs carry, derived the same way the writer derives it.
const scopeId = taskBusScopeId('task-1', 'run-1')

const artifactRef = {
  schemaVersion: 1 as const,
  refId: 'provider-artifact:aa',
  scope: { kind: 'task' as const, id: scopeId },
  kind: 'studio_file' as const,
  uri: 'file:///workspace/review-draft.json',
  mediaType: 'application/json',
  byteLength: 182,
  sha256: `sha256:${'a'.repeat(64)}` as const
}

function taskDefinition(overrides: Partial<WorkflowNodeDefinition> = {}): WorkflowNodeDefinition {
  return {
    id: 'executor',
    kind: 'task',
    title: 'Produce report',
    dependsOn: [],
    task: {
      workspaceId: 'workspace-1',
      targetAgentId: 'agent-1',
      prompt: 'Produce report',
      maxAttempts: 1
    },
    ...overrides
  } satisfies WorkflowNodeDefinition
}

function node(overrides: Partial<WorkflowNodeRun> = {}): WorkflowNodeRun {
  return {
    nodeId: 'executor',
    kind: 'task',
    status: 'completed',
    attempts: 1,
    taskId: 'task-1',
    runId: 'run-1',
    artifactRefs: [artifactRef],
    updatedAt: '2026-09-06T00:00:00.000Z',
    ...overrides
  } satisfies WorkflowNodeRun
}

function run(input: {
  nodes: WorkflowNodeRun[]
  definitions: WorkflowNodeDefinition[]
}): WorkflowRunRecord {
  return {
    schemaVersion: 1,
    workflowRunId: 'workflow-1',
    correlationId: 'correlation-1',
    status: 'running',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-1',
      title: 'Workflow',
      nodes: input.definitions
    },
    nodes: input.nodes,
    updatedAt: '2026-09-06T00:00:00.000Z'
  } satisfies WorkflowRunRecord
}

describe('node artifact evidence without a Task Bus receipt', () => {
  it('exposes the node-owned artifact as an openable path', () => {
    const [entry] = resolveNodeArtifactEvidence({
      node: node(),
      run: run({ nodes: [node()], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.reference.sha256).toBe(artifactRef.sha256)
    expect(entry?.availability).toBe('available')
    expect(entry?.localPath).toBe('/workspace/review-draft.json')
  })

  it('judges the same artifact identically regardless of Agent list order', () => {
    // Why: the previous resolver bound the workspace to the first Agent carrying a workspacePath,
    // so reordering the roster flipped the verdict for one and the same artifact.
    const input = {
      node: node({ artifactRefs: [{ ...artifactRef, uri: 'file:///other-workspace/draft.json' }] }),
      run: run({ nodes: [node()], definitions: [taskDefinition()] })
    }
    const withAgentFirst = resolveNodeArtifactEvidence({ ...input, agents: [agent, otherAgent] })
    const withOtherFirst = resolveNodeArtifactEvidence({ ...input, agents: [otherAgent, agent] })
    expect(withAgentFirst[0]?.availability).toBe('outside_workspace')
    expect(withOtherFirst[0]?.availability).toBe(withAgentFirst[0]?.availability)
  })

  it('refuses to locate when no trusted context proves the source', () => {
    // Why: with no declared task there is no workspace the artifact is known to belong to, so the
    // ref is shown as a record (missing_agent) rather than opened against an arbitrary workspace.
    const [entry] = resolveNodeArtifactEvidence({
      node: node(),
      run: run({ nodes: [node()], definitions: [] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('missing_agent')
    expect(entry?.localPath).toBeUndefined()
  })

  it('refuses to locate when the declared producer Agent is absent', () => {
    const [entry] = resolveNodeArtifactEvidence({
      node: node(),
      run: run({ nodes: [node()], definitions: [taskDefinition()] }),
      agents: []
    })
    expect(entry?.availability).toBe('missing_agent')
    expect(entry?.localPath).toBeUndefined()
  })

  it('refuses an artifact whose scope this run does not record for the node', () => {
    const foreignRef = {
      ...artifactRef,
      refId: 'provider-artifact:bb',
      scope: { kind: 'task' as const, id: 'task-run-attempt:foreign' }
    }
    const [entry] = resolveNodeArtifactEvidence({
      node: node({ artifactRefs: [foreignRef] }),
      run: run({ nodes: [node({ artifactRefs: [foreignRef] })], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('scope_mismatch')
    expect(entry?.localPath).toBeUndefined()
  })

  it('refuses to present a ref without a hash as openable evidence', () => {
    const noHash = { ...artifactRef, sha256: undefined }
    const [entry] = resolveNodeArtifactEvidence({
      node: node({ artifactRefs: [noHash] }),
      run: run({ nodes: [node({ artifactRefs: [noHash] })], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('unsupported')
    expect(entry?.localPath).toBeUndefined()
  })

  it('refuses an artifact outside the declared workspace', () => {
    const elsewhere = { ...artifactRef, uri: 'file:///elsewhere/review-draft.json' }
    const [entry] = resolveNodeArtifactEvidence({
      node: node({ artifactRefs: [elsewhere] }),
      run: run({ nodes: [node({ artifactRefs: [elsewhere] })], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('outside_workspace')
  })

  it('accepts a fan-in node aggregating a dependency artifact under the dependency scope', () => {
    // Why: completeFanInNode copies dependency refs onto the fan-in node keeping their ORIGINAL task
    // scope; judging them by the fan-in node's own (absent) task scope would reject every aggregate.
    const sourceRef = artifactRef
    const sourceNode = node({
      nodeId: 'source',
      taskId: 'task-src',
      runId: 'run-src',
      artifactRefs: [
        { ...sourceRef, scope: { kind: 'task', id: taskBusScopeId('task-src', 'run-src') } }
      ]
    })
    const fanInNode = node({
      nodeId: 'fan-in',
      kind: 'fan_in',
      taskId: undefined,
      runId: undefined,
      artifactRefs: sourceNode.artifactRefs
    })
    const [entry] = resolveNodeArtifactEvidence({
      node: fanInNode,
      run: run({
        nodes: [sourceNode, fanInNode],
        definitions: [
          taskDefinition({
            id: 'source',
            task: {
              workspaceId: 'workspace-1',
              targetAgentId: 'agent-1',
              prompt: 'p',
              maxAttempts: 1
            }
          }),
          {
            id: 'fan-in',
            kind: 'fan_in',
            title: 'Aggregate',
            dependsOn: ['source'],
            fanIn: { inputs: {}, mode: 'array', require: 'all' }
          } satisfies WorkflowNodeDefinition
        ]
      }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('available')
  })

  it('refuses a fan-in node carrying a ref from an unrelated dependency', () => {
    const unrelated = {
      ...artifactRef,
      refId: 'provider-artifact:cc',
      scope: { kind: 'task' as const, id: taskBusScopeId('task-other', 'run-other') }
    }
    const fanInNode = node({
      nodeId: 'fan-in',
      kind: 'fan_in',
      taskId: undefined,
      runId: undefined,
      artifactRefs: [unrelated]
    })
    const [entry] = resolveNodeArtifactEvidence({
      node: fanInNode,
      run: run({
        nodes: [fanInNode],
        definitions: [
          {
            id: 'fan-in',
            kind: 'fan_in',
            title: 'Aggregate',
            dependsOn: ['source'],
            fanIn: { inputs: {}, mode: 'array', require: 'all' }
          } satisfies WorkflowNodeDefinition
        ]
      }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('scope_mismatch')
  })

  it('opens a native run artifact whose refs carry the per-attempt scope', () => {
    // Why: a native dispatch writes its artifact refs under task-run-attempt:<hash>, not the plain
    // taskId:runId key. Reading only the legacy key rejected every native run's own artifact as
    // scope_mismatch — the exact receipt-absent case this surface exists to serve.
    const attemptScopeId = taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-1')
    const nativeRef = { ...artifactRef, scope: { kind: 'task' as const, id: attemptScopeId } }
    const nativeNode = node({
      dispatchId: 'dispatch-1',
      attempts: 1,
      artifactRefs: [nativeRef]
    })
    const [entry] = resolveNodeArtifactEvidence({
      node: nativeNode,
      run: run({ nodes: [nativeNode], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('available')
    expect(entry?.localPath).toBe('/workspace/review-draft.json')
  })

  it('still accepts the legacy key for a single-attempt native node', () => {
    const nativeNode = node({ dispatchId: 'dispatch-1', attempts: 1 })
    const [entry] = resolveNodeArtifactEvidence({
      node: nativeNode,
      run: run({ nodes: [nativeNode], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('available')
  })

  it('rejects a ref from a different attempt of the same task', () => {
    const otherAttempt = {
      ...artifactRef,
      scope: { kind: 'task' as const, id: taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-9') }
    }
    const nativeNode = node({ dispatchId: 'dispatch-1', attempts: 2, artifactRefs: [otherAttempt] })
    const [entry] = resolveNodeArtifactEvidence({
      node: nativeNode,
      run: run({ nodes: [nativeNode], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('scope_mismatch')
  })

  it('does not locate a matching-scope ref against an unrelated source workspace', () => {
    // Why: scope and workspace are judged as ONE source. The ref carries this task's scope but sits
    // in another declared task's workspace; pooling the workspaces would open it against the wrong
    // producer and present a cross-wired artifact as evidence.
    const elsewhere = { ...artifactRef, uri: 'file:///other-workspace/draft.json' }
    const [entry] = resolveNodeArtifactEvidence({
      node: node({ artifactRefs: [elsewhere] }),
      run: run({ nodes: [node()], definitions: [taskDefinition()] }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('outside_workspace')
  })

  it('traces a chained fan-in through more than one hop', () => {
    // Why: completeFanInNode copies refs from dependencies, and a chained fan-in's dependency is
    // itself a fan-in that copied refs from further upstream. Stopping at the first hop would reject
    // the artifact the chain exists to surface.
    const sourceRef = {
      ...artifactRef,
      scope: { kind: 'task' as const, id: taskBusScopeId('task-src', 'run-src') }
    }
    const sourceNode = node({
      nodeId: 'source',
      taskId: 'task-src',
      runId: 'run-src',
      artifactRefs: [sourceRef]
    })
    const innerFanIn = node({
      nodeId: 'inner',
      kind: 'fan_in',
      taskId: undefined,
      runId: undefined,
      artifactRefs: [sourceRef]
    })
    const outerFanIn = node({
      nodeId: 'outer',
      kind: 'fan_in',
      taskId: undefined,
      runId: undefined,
      artifactRefs: [sourceRef]
    })
    const [entry] = resolveNodeArtifactEvidence({
      node: outerFanIn,
      run: run({
        nodes: [sourceNode, innerFanIn, outerFanIn],
        definitions: [
          taskDefinition({ id: 'source' }),
          {
            id: 'inner',
            kind: 'fan_in',
            title: 'Inner',
            dependsOn: ['source'],
            fanIn: { inputs: {}, mode: 'array', require: 'all' }
          } satisfies WorkflowNodeDefinition,
          {
            id: 'outer',
            kind: 'fan_in',
            title: 'Outer',
            dependsOn: ['inner'],
            fanIn: { inputs: {}, mode: 'array', require: 'all' }
          } satisfies WorkflowNodeDefinition
        ]
      }),
      agents: [agent]
    })
    expect(entry?.availability).toBe('available')
  })

  it('returns nothing for a node that carries no artifacts', () => {
    const empty = node({ artifactRefs: [] })
    expect(
      resolveNodeArtifactEvidence({
        node: empty,
        run: run({ nodes: [empty], definitions: [taskDefinition()] }),
        agents: [agent]
      })
    ).toEqual([])
  })
})

// The cases below are the boundary probes an independent review used to reject the previous
// revision, re-expressed as formal regressions. They build fixtures by PARSING the production
// schemas, so a fixture that drifts from the real contract fails here instead of passing silently.
describe('node artifact evidence: reference membership and scope kind', () => {
  const time = '2026-10-02T00:00:00.000Z'
  const agents = ['a', 'b'].map(
    (id) =>
      ({
        id: `agent-${id}`,
        system: 'codex',
        displayName: id,
        workspaceId: `workspace-${id}`,
        workspacePath: `/workspace-${id}`,
        createdAt: time,
        lastOpenedAt: null,
        tabId: `tab-${id}`,
        providerSession: { key: 'session_id', id: `session-${id}` }
      }) satisfies ManagedAgentInstance
  )
  function taskDef(id: string, dependsOn: string[] = []): WorkflowNodeDefinition {
    return WorkflowNodeDefinitionSchema.parse({
      id,
      kind: 'task',
      title: id,
      dependsOn,
      task: {
        workspaceId: `workspace-${id}`,
        targetAgentId: `agent-${id}`,
        prompt: 'Produce artifact',
        maxAttempts: 3
      }
    })
  }
  function fanDef(id: string, dependsOn: string[]): WorkflowNodeDefinition {
    return WorkflowNodeDefinitionSchema.parse({
      id,
      kind: 'fan_in',
      title: id,
      dependsOn,
      fanIn: { inputs: {}, mode: 'array', require: 'all' }
    })
  }
  function refOf(id: string, pathId = id, scope = taskBusScopeId(`task-${id}`, `run-${id}`)) {
    return {
      schemaVersion: 1 as const,
      refId: `artifact-${id}`,
      scope: { kind: 'task' as const, id: scope },
      kind: 'studio_file' as const,
      uri: `file:///workspace-${pathId}/artifact.json`,
      mediaType: 'application/json',
      sha256: `sha256:${'a'.repeat(64)}` as const
    }
  }
  function taskNode(id: string, artifact = refOf(id)): WorkflowNodeRun {
    return WorkflowNodeRunSchema.parse({
      nodeId: id,
      kind: 'task',
      status: 'completed',
      attempts: 1,
      taskId: `task-${id}`,
      runId: `run-${id}`,
      artifactRefs: [artifact],
      updatedAt: time
    })
  }
  function fanNode(id: string, refs: ReturnType<typeof refOf>[]): WorkflowNodeRun {
    return WorkflowNodeRunSchema.parse({
      nodeId: id,
      kind: 'fan_in',
      status: 'completed',
      attempts: 1,
      artifactRefs: refs,
      updatedAt: time
    })
  }
  function auditRun(
    nodes: WorkflowNodeRun[],
    definitions: WorkflowNodeDefinition[]
  ): WorkflowRunRecord {
    return WorkflowRunRecordSchema.parse({
      schemaVersion: 1,
      workflowRunId: 'wf-audit',
      correlationId: 'correlation-audit',
      status: 'completed',
      definition: { schemaVersion: 1, workflowId: 'wf-audit', title: 'Audit', nodes: definitions },
      nodes,
      updatedAt: time
    })
  }

  it('rejects a non-task scope kind even when its id matches the task', () => {
    // Why: the main-process gate requires scope.kind === 'task'; matching on the id alone would
    // locate a workflow-scoped reference as if it were this task's result.
    const artifact = refOf('a')
    const n = WorkflowNodeRunSchema.parse({
      ...taskNode('a'),
      artifactRefs: [{ ...artifact, scope: { kind: 'workflow', id: artifact.scope.id } }]
    })
    const [entry] = resolveNodeArtifactEvidence({
      node: n,
      run: auditRun([n], [taskDef('a')]),
      agents
    })
    expect(entry?.availability).toBe('scope_mismatch')
  })

  it('rejects a fan-in artifact that the producer node never recorded', () => {
    // Why: scope+path agreement only proves a task COULD have produced the ref. A ref absent from
    // the producer's own persisted artifactRefs is not evidence this run produced it.
    const a = taskNode('a')
    const absent = {
      ...refOf('a'),
      refId: 'not-produced-by-a',
      uri: 'file:///workspace-a/other.json'
    }
    const f = fanNode('f', [absent])
    const r = auditRun([a, f], [taskDef('a'), fanDef('f', ['a'])])
    expect((a.artifactRefs ?? []).some((item) => item.refId === absent.refId)).toBe(false)
    const [entry] = resolveNodeArtifactEvidence({ node: f, run: r, agents })
    expect(entry?.availability).toBe('not_consumed')
    expect(entry?.localPath).toBeUndefined()
  })

  it('still locates a fan-in artifact the producer node did record', () => {
    const a = taskNode('a')
    const f = fanNode('f', [refOf('a')])
    const r = auditRun([a, f], [taskDef('a'), fanDef('f', ['a'])])
    const [entry] = resolveNodeArtifactEvidence({ node: f, run: r, agents })
    expect(entry?.availability).toBe('available')
  })

  it('rejects the same refId when its URI or hash differs from the recorded reference', () => {
    // Why: refId alone is not identity. A rewritten URI/hash under the same id must not pass as the
    // reference the producer recorded.
    const recorded = refOf('a')
    const a = taskNode('a', recorded)
    const rewritten = { ...recorded, uri: 'file:///workspace-a/rewritten.json' }
    const f = fanNode('f', [rewritten])
    const r = auditRun([a, f], [taskDef('a'), fanDef('f', ['a'])])
    const [entry] = resolveNodeArtifactEvidence({ node: f, run: r, agents })
    expect(entry?.availability).toBe('not_consumed')

    const rehashed = { ...recorded, sha256: `sha256:${'b'.repeat(64)}` as const }
    const f2 = fanNode('f2', [rehashed])
    const r2 = auditRun([a, f2], [taskDef('a'), fanDef('f2', ['a'])])
    const [entry2] = resolveNodeArtifactEvidence({ node: f2, run: r2, agents })
    expect(entry2?.availability).toBe('not_consumed')
  })

  it('rejects a chained fan-in reference absent from the real upstream producer', () => {
    const a = taskNode('a')
    const invented = { ...refOf('a'), refId: 'invented', uri: 'file:///workspace-a/invented.json' }
    const inner = fanNode('inner', [invented])
    const outer = fanNode('outer', [invented])
    const r = auditRun(
      [a, inner, outer],
      [taskDef('a'), fanDef('inner', ['a']), fanDef('outer', ['inner'])]
    )
    const [entry] = resolveNodeArtifactEvidence({ node: outer, run: r, agents })
    expect(entry?.availability).toBe('not_consumed')
  })
})
