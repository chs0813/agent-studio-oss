import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { readReviewCanaryRoster } from './native-workflow-review-canary-roster'
import { runReviewCanary } from './native-workflow-review-canary-run'
import { REVIEW_CANARY_INJECTED_REQUIREMENT } from './native-workflow-review-canary-brief'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { NativeWorkflowExecutionBindingRepository } from '../../src/main/workflow-v2/native-workflow-execution-binding-repository'
import { reconcileInterruptedNativeWorkflowRuns } from '../../src/main/workflow-v2/native-workflow-restart-reconciliation'

it.skipIf(process.env.ORCA_A04_EXECUTE !== '1')(
  'runs a live review/rework/delivery chain using existing test identities',
  async () => {
    const input = z
      .object({
        ORCA_A04_DIRECTORY: z.string().min(1),
        ORCA_A04_AGENT_PROFILE: z.string().min(1),
        ORCA_A04_COORDINATOR_ID: z.string().min(1),
        ORCA_A04_EXECUTOR_ID: z.string().min(1),
        ORCA_A04_REVIEWER_ID: z.string().min(1),
        ORCA_A04_COORDINATOR_MODEL: z.string().min(1)
      })
      .parse(process.env)
    const directory = resolve(input.ORCA_A04_DIRECTORY)
    const ids = {
      coordinatorId: input.ORCA_A04_COORDINATOR_ID,
      executorId: input.ORCA_A04_EXECUTOR_ID,
      reviewerId: input.ORCA_A04_REVIEWER_ID
    }
    const existingAgents = readReviewCanaryRoster(input.ORCA_A04_AGENT_PROFILE, {
      ...ids,
      workspaceWrite: true
    })
    mkdirSync(directory, { recursive: true })
    const result = await runReviewCanary(
      directory,
      { coordinatorModel: input.ORCA_A04_COORDINATOR_MODEL, reviewerModel: 'agent-gateway-auto' },
      {
        ...ids,
        existingAgents,
        businessTask: true,
        workspaceWrite: true,
        injectedRequirement: REVIEW_CANARY_INJECTED_REQUIREMENT
      }
    )
    writeFileSync(
      join(directory, 'a04-live-observed.json'),
      JSON.stringify(
        { evidenceKind: 'live-provider', existingAgents: [...existingAgents.values()], result },
        null,
        2
      )
    )
    expect(result).toMatchObject({ status: 'ok', contractStatus: 'delivered' })
    expect(result?.reworkRounds).toBeGreaterThanOrEqual(1)
    expect(result?.reworkRounds).toBeLessThanOrEqual(2)
  },
  930_000
)

it.skipIf(process.env.ORCA_A04_RECONCILE !== '1')(
  'reconciles the interrupted live canary without replaying any provider turn',
  () => {
    const input = z
      .object({
        ORCA_A04_DIRECTORY: z.string().min(1),
        ORCA_A04_INTERRUPTED_RUN_ID: z.string().min(1)
      })
      .parse(process.env)
    const directory = resolve(input.ORCA_A04_DIRECTORY)
    const db = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
    try {
      const bindings = new NativeWorkflowExecutionBindingRepository(db)
      expect(bindings.get(input.ORCA_A04_INTERRUPTED_RUN_ID)).not.toBeNull()
      const result = reconcileInterruptedNativeWorkflowRuns(db, bindings)
      expect(result.uncertainWorkflowRunIds).toContain(input.ORCA_A04_INTERRUPTED_RUN_ID)
      expect(result.resumableWorkflowRunIds).not.toContain(input.ORCA_A04_INTERRUPTED_RUN_ID)
      writeFileSync(
        join(directory, 'a04-interrupted-reconciliation.json'),
        JSON.stringify(
          {
            result,
            providerTurnsReplayed: 0,
            origin: 'agent-terminated-live-canary',
            providerFailureProven: false
          },
          null,
          2
        )
      )
    } finally {
      db.close()
    }
  }
)
