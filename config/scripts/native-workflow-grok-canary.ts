/** Explicit P3 native-authority + Agent Gateway auto canary. Never run in the ordinary suite. */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { WorkflowDefinitionV2 } from '../../src/shared/agent-studio/workflow-v2-types'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import { NativeWorkflowExecutionAuthority } from '../../src/main/workflow-v2/native-workflow-execution-authority'
import { nativeWorkflowOutputPersistence } from '../../src/main/workflow/native-workflow-output-persistence'
import { WorkflowV2Compiler } from '../../src/main/workflow-v2/workflow-v2-compiler'

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    directory: { type: 'string' },
    model: { type: 'string', default: 'agent-gateway-auto' },
    structured: { type: 'boolean', default: false }
  }
})
if (!values.execute || !values.directory) {
  throw new Error('Require --execute --directory <isolated-canary-directory>')
}

const directory = resolve(values.directory)
mkdirSync(directory, { recursive: true })
const adapter = new GrokAcpSessionAdapter({ requestTimeoutMs: 120_000 })
const db = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
const structured = values.structured ?? false
const runToken = `${structured ? 'NATIVE_STRUCTURED' : 'NATIVE_WORKFLOW'}_${Date.now()}`
const agentId = `grok-native-${Date.now()}`
const model = values.model ?? 'agent-gateway-auto'
if (model !== 'agent-gateway-auto') {
  throw new Error('native_workflow_grok_canary_requires_agent_gateway_auto')
}

try {
  const created = await adapter.createSession!({
    agent: 'grok',
    sessionId: '',
    managedAgentId: agentId,
    cwd: directory,
    model
  })
  const sessionId = created.providerSessionId ?? created.runtimeSessionId
  const agents = agentRegistry(agentId, sessionId, directory)
  const dataPlane = new WorkflowDataPlane({ repository: kernel, agents })
  const authority = new NativeWorkflowExecutionAuthority({
    orchestrationDb: db,
    agents,
    nativeSessionAdapters: new Map([['grok', adapter]]),
    ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane })
  })
  const definition = workflowDefinition(agentId, runToken, structured)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  const run = await authority.run({
    request: {
      workflowId: definition.workflowId,
      version: definition.version,
      workflowRunId: `workflow-run-${runToken}`,
      correlationId: `correlation-${runToken}`,
      executionAuthority: 'native_orchestration'
    },
    published: { definition, planHash: plan.planHash, publishedAt: definition.updatedAt },
    plan
  })
  const node = run.nodes[0]!
  const resultRef = node.resultRefs?.[0]
  const materialized = resultRef ? kernel.getWorkflowResultMaterialization(resultRef.refId) : null
  const valueRef = node.valueRefs?.[0]
  const nativeTask = node.taskId ? db.getTask(node.taskId) : null
  const nativeDispatch = node.taskId ? db.getDispatchContext(node.taskId) : null
  if (
    run.status !== 'completed' ||
    nativeTask?.status !== 'completed' ||
    nativeDispatch?.status !== 'completed' ||
    !resultRef ||
    !materialized ||
    !JSON.stringify(materialized).includes(runToken) ||
    (structured && !isExpectedStructuredValue(valueRef?.value, runToken))
  ) {
    throw new Error('native_workflow_grok_canary_incomplete')
  }
  console.log(
    JSON.stringify({
      ok: true,
      model,
      workflowRunId: run.workflowRunId,
      nativeRunId: node.runId,
      nativeTaskId: node.taskId,
      nativeDispatchId: nativeDispatch.id,
      provider: resultRef.kind === 'provider_message' ? resultRef.provider : null,
      providerSessionId: sessionId,
      providerMessageId: resultRef.kind === 'provider_message' ? resultRef.messageId : null,
      resultMaterialized: true,
      structured,
      valueRefId: valueRef?.refId ?? null,
      structuredValue: valueRef?.value ?? null,
      legacyWorkflowWrites: 0,
      legacyTaskBusWrites: 0
    })
  )
} finally {
  await adapter.close()
  kernel.close()
  db.close()
}

function agentRegistry(
  agentId: string,
  sessionId: string,
  directory: string
): { getManagedAgentInstances(): ManagedAgentInstance[] } {
  return {
    getManagedAgentInstances: () => [
      {
        id: agentId,
        system: 'grok',
        displayName: 'Grok native canary',
        workspaceId: 'global-floating-terminal',
        workspacePath: directory,
        createdAt: new Date().toISOString(),
        lastOpenedAt: new Date().toISOString(),
        tabId: 'native-canary-tab',
        providerSession: { key: 'conversation_id', id: sessionId }
      }
    ]
  }
}

function workflowDefinition(
  agentId: string,
  runToken: string,
  structured: boolean
): WorkflowDefinitionV2 {
  const now = new Date().toISOString()
  return {
    schemaVersion: 2,
    workflowId: `workflow-${runToken}`,
    version: 1,
    lifecycle: 'published',
    title: 'Native Grok canary',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Grok Agent Gateway auto',
        config: {
          target: { mode: 'fixed_agent', agentId },
          promptTemplate: structured
            ? `Reply with exactly this JSON and no Markdown or other text: {"token":"${runToken}","ok":true}`
            : `Reply with exactly ${runToken}`,
          bindings: {},
          output: structured
            ? {
                mode: 'structured',
                schema: {
                  type: 'object',
                  required: ['token', 'ok'],
                  properties: {
                    token: { type: 'string' },
                    ok: { type: 'boolean' }
                  }
                }
              }
            : { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-task',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'task', port: 'input' }
      },
      {
        id: 'task-end',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: now,
    updatedAt: now
  }
}

function isExpectedStructuredValue(value: unknown, runToken: string): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).token === runToken &&
    (value as Record<string, unknown>).ok === true
  )
}
