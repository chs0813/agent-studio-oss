import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { readReviewCanaryRoster } from './native-workflow-review-canary-roster'
import { runReviewCanary } from './native-workflow-review-canary-run'
import { REVIEW_CANARY_BUSINESS_TIMEOUT_MS } from './native-workflow-review-canary-watchdog'
import { prepareReviewCanarySourceEvidence } from './native-workflow-review-canary-source-evidence'
import { REVIEW_CANARY_INJECTED_REQUIREMENT } from './native-workflow-review-canary-brief'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { N8nReviewExecutionReader } from '../../src/main/workflow-n8n/n8n-review-execution-reader'

it.skipIf(process.env.ORCA_REAL_N8N_REVIEW_BUSINESS !== '1')(
  'delivers a real n8n review after rework with two execution Agents and three role sessions',
  async () => {
    const input = z
      .object({
        ORCA_A04_DIRECTORY: z.string().min(1),
        ORCA_A04_AGENT_PROFILE: z.string().min(1),
        ORCA_A04_COORDINATOR_ID: z.string().min(1),
        ORCA_A04_EXECUTOR_ID: z.string().min(1),
        ORCA_A04_REVIEWER_ID: z.string().min(1),
        ORCA_A04_COORDINATOR_MODEL: z.string().min(1),
        N8N_NODE_PATH: z.string().min(1),
        N8N_CLI_PATH: z.string().min(1)
      })
      .parse(process.env)
    expect(
      JSON.parse(readFileSync(join(dirname(input.N8N_CLI_PATH), '..', 'package.json'), 'utf8'))
        .version
    ).toBe('2.41.7')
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
    prepareReviewCanarySourceEvidence(directory)
    const result = await runReviewCanary(
      directory,
      {
        coordinatorModel: input.ORCA_A04_COORDINATOR_MODEL,
        reviewerModel: 'agent-gateway-auto'
      },
      {
        ...ids,
        existingAgents,
        businessTask: true,
        workspaceWrite: true,
        executionEngine: 'n8n',
        injectedRequirement: REVIEW_CANARY_INJECTED_REQUIREMENT
      }
    )
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'native-chat-queue.sqlite'),
      adapters: new Map()
    })
    try {
      const reader = new N8nReviewExecutionReader(kernel, queue)
      const executions = kernel.listN8nReviewLaunches().map((launch) => ({
        workflowRunId: launch.workflowRunId,
        engine: launch.execution,
        engineStatus: launch.engineEvidence?.status,
        status: reader.get(launch.workflowRunId)?.status,
        nodes: launch.targets.map((target) =>
          reader.getNodeExecutionIdentity(launch.workflowRunId, target.nodeId)
        )
      }))
      const contracts = kernel
        .listWorkflowReviewIntents()
        .filter((intent) => intent.round === 0)
        .map((intent) => kernel.getWorkflowReviewContract(intent.contractId))
      writeFileSync(
        join(directory, 'n8n-business-observed.json'),
        JSON.stringify(
          {
            evidenceKind: 'live-provider-original-n8n',
            engineVersion: '2.41.7',
            existingAgents: [...existingAgents.values()],
            result,
            executions,
            contracts
          },
          null,
          2
        )
      )
      expect(result).toMatchObject({ status: 'ok', contractStatus: 'delivered' })
      expect(result?.reworkRounds).toBeGreaterThanOrEqual(1)
      expect(result?.reworkRounds).toBeLessThanOrEqual(2)
      expect(executions.length).toBeGreaterThanOrEqual(2)
      for (const execution of executions) {
        expect(execution.engine).toBeTruthy()
        expect(execution.engineStatus).toBe('success')
        expect(execution.status).toBe('completed')
        expect(execution.nodes).toHaveLength(2)
        expect(new Set(execution.nodes.map((node) => node?.provider)).size).toBe(2)
        expect(new Set(execution.nodes.map((node) => node?.sessionId)).size).toBe(2)
        for (const node of execution.nodes) {
          expect(node?.completion?.inputReceipt).toBeTruthy()
        }
      }
      expect(contracts).toHaveLength(1)
      expect(contracts[0]?.acceptedArtifact?.sha256).toBe(result?.artifactSha256)
      expect(contracts[0]?.deliveryRefId).toBe(result?.deliveryRefId)
    } finally {
      queue.close()
      kernel.close()
    }
  },
  REVIEW_CANARY_BUSINESS_TIMEOUT_MS + 30_000
)
