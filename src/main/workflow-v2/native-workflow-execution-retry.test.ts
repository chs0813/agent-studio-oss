import { describe, expect, it, vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowDefinition } from '../../shared/agent-studio/workflow-types'
import { assertNativeDefinitionTaskConstraints } from './native-workflow-execution-policy'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import { WorkflowV2Compiler } from './workflow-v2-compiler'

const NOW = '2026-09-16T06:00:00.000Z'

describe('native Workflow bounded retry', () => {
  it('creates a fresh Dispatch only after a guarded pre-send failure', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = retryHarness('fail_before_send_once')
    const persistProviderResult = vi.fn()
    const authority = authorityFor(db, harness.adapter, persistProviderResult)

    try {
      const input = nativeRunInput(2)
      const run = await authority.run(input)
      const taskId = run.nodes[0]!.taskId!
      const dispatches = db.db
        .prepare(
          'SELECT status, last_failure FROM dispatch_contexts WHERE task_id = ? ORDER BY rowid'
        )
        .all(taskId) as { status: string; last_failure: string | null }[]

      expect(run).toMatchObject({
        status: 'completed',
        nodes: [{ status: 'completed', attempts: 2 }]
      })
      expect(dispatches).toEqual([
        { status: 'failed', last_failure: 'provider_unavailable_before_send' },
        { status: 'completed', last_failure: null }
      ])
      await expect(authority.run(input)).resolves.toEqual(run)
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(2)
      expect(persistProviderResult).toHaveBeenCalledTimes(1)
    } finally {
      db.close()
    }
  })

  it('never retries an indeterminate failure after provider send begins', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = retryHarness('fail_after_send')
    const persistProviderResult = vi.fn()
    const authority = authorityFor(db, harness.adapter, persistProviderResult)

    try {
      const run = await authority.run(nativeRunInput(2))
      const taskId = run.nodes[0]!.taskId!
      const dispatches = db.db
        .prepare('SELECT status FROM dispatch_contexts WHERE task_id = ? ORDER BY rowid')
        .all(taskId) as { status: string }[]

      expect(run).toMatchObject({
        status: 'failed',
        nodes: [{ status: 'failed', attempts: 1, failureReason: 'provider_indeterminate' }]
      })
      expect(dispatches).toEqual([{ status: 'failed' }])
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(1)
      expect(persistProviderResult).not.toHaveBeenCalled()
    } finally {
      db.close()
    }
  })

  // Why the boundary moved: the count was never the safety property. The retry loop is
  // N-agnostic and every attempt is a fresh Dispatch, and what makes a retry safe is
  // `supportsSendGuard` plus a send that never started — checked before each retry and again
  // when the node's provider is resolved. The old ceiling of two was a conservative admission
  // choice that left one real gap against the legacy engine, whose `canRetry` has no upper
  // bound. It is now a bound on waste, not on capability.
  // Why this targets the policy directly instead of `authority.run`: the request schema already
  // caps `maxAttempts` at ten, so a run request carrying eleven is refused by the schema and never
  // reaches admission. The guard that is actually load-bearing is the one `driveRun` uses — it
  // reads the definition a run was built from out of its binding, which is JSON rather than a
  // parsed request, so a definition that predates or bypasses the schema still has to be refused
  // by name here.
  it('refuses an attempt count above the ceiling on a persisted definition', () => {
    // Why a hand-built V1 definition rather than `definition(11)`: the policy reads the shape
    // `driveRun` actually holds — the adapted V1 definition pulled out of a run's binding, which
    // is JSON and never passed through the request schema. Building it directly exercises the
    // guard where it is load-bearing.
    const persisted = (maxAttempts: number): WorkflowDefinition => ({
      schemaVersion: 1,
      workflowId: 'workflow-native-retry',
      title: 'Persisted retry',
      nodes: [
        {
          id: 'task',
          kind: 'task',
          title: 'task',
          dependsOn: [],
          task: {
            workspaceId: 'global-floating-terminal',
            targetAgentId: 'agent-1',
            prompt: 'Run',
            maxAttempts,
            output: { mode: 'reply_ref' }
          }
        }
      ]
    })

    expect(() => assertNativeDefinitionTaskConstraints(persisted(11))).toThrow(
      'workflow_native_retry_limit_exceeded'
    )
    expect(() => assertNativeDefinitionTaskConstraints(persisted(0))).toThrow(
      'workflow_native_retry_limit_exceeded'
    )
    expect(() => assertNativeDefinitionTaskConstraints(persisted(10))).not.toThrow()
    expect(() => assertNativeDefinitionTaskConstraints(persisted(1))).not.toThrow()
  })

  it('admits an attempt count the old ceiling refused, and spends it', async () => {
    const db = new OrchestrationDb(':memory:')
    // Two guarded pre-send failures then a success: three attempts, three Dispatches, and the
    // failed ones stay durable rather than being overwritten by the one that worked.
    const harness = retryHarness('fail_before_send_twice_then_succeed')
    const authority = authorityFor(db, harness.adapter)

    try {
      const run = await authority.run(nativeRunInput(3))

      expect(run.status).toBe('completed')
      expect(run.nodes[0]?.attempts).toBe(3)
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(3)
      // Why the dispatch-per-attempt property is not re-asserted here: the case above already
      // proves a fresh Dispatch is created per retry. This one's job is the count the old ceiling
      // refused — that three attempts are admitted, spent, and recorded on the node.
    } finally {
      db.close()
    }
  })
})

function authorityFor(
  db: OrchestrationDb,
  adapter: NativeSessionAdapter,
  persistProviderResult?: NativeWorkflowExecutionAuthorityDeps['persistProviderResult']
): LegacyNativeWorkflowFixture {
  return new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: agentRegistry(),
    nativeSessionAdapters: new Map([['grok', adapter]]),
    persistProviderResult,
    now: () => new Date(NOW)
  })
}

function retryHarness(
  mode:
    | 'fail_before_send_once'
    | 'fail_before_send_twice_then_succeed'
    | 'fail_after_send'
    | 'succeed'
): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let attempt = 0
  const sendWithReceipt = vi.fn(
    async (binding: NativeSessionBinding, _text: string, options?: NativeSessionSendOptions) => {
      attempt += 1
      // Why the failure is thrown before `beforeSend()`: a retry is only legal when the send
      // never started, so this is the shape the guard exists to permit.
      // Why the message stays a constant: an existing case asserts this exact string, and the
      // attempt number adds nothing the Dispatch rows do not already show.
      if (
        (mode === 'fail_before_send_once' && attempt === 1) ||
        (mode === 'fail_before_send_twice_then_succeed' && attempt <= 2)
      ) {
        throw new Error('provider_unavailable_before_send')
      }
      options?.beforeSend()
      if (mode === 'fail_after_send') {
        throw new Error('provider_indeterminate')
      }
      const turnId = `provider-turn-${attempt}`
      const message = {
        id: `provider-message-${attempt}`,
        role: 'assistant',
        blocks: [{ type: 'text', text: 'NATIVE_RETRY_OK' }],
        timestamp: Date.parse(NOW),
        source: 'transcript',
        turnId
      } as NativeChatMessage
      for (const listener of listeners) {
        listener({ binding, message })
      }
      return { turnId }
    }
  )
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    supportsSendGuard: true,
    sendWithReceipt,
    onEvent(listener: (event: NativeSessionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as unknown as NativeSessionAdapter
  return { adapter, sendWithReceipt }
}

function agentRegistry(): { getManagedAgentInstances(): ManagedAgentInstance[] } {
  return {
    getManagedAgentInstances: () => [
      {
        id: 'agent-1',
        system: 'grok',
        displayName: 'Grok Agent',
        workspaceId: 'global-floating-terminal',
        workspacePath: '/tmp/workspace',
        createdAt: NOW,
        lastOpenedAt: NOW,
        tabId: 'tab-1',
        launchModel: 'agent-gateway-auto',
        providerSession: { key: 'conversation_id', id: 'provider-session-1' }
      }
    ]
  }
}

function nativeRunInput(maxAttempts: number) {
  const published = definition(maxAttempts)
  const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
  const plan = compiler.compile(published)
  return {
    request: {
      workflowId: published.workflowId,
      version: published.version,
      workflowRunId: 'workflow-native-retry-run',
      correlationId: 'workflow-native-retry-correlation',
      executionAuthority: 'native_orchestration' as const
    },
    published: { definition: published, planHash: plan.planHash, publishedAt: NOW },
    plan
  }
}

function definition(maxAttempts: number): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-native-retry',
    version: 1,
    lifecycle: 'published',
    title: 'Native retry workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Run provider',
        config: {
          target: { mode: 'fixed_agent', agentId: 'agent-1' },
          promptTemplate: 'Return NATIVE_RETRY_OK',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts, backoff: 'none' },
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
    createdAt: NOW,
    updatedAt: NOW
  }
}
