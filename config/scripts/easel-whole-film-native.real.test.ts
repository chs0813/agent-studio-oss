import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { prepareApprovalRuntime, poll } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { prepareEaselWholeFilmInput } from './easel-whole-film-input.fixture'
import { createEaselTestAdapters, prepareEaselTestSessions } from './easel-native-sessions.fixture'
import { runProcess } from '../../src/shared/child-process/run-process'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { N8nNativeAgentTasks } from '../../src/main/workflow-n8n/n8n-native-agent-task'
import { N8nNativeTaskOutput } from '../../src/main/workflow-n8n/n8n-native-task-output'
import { N8nNativeTaskControls } from '../../src/main/workflow-n8n/n8n-native-task-controls'
import { startN8nAgentTaskHttp } from '../../src/main/workflow-n8n/n8n-agent-task-http'
import { readN8nNativeOutputHistory } from '../../src/main/workflow-n8n/n8n-native-output-history'
import { N8nWorkflowLaunchOwner } from '../../src/main/workflow-n8n/n8n-workflow-launch-owner'
import { N8nEngineClient } from '../../src/main/workflow-n8n/n8n-engine-client'
import { N8nExecutionControlOwner } from '../../src/main/workflow-n8n/n8n-execution-controls'
import {
  ensureN8nEngineNamespace,
  readN8nEngineNamespace
} from '../../src/main/workflow-n8n/n8n-engine-namespace'
import { outputsFromN8nExecution } from '../../src/main/workflow-n8n/n8n-execution-outputs'
import { buildEaselSourceVideoDefinition } from '../../src/shared/media/easel-source-video-definition'
import { easelSourceVideoPipelineSchema } from '../../src/shared/media/easel-source-video-pipeline'
import { WorkflowDefinitionV2Schema } from '../../src/shared/agent-studio/workflow-v2-types'
import { workflowLaunchSource } from '../../src/main/workflow-n8n/n8n-workflow-launch.fixture'
import type { N8nNativeOutputReceipt } from '../../src/shared/workflow-n8n-execution-outputs'

it.skipIf(process.env.ORCA_REAL_EASEL_WHOLE_FILM !== '1')(
  'executes the original ten source stages with existing Auto Agents, original launch admission and two technical review waits',
  async () => {
    const input = z
      .object({
        ORCA_EASEL_CROSS_SYSTEM_DIRECTORY: z.string(),
        ORCA_N8N_EASEL_AGENT_PROFILE: z.string(),
        ORCA_EASEL_GROK_COMMAND: z.string(),
        ORCA_MEDIA_PYTHON: z.string()
      })
      .parse(process.env)
    const directory = input.ORCA_EASEL_CROSS_SYSTEM_DIRECTORY
    const workspace = join(directory, 'workspace')
    const profile = z
      .object({
        managedAgentInstances: z.array(
          z.object({
            id: z.string(),
            system: z.string(),
            displayName: z.string(),
            createdAt: z.string()
          })
        )
      })
      .parse(JSON.parse(await readFile(input.ORCA_N8N_EASEL_AGENT_PROFILE, 'utf8')))
    const adapters = createEaselTestAdapters(input.ORCA_EASEL_GROK_COMMAND)
    const engine = await prepareApprovalRuntime(join(directory, 'engine'))
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    let queue: NativeChatMessageQueue | undefined
    let bridge: Awaited<ReturnType<typeof startN8nAgentTaskHttp>> | undefined
    let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
    let launcher: N8nWorkflowLaunchOwner | undefined
    try {
      await mkdir(workspace, { recursive: true })
      const footage = await prepareEaselWholeFilmInput(workspace)
      const prepared = await runProcess({
        program: input.ORCA_MEDIA_PYTHON,
        args: [
          '-B',
          resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
          '--workspace',
          workspace
        ],
        input: JSON.stringify({
          operation: 'workflows.prepare',
          id: 'source-video-production',
          input: footage.description
        })
      })
      assert.equal(prepared.code, 0, 'Original whole-film preparation refused')
      await writeFile(join(directory, 'prepared-task.json'), prepared.stdout, { mode: 0o600 })
      const source = z
        .object({
          value: z.object({ sourcePipeline: easelSourceVideoPipelineSchema })
        })
        .parse(JSON.parse(prepared.stdout)).value.sourcePipeline
      const { bindings, agents, sendCounts } = await prepareEaselTestSessions(
        adapters,
        profile.managedAgentInstances,
        workspace
      )
      queue = new NativeChatMessageQueue({
        databasePath: join(directory, 'queue.sqlite'),
        adapters
      })
      const requiredQueue = queue
      const dataPlane = new WorkflowDataPlane({
        repository: kernel,
        agents: { getManagedAgentInstances: () => agents }
      })
      const tasks = new N8nNativeAgentTasks({
        connectionId: 'easel-whole-film-acceptance',
        findAccepted: async (id, request) => requiredQueue.findManagedRequest(id, request),
        findAttempt: async (id, request, itemId) =>
          requiredQueue.reconcileManagedRequest(id, request, { itemId }),
        resolveBinding: async (id) => {
          const binding = bindings.get(id)
          assert(binding)
          return binding
        },
        getQueue: async (binding) => requiredQueue.list({ hostKey: 'local', binding }),
        send: async (binding, text, request) => ({
          ok: true,
          queueItemId: requiredQueue.enqueueManagedRequest({
            hostKey: 'local',
            binding,
            text,
            idempotencyKey: request
          }).id
        }),
        workflowAdmission: (request) => {
          assert(launcher)
          return launcher.prepare(request)
        }
      })
      const outputs = new N8nNativeTaskOutput({
        tasks,
        repository: kernel,
        dataPlane,
        readOutput: (binding) => readN8nNativeOutputHistory(binding, adapters)
      })
      const token = randomBytes(32).toString('hex')
      bridge = await startN8nAgentTaskHttp(
        tasks,
        outputs,
        new N8nNativeTaskControls(tasks, requiredQueue),
        { token }
      )
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, {
        nativeBridgeCredentials: true,
        workflowPublication: true
      })
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
      const engineConnectionId = await ensureN8nEngineNamespace(client)
      const connectionId = '00000000-0000-4000-8000-000000000002'
      const connection = {
        status: () => ({ settings: { connectionId } }),
        client: () => client,
        verifiedNativeEngineIdentities: async () => {
          const id = await readN8nEngineNamespace(client)
          return id ? [id] : []
        }
      }
      const host = {
        readTask: (input: unknown) => tasks.status(input),
        status: () => ({
          running: true,
          connectionId: 'whole-film-bridge',
          bridgeUrl: bridge?.url ?? null,
          protectionGap: null,
          capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
        }),
        workflowBinding: (id: string) => {
          const binding = bindings.get(id)
          assert(binding)
          return binding
        },
        credentialForN8n: () => ({
          id: 'WholeFilmFix001',
          name: 'Whole-film fixture',
          type: 'httpHeaderAuth' as const,
          data: { name: 'Authorization', value: `Bearer ${token}` }
        })
      }
      launcher = new N8nWorkflowLaunchOwner(kernel.getN8nWorkflowLaunchJournal(), host, connection)
      const editorial = agents.find((agent) => agent.system === 'claude')
      const production = agents.find((agent) => agent.system === 'hermes')
      const reviewer = agents.find((agent) => agent.system === 'grok')
      assert(editorial && production && reviewer)
      const definition = buildEaselSourceVideoDefinition(
        WorkflowDefinitionV2Schema.parse(
          workflowLaunchSource({
            agentId: editorial.id,
            prompt: 'Original source stage prompts.',
            workspaceId: 'isolated-workspace'
          })
        ),
        source
      )
      for (const node of definition.nodes) {
        if (node.type === 'agent_task') {
          const agent =
            node.id === 'verify'
              ? reviewer
              : ['scaffold', 'build', 'preview', 'render', 'deliver'].includes(node.id)
                ? production
                : editorial
          node.config.target = { mode: 'fixed_agent', agentId: agent.id }
        }
      }
      const text = JSON.stringify(definition)
      const request = {
        text,
        sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`,
        connectionId,
        engineConnectionId,
        workflowRunId: 'easel-original-whole-film-test',
        correlationId: 'easel-original-whole-film-test'
      }
      await writeFile(join(directory, 'source-definition.json'), text, { mode: 0o600 })
      const started = await launcher.start(request)
      assert(started.executionId)
      const executionId = started.executionId
      const controls = new N8nExecutionControlOwner(client, undefined, engineConnectionId)
      const reviewed: N8nNativeOutputReceipt[] = []
      for (const stage of ['design-table', 'preview']) {
        await poll(async () => {
          const snapshot = await client.getExecutionSnapshot(executionId)
          await writeFile(
            join(directory, 'progress.json'),
            JSON.stringify({
              status: snapshot.status,
              lastNode: snapshot.data?.resultData.lastNodeExecuted,
              queues: agents.map((agent) => {
                const binding = bindings.get(agent.id)
                assert(binding)
                return {
                  system: agent.system,
                  statuses: requiredQueue
                    .list({ hostKey: 'local', binding })
                    .items.map((item) => item.status)
                }
              })
            }),
            { mode: 0o600 }
          )
          if (snapshot.status === 'error') {
            const lastNode = snapshot.data?.resultData.lastNodeExecuted
            const frames = lastNode ? snapshot.data?.resultData.runData?.[lastNode] : undefined
            await writeFile(
              join(directory, 'failure-summary.json'),
              JSON.stringify({
                status: snapshot.status,
                lastNode: snapshot.data?.resultData.lastNodeExecuted,
                completedSourceNodes: outputsFromN8nExecution(snapshot).map(
                  (entry) => entry.receipt.nodeId
                ),
                errorSha256: createHash('sha256')
                  .update(JSON.stringify(frames?.at(-1)?.error ?? null))
                  .digest('hex'),
                naturalVisualAcceptance: false
              }),
              { mode: 0o600 }
            )
            throw new Error('Original source workflow failed; do not resend')
          }
          return (
            snapshot.status === 'waiting' &&
            snapshot.data?.resultData.lastNodeExecuted === `${stage}: Human approval`
          )
        }, null)
        const snapshot = await client.getExecutionSnapshot(executionId)
        const receipt = outputsFromN8nExecution(snapshot).find(
          (entry) => entry.receipt.nodeId === stage
        )?.receipt
        assert(receipt && receipt.artifactRefs.length >= 1)
        reviewed.push(receipt)
        await engine.stop()
        await engine.start()
        const recovered = await launcher.start(request)
        expect(recovered.executionId).toBe(executionId)
        const view = await controls.read(executionId)
        assert(view.businessApprovalRef)
        // This is explicitly a technical driver decision, never a user's natural visual approval.
        await controls.decide(
          executionId,
          'approved',
          view.businessApprovalRef,
          '技术测试驱动确认：阶段回执与产物可读；不代表用户正常素材观感确认。'
        )
      }
      await poll(async () => {
        const snapshot = await client.getExecutionSnapshot(executionId)
        assert(snapshot.status !== 'error', 'Original source workflow failed; do not resend')
        return snapshot.status === 'success'
      }, null)
      const snapshot = await client.getExecutionSnapshot(executionId)
      const receipts = outputsFromN8nExecution(snapshot)
      expect(new Set(receipts.map((entry) => entry.receipt.nodeId)).size).toBe(10)
      const counts = agents.map((agent) => {
        const binding = bindings.get(agent.id)
        assert(binding)
        const items = requiredQueue.list({ hostKey: 'local', binding }).items
        assert(items.every((item) => item.status === 'completed'))
        return {
          system: agent.system,
          managedAgentId: agent.id,
          status: 'completed',
          sends: sendCounts.get(agent.system),
          tasks: items.length
        }
      })
      expect(counts.reduce((total, system) => total + system.tasks, 0)).toBe(10)
      await writeFile(join(directory, 'outputs.json'), JSON.stringify(receipts), { mode: 0o600 })
      await writeFile(
        join(directory, 'result.json'),
        JSON.stringify({
          status: 'passed',
          model: 'agent-gateway-auto',
          workflowKind: 'source-video-production',
          stageCount: 10,
          sourceTemplateId: definition.sourceTemplateId,
          systems: counts,
          reviewCount: reviewed.length,
          engineRestarts: 2,
          syntheticTechnicalFootage: true,
          userNaturalApproval: false,
          externalPublishing: false
        }),
        { mode: 0o600 }
      )
    } finally {
      await key?.revoke()
      await engine.stop()
      await bridge?.close()
      queue?.close()
      await Promise.all([...adapters.values()].map((adapter) => adapter.close()))
      kernel.close()
    }
  },
  0
)
