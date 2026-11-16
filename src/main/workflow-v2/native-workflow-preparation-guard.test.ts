import { describe, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { dispatcherFixture } from '../workflow/workflow-review-intent-dispatcher.fixture'

describe('native start authorization freshness', () => {
  it.each(['before', 'after'] as const)(
    'denies %s asynchronous session preparation without a native write',
    async (when) => {
      const f = dispatcherFixture()
      const db = new OrchestrationDb(':memory:')
      const published = f.kernel.getPublishedWorkflowDefinition(
        f.intent.workflowId,
        f.intent.definitionVersion
      )!
      const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(
        published.definition
      )
      let current = when !== 'before'
      const prepare = vi.fn(async () => {
        current = false
        return 'prepared-session'
      })
      const agents = f.agents.map((agent) => ({
        ...agent,
        providerSessionLifecycle: 'pending_first_turn' as const
      }))
      const authority = new LegacyNativeWorkflowFixture({
        orchestrationDb: db,
        agents: { getManagedAgentInstances: () => agents },
        nativeSessionAdapters: new Map(),
        prepareManagedCodexSession: prepare
      })
      const runsBefore = db.listRuns({ limit: 10 }).runs
      try {
        await expect(
          authority.startPrepared(
            {
              published,
              plan,
              request: {
                workflowId: f.intent.workflowId,
                version: f.intent.definitionVersion,
                workflowRunId: 'guarded-run',
                correlationId: 'correlation',
                executionAuthority: 'native_orchestration'
              }
            },
            () => {
              if (!current) {
                throw new Error('caller_stale')
              }
            }
          )
        ).rejects.toThrow('caller_stale')
        expect(prepare).toHaveBeenCalledTimes(when === 'before' ? 0 : 1)
        expect(db.listRuns({ limit: 10 }).runs).toEqual(runsBefore)
        expect(authority.get('guarded-run')).toBeNull()
      } finally {
        db.close()
      }
    }
  )
})
