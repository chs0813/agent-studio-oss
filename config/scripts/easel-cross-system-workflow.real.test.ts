import { createEaselTestAdapters, prepareEaselTestSessions } from './easel-native-sessions.fixture'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { N8nNativeAgentTasks } from '../../src/main/workflow-n8n/n8n-native-agent-task'
import { N8nNativeTaskOutput } from '../../src/main/workflow-n8n/n8n-native-task-output'
import { N8nNativeTaskControls } from '../../src/main/workflow-n8n/n8n-native-task-controls'
import { startN8nAgentTaskHttp } from '../../src/main/workflow-n8n/n8n-agent-task-http'
import { readN8nNativeOutputHistory } from '../../src/main/workflow-n8n/n8n-native-output-history'
import {
  runCrossSystemEngine,
  prepareCrossSystemImage,
  inspectCrossSystemCover
} from './easel-cross-system-engine'
import { buildCrossSystemWorkflow } from './easel-cross-system-workflow.mjs'

it.skipIf(process.env.ORCA_REAL_EASEL_CROSS_SYSTEM !== '1')(
  'runs actual Claude, Hermes and Grok Auto turns in one original n8n preparation workflow',
  async () => {
    const input = z
      .object({
        ORCA_EASEL_CROSS_SYSTEM_DIRECTORY: z.string(),
        ORCA_N8N_EASEL_AGENT_PROFILE: z.string(),
        ORCA_EASEL_GROK_COMMAND: z.string(),
        ORCA_MEDIA_PYTHON: z.string(),
        N8N_NODE_PATH: z.string(),
        N8N_CLI_PATH: z.string()
      })
      .parse(process.env)
    const directory = input.ORCA_EASEL_CROSS_SYSTEM_DIRECTORY
    const version = JSON.parse(
      readFileSync(join(dirname(input.N8N_CLI_PATH), '..', 'package.json'), 'utf8')
    ).version
    expect(version).toBe('2.41.7')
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
      .parse(JSON.parse(readFileSync(input.ORCA_N8N_EASEL_AGENT_PROFILE, 'utf8')))
    const adapters = createEaselTestAdapters(input.ORCA_EASEL_GROK_COMMAND, 'read-only')
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    let queue: NativeChatMessageQueue | undefined
    let bridge: Awaited<ReturnType<typeof startN8nAgentTaskHttp>> | undefined
    try {
      await prepareCrossSystemImage(directory, input.ORCA_MEDIA_PYTHON)
      const { bindings, agents, sendCounts, lifecycle } = await prepareEaselTestSessions(
        adapters,
        profile.managedAgentInstances,
        directory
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
        connectionId: 'easel-three-system-acceptance',
        findAccepted: async (id, key) => requiredQueue.findManagedRequest(id, key),
        resolveBinding: async (id) => {
          const binding = bindings.get(id)
          assert(binding)
          return binding
        },
        getQueue: async (binding) => requiredQueue.list({ hostKey: 'local', binding }),
        send: async (binding, text, key) => ({
          ok: true,
          queueItemId: requiredQueue.enqueueManagedRequest({
            hostKey: 'local',
            binding,
            text,
            idempotencyKey: key
          }).id
        })
      })
      const outputs = new N8nNativeTaskOutput({
        tasks,
        repository: kernel,
        dataPlane,
        readOutput: (binding) => readN8nNativeOutputHistory(binding, adapters)
      })
      const receipts: Awaited<ReturnType<typeof outputs.materialize>>[] = []
      const materialize = outputs.materialize.bind(outputs)
      outputs.materialize = async (request) => {
        const receipt = await materialize(request)
        receipts.push(receipt)
        writeFileSync(join(directory, 'outputs.json'), JSON.stringify(receipts, null, 2), {
          mode: 0o600
        })
        return receipt
      }
      const token = randomBytes(32).toString('hex')
      bridge = await startN8nAgentTaskHttp(
        tasks,
        outputs,
        new N8nNativeTaskControls(tasks, requiredQueue),
        { token }
      )
      const engineConnectionId = 'easel-three-system-isolated-engine'
      const flow = buildCrossSystemWorkflow({
        directory,
        url: bridge.url,
        auth: { kind: 'credential', id: 'EaselAuto001', name: 'Easel acceptance bridge' },
        engineConnectionId,
        agents
      })
      await runCrossSystemEngine(directory, flow, token, bindings, requiredQueue, input)
      const items = agents.map((agent) => {
        const binding = bindings.get(agent.id)
        assert(binding)
        const items = requiredQueue.list({ hostKey: 'local', binding }).items
        assert.equal(items.length, 1)
        assert.equal(items[0]?.status, 'completed')
        assert(items[0]?.turnId)
        assert.equal(sendCounts.get(agent.system), 1)
        return {
          system: agent.system,
          managedAgentId: agent.id,
          sessionId: binding.sessionId,
          item: items[0]
        }
      })
      const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
      const coverPath = join(directory, 'cover.png')
      const inspection = await inspectCrossSystemCover(directory, input.ORCA_MEDIA_PYTHON)
      assert.notEqual(hash(coverPath), hash(join(directory, 'input.png')))
      assert.equal(receipts.length, 3)
      assert.equal(new Set(receipts.map((receipt) => receipt.executionId)).size, 1)
      const values = receipts.map((receipt) => receipt.valueRefs[0]?.value)
      const editorial = z
        .object({ title: z.string(), caption: z.string(), fictional: z.literal(true) })
        .parse(values[0])
      const production = z
        .object({
          title: z.literal(editorial.title),
          caption: z.literal(editorial.caption),
          artifactPath: z.literal('cover.png'),
          moduleOperation: z.literal('meme')
        })
        .parse(values[1])
      z.object({
        accepted: z.literal(true),
        title: z.literal(production.title),
        artifactPath: z.literal('cover.png'),
        artifactSha256: z.literal(hash(coverPath))
      }).parse(values[2])
      assert(receipts.slice(1).every((receipt) => receipt.artifactRefs.length >= 1))
      for (const receipt of receipts) {
        assert(kernel.getWorkflowResultMaterialization(receipt.resultRef.refId))
        for (const artifact of receipt.artifactRefs) {
          assert(kernel.getArtifactMetadata(artifact.refId))
        }
      }
      writeFileSync(
        join(directory, 'result.json'),
        JSON.stringify(
          {
            status: 'passed',
            engineVersion: version,
            engineConnectionId,
            model: 'agent-gateway-auto',
            syntheticInputImage: true,
            systems: items.map(({ system, managedAgentId, sessionId, item }) => ({
              system,
              managedAgentId,
              sessionId,
              turnId: item?.turnId,
              queueItemId: item?.id,
              status: item?.status,
              sends: sendCounts.get(system)
            })),
            artifact: {
              path: coverPath,
              sha256: hash(coverPath),
              ...inspection
            },
            executionId: receipts[0]?.executionId,
            crossSystemInputPreserved: true,
            actualReviewerSha256Verified: true,
            originalEaselRenderer: true,
            lifecycle,
            openclawUsed: false,
            externalPublishing: false,
            wholeSystemVerified: false
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    } finally {
      if (bridge) {
        await bridge.close()
      }
      queue?.close()
      await Promise.all([...adapters.values()].map((adapter) => adapter.close()))
      kernel.close()
    }
  },
  0
)
