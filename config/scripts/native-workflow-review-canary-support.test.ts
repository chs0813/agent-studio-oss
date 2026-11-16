import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { WorkflowDefinitionV2 } from '../../src/shared/agent-studio/workflow-v2-types'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG
} from '../../src/shared/agent-studio/workflow-artifact-contract'
import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import { WorkflowV2Compiler } from '../../src/main/workflow-v2/workflow-v2-compiler'
import {
  HistoricalWorkflowRepository,
  seedHistoricalWorkflowVersion
} from '../../src/main/workflow-v2/historical-workflow-version.fixture'
import { prepareReviewIntentPlan } from '../../src/main/workflow/workflow-review-intent-policy'
import {
  verifyReviewCanaryArtifact,
  verifyReviewCanaryArtifactFromRun
} from './native-workflow-review-canary-artifact'
import {
  REVIEW_CANARY_DRAFT_FILE,
  createReviewCanarySessions,
  reviewCanaryDefinition,
  reviewCanaryReadiness
} from './native-workflow-review-canary-support'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'

const NOW = '2026-09-28T00:00:00.000Z'

function agent(id: string, system: ManagedAgentInstance['system']): ManagedAgentInstance {
  return {
    id,
    system,
    displayName: id,
    workspaceId: 'global-floating-terminal',
    workspacePath: '/tmp/review-canary',
    tabId: `tab-${id}`,
    createdAt: NOW,
    lastOpenedAt: NOW,
    providerSession: {
      key: system === 'codex' ? 'session_id' : 'conversation_id',
      id: `${id}-session`
    },
    providerSessionLifecycle: 'durable'
  }
}

/** Publishes the canary graph for real and returns what the production admission gate needs. */
function publish(definition: WorkflowDefinitionV2) {
  const kernel = new HistoricalWorkflowRepository(':memory:')
  const published = seedHistoricalWorkflowVersion({
    repository: kernel,
    compiler: new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()),
    definition
  })
  return { kernel, published }
}

const agents = [
  agent('coordinator', 'codex'),
  agent('executor', 'codex'),
  agent('reviewer', 'grok')
]
const managed = { getManagedAgentInstances: () => agents }

function intentFor(workflowId: string, planHash: string) {
  return {
    schemaVersion: 1 as const,
    intentId: 'intent',
    contractId: 'contract',
    round: 0,
    workflowId,
    definitionVersion: 1,
    executionPlanHash: planHash,
    correlationId: 'correlation',
    roomId: 'room',
    coordinator: {
      actorId: 'studio:managed-agent:coordinator',
      systemId: 'codex',
      sessionId: 'coordinator-session',
      roomBinding: {
        agentId: 'coordinator',
        membershipEpoch: 1,
        capabilityEpoch: 1,
        claimId: 'claim',
        ownerRef: `native-owner:v1:${'a'.repeat(64)}`
      }
    },
    executorAgentId: 'executor',
    reviewerAgentId: 'reviewer',
    maxRework: 2,
    idempotencyKey: 'setup',
    createdAt: NOW
  }
}

describe('three-role review canary graph', () => {
  it('is admitted by the production review admission gate unchanged', () => {
    const definition = reviewCanaryDefinition({
      workflowId: 'review-canary',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      now: NOW
    })
    const { kernel, published } = publish(definition)
    const plan = prepareReviewIntentPlan(
      intentFor('review-canary', published.planHash!),
      kernel,
      managed
    )
    expect([...plan.admittedTargets.keys()].sort()).toEqual(['executor', 'reviewer'])
    expect(plan.plan.definitionVersion).toBe(1)
  })

  it('admits the fixed business task through the same production gate', () => {
    const definition = reviewCanaryDefinition({
      workflowId: 'review-canary-business',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      businessTask: true,
      now: NOW
    })
    const { kernel, published } = publish(definition)
    const plan = prepareReviewIntentPlan(
      intentFor('review-canary-business', published.planHash!),
      kernel,
      managed
    )
    expect([...plan.admittedTargets.keys()].sort()).toEqual(['executor', 'reviewer'])
    // The graph shape is what the gate checks; the task text must not have changed it.
    const executor = definition.nodes.find((node) => node.id === 'executor')!
    const reviewer = definition.nodes.find((node) => node.id === 'reviewer')!
    // The executor carries exactly one round-scoped input binding; the value is supplied from
    // outside the run by main, so the same frozen graph can feed round 0 and every rework round.
    expect(executor.config.bindings).toEqual({ roundInput: { kind: 'review_round_input' } })
    expect(String(executor.config.promptTemplate)).toContain('{{roundInput}}')
    expect(reviewer.config.bindings).toEqual({
      draft: { kind: 'node_output', nodeId: 'executor', port: 'result' }
    })
    expect(String(executor.config.promptTemplate)).toContain('Douchat')
    expect(String(reviewer.config.promptTemplate)).toContain('{{draft}}')
    expect(reviewer.config.output).toMatchObject({
      source: 'artifact_json',
      schema: {
        properties: {
          receivedDraft: { type: 'object', required: ['kind', 'sha256'] },
          reasons: {
            anyOf: [
              { type: 'string', minLength: 1, maxLength: 10_000 },
              { type: 'array', items: { type: 'string', minLength: 1, maxLength: 10_000 } }
            ]
          }
        }
      }
    })
    expect(String(reviewer.config.promptTemplate)).toContain('review-verdict.json')
    expect(String(reviewer.config.promptTemplate)).toContain('JSON.stringify')
    expect(String(reviewer.config.promptTemplate)).not.toContain('不得调用任何工具')
    // The injected requirement must NOT be present before the test control injects it.
    expect(String(executor.config.promptTemplate)).not.toContain('[R5]')
  })

  it('routes the injected requirement to the reviewer, never the executor prompt', () => {
    const injected = '补充「独立浏览器与整机隔离的区别及不能据此推导的能力」'
    const definition = reviewCanaryDefinition({
      workflowId: 'review-canary-business-injected',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      businessTask: true,
      injectedRequirement: injected,
      now: NOW
    })
    const executor = String(
      definition.nodes.find((node) => node.id === 'executor')!.config.promptTemplate
    )
    const reviewer = String(
      definition.nodes.find((node) => node.id === 'reviewer')!.config.promptTemplate
    )
    // The executor must not be told [R5] up front: it can only learn it from the round input main
    // derives from the reviewer's reasons, which is what makes the rework leg genuine.
    expect(executor).not.toContain('[R5]')
    expect(executor).not.toContain('独立浏览器与整机隔离的区别')
    // The reviewer, which checks the full list, does see it — so a genuinely missing [R5] is a real
    // rejection rather than a scripted verdict.
    expect(reviewer).toContain('[R5]')
    expect(reviewer).toContain('独立浏览器与整机隔离的区别')
    for (const capability of ['文件系统隔离', '网络出口隔离', '宿主进程权限隔离', '整机操作能力']) {
      expect(reviewer).toContain(capability)
      expect(executor).not.toContain(capability)
    }
    expect(reviewer).toContain('已逐项解释则按实质内容评判')
    const custom = reviewCanaryDefinition({
      workflowId: 'review-canary-custom-injected',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      businessTask: true,
      injectedRequirement: '补充迁移限制',
      now: NOW
    })
    expect(
      String(custom.nodes.find((node) => node.id === 'reviewer')!.config.promptTemplate)
    ).not.toContain('R5 的具体检查')
  })

  it('leaves the synthetic canary prompt byte-identical when no business task is requested', () => {
    const definition = reviewCanaryDefinition({
      workflowId: 'review-canary-default',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      now: NOW
    })
    const executor = String(
      definition.nodes.find((node) => node.id === 'executor')!.config.promptTemplate
    )
    expect(executor.startsWith('First create exactly one file named review-draft.json')).toBe(true)
    expect(executor).not.toContain('Douchat')
    expect(executor).not.toContain('[R1]')
  })

  it('is rejected when the reviewer stops answering with a verdict', () => {
    const definition = reviewCanaryDefinition({
      workflowId: 'review-canary-bad',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      now: NOW
    })
    // Still a valid agent_task config, but no longer a reviewer verdict: the admission gate,
    // not the descriptor schema, is what must refuse it.
    definition.nodes.find((node) => node.id === 'reviewer')!.config.output = {
      mode: 'structured',
      schema: { type: 'object' }
    }
    const { kernel, published } = publish(definition)
    expect(() =>
      prepareReviewIntentPlan(intentFor('review-canary-bad', published.planHash!), kernel, managed)
    ).toThrow('room_review_graph_denied')
  })

  it('reports a zero-provider readiness verdict', () => {
    const readiness = reviewCanaryReadiness()
    expect(readiness.ready).toBe(true)
    expect(readiness.providerRequests).toBe(0)
    expect(readiness.blockers).toEqual([])
  })

  it('declares the product artifact handoff contract so a durable ref can be derived', () => {
    const definition = reviewCanaryDefinition({
      workflowId: 'review-canary-artifact',
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      now: NOW
    })
    const output = definition.nodes.find((node) => node.id === 'executor')!.config.output
    if (!output || typeof output !== 'object' || Array.isArray(output)) {
      throw new Error('executor_output_missing')
    }
    const schema = output.schema
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      throw new Error('executor_output_schema_missing')
    }
    expect(schema[WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]).toBe(WORKFLOW_ARTIFACT_PATH_FIELD)
    expect(schema.required).toContain(WORKFLOW_ARTIFACT_PATH_FIELD)
  })
})

describe('review canary artifact gate', () => {
  const draft = { title: 'Draft', body: 'One sentence.', artifactPath: REVIEW_CANARY_DRAFT_FILE }

  // A fresh directory per case: no shared mutable file, so one failing assertion cannot decide
  // the outcome of the next one.
  const fixture = (onDisk: unknown = draft) => {
    const directory = mkdtempSync(join(tmpdir(), 'review-canary-artifact-'))
    const bytes = Buffer.from(JSON.stringify(onDisk), 'utf8')
    writeFileSync(join(directory, REVIEW_CANARY_DRAFT_FILE), bytes)
    const sha256 = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    return {
      directory,
      bytes,
      sha256,
      reference: {
        refId: 'provider-artifact:fixture',
        uri: `file://${join(directory, REVIEW_CANARY_DRAFT_FILE)}`,
        sha256,
        byteLength: bytes.byteLength
      }
    }
  }
  const taskResult = (refs: unknown) => JSON.stringify({ artifactRefs: refs })
  const verify = (directory: string, result: string) =>
    verifyReviewCanaryArtifact({
      taskResult: result,
      workingDirectory: directory,
      fileName: REVIEW_CANARY_DRAFT_FILE,
      expectedDraft: draft
    })

  it('accepts a reference whose hash, length and bytes match the reviewed draft', () => {
    const f = fixture()
    const verified = verify(f.directory, taskResult([f.reference]))
    expect(verified.durableRefId).toBe('provider-artifact:fixture')
    expect(verified.actualSha256).toBe(f.sha256)
  })

  it('fails closed when the executor declared no artifact reference', () => {
    const f = fixture()
    expect(() => verify(f.directory, taskResult([]))).toThrow('canary_review_artifact_ref_missing')
  })

  it('rejects a neighboring directory that shares the workspace path prefix', () => {
    const f = fixture()
    const neighbor = `${f.directory}-neighbor`
    mkdirSync(neighbor)
    const uri = join(neighbor, REVIEW_CANARY_DRAFT_FILE)
    writeFileSync(uri, f.bytes)
    expect(() => verify(f.directory, taskResult([{ ...f.reference, uri }]))).toThrow(
      'canary_review_artifact_outside_workspace'
    )
  })

  it('rejects malformed artifact references before reading a file', () => {
    const f = fixture()
    expect(() => verify(f.directory, taskResult([{ uri: 42 }]))).toThrow()
  })

  it('rejects a reference whose hash disagrees with the bytes on disk', () => {
    const f = fixture()
    const forged = { ...f.reference, sha256: `sha256:${'0'.repeat(64)}` }
    expect(() => verify(f.directory, taskResult([forged]))).toThrow(
      'canary_review_artifact_hash_mismatch'
    )
  })

  it('rejects bytes that differ from the draft the reviewer saw', () => {
    // The reference is internally consistent - it hashes the bytes on disk - so only the
    // comparison against the reviewed draft can reject it.
    const f = fixture({ title: 'Other', body: 'A different draft.' })
    expect(() => verify(f.directory, taskResult([f.reference]))).toThrow(
      'canary_review_artifact_content_mismatch'
    )
  })

  it('requires the reference to have reached the durable workflow artifact registry', () => {
    const f = fixture()
    const authority = { getNodeExecutionIdentity: () => ({ taskId: 'task-1' }) }
    const orchestrationDb = { getTask: () => ({ result: taskResult([f.reference]) }) }
    const call = (
      getArtifactMetadata: Parameters<
        typeof verifyReviewCanaryArtifactFromRun
      >[0]['workflowArtifacts']['getArtifactMetadata']
    ) =>
      verifyReviewCanaryArtifactFromRun({
        authority,
        orchestrationDb,
        workflowArtifacts: { getArtifactMetadata },
        workflowRunId: 'run-1',
        workingDirectory: f.directory,
        expectedDraft: draft
      })
    expect(() => call(() => null)).toThrow('canary_review_artifact_unregistered')
    const metadata = (sha256: string, scope: { kind: string; id: string }) => ({
      artifactId: f.reference.refId,
      uri: f.reference.uri,
      mediaType: 'application/json',
      byteLength: f.bytes.byteLength,
      sha256,
      scope
    })
    expect(() => call(() => metadata(f.sha256, { kind: 'task', id: 'scope-1' }))).toThrow(
      'canary_review_artifact_registry_scope_mismatch'
    )
    expect(() =>
      call(() => metadata(`sha256:${'0'.repeat(64)}`, { kind: 'workflow', id: 'run-1' }))
    ).toThrow('canary_review_artifact_registry_hash_mismatch')
    const registered = call(() =>
      metadata(f.sha256.slice('sha256:'.length), { kind: 'workflow', id: 'run-1' })
    )
    expect(registered.registeredWorkflowRunId).toBe('run-1')
    expect(registered.mediaType).toBe('application/json')
  })
})

describe('review canary reviewer model wiring', () => {
  it('threads the reviewer model into the grok session binding, never the codex one', () => {
    // Why this matters: the adapter launches the CLI with --model binding.model, so a
    // reviewer model that never reaches session/new leaves every reviewer turn on the
    // CLI default — a model-selection change could never be observed.
    const created: { agent: string; model: unknown }[] = []
    const adapter = (agent: 'codex' | 'grok'): NativeSessionAdapter => ({
      capabilities: {
        resume: false,
        createSession: true,
        send: false,
        abort: false,
        history: 'none',
        modelSelection: 'launch_only',
        wake: 'launchable',
        deliveryReceipt: 'accepted_only',
        concurrency: 'single_writer'
      },
      resume: async () => {
        throw new Error('Unexpected resume in create-session fixture')
      },
      send: async () => {
        throw new Error('Unexpected send in create-session fixture')
      },
      abort: async () => {},
      onEvent: () => () => {},
      close: async () => {},
      createSession: async (binding) => {
        created.push({ agent, model: binding.model })
        return { runtimeSessionId: `${agent}-session`, messages: [] }
      }
    })
    return createReviewCanarySessions({
      adapters: new Map([
        ['codex', adapter('codex')],
        ['grok', adapter('grok')]
      ]),
      directory: '/tmp/x',
      coordinatorId: 'coordinator',
      executorId: 'executor',
      reviewerId: 'reviewer',
      reviewerModel: 'MiniMax-M3'
    }).then(() => {
      expect(created.find((entry) => entry.agent === 'grok')!.model).toBe('MiniMax-M3')
      // The codex legs must not inherit the reviewer's grok model.
      expect(
        created.filter((entry) => entry.agent === 'codex').every((e) => e.model === undefined)
      ).toBe(true)
    })
  })
})
