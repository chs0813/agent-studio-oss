import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'
import { createEaselN8nConsumer } from '../../../config/scripts/easel-n8n-consumer.mjs'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { N8nEngineClient } from './n8n-engine-client'
import { ensureN8nEngineNamespace, readN8nEngineNamespace } from './n8n-engine-namespace'
import { N8nNativeAgentTasks } from './n8n-native-agent-task'
import { N8nNativeTaskOutput } from './n8n-native-task-output'
import { N8nNativeTaskControls } from './n8n-native-task-controls'
import { startN8nAgentTaskHttp } from './n8n-agent-task-http'
import { N8nWorkflowLaunchOwner } from './n8n-workflow-launch-owner'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { N8nStudioWorkflowImporter } from './n8n-studio-workflow-importer'
import { createWorkflowLaunchFixtureProvider } from './n8n-workflow-launch-provider.fixture'
import { createWorkBuddyLiveWorkflowProvider } from '../../../config/scripts/n8n-workbuddy-live-provider.fixture'
import { createEaselLiveWorkflowProvider } from '../../../config/scripts/n8n-easel-live-provider-fixture'

/** Original pinned engine and original queue/data plane; the provider lifecycle is an explicit fixture. */
it.skipIf(process.env.ORCA_REAL_N8N_WORKFLOW_LAUNCH !== '1')(
  'recovers one protected workflow after an actual lost HTTP response and reads saved native artifact refs',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    if (!cli || !process.env.N8N_NODE_PATH) {
      throw new Error('pinned_n8n_runtime_required')
    }
    expect(
      JSON.parse(await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')).version
    ).toBe('2.41.7')
    const directory = await mkdtemp(
      join(process.env.N8N_WORKFLOW_LAUNCH_PROOF_PARENT ?? tmpdir(), 'studio-n8n-workflow-launch-')
    )
    const engine = await prepareApprovalRuntime(join(directory, 'engine'))
    const provider =
      process.env.ORCA_N8N_LIVE_WORKBUDDY === '1'
        ? await createWorkBuddyLiveWorkflowProvider(directory)
        : process.env.ORCA_N8N_LIVE_EASEL_SCENARIO
          ? await createEaselLiveWorkflowProvider(directory)
          : createWorkflowLaunchFixtureProvider(directory)
    const binding = provider.binding
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'queue.sqlite'),
      adapters: new Map([[binding.agent, provider.adapter]])
    })
    const dataPlane = new WorkflowDataPlane({
      repository: kernel,
      agents: { getManagedAgentInstances: () => [provider.agent] }
    })
    let launcher: N8nWorkflowLaunchOwner | null = null
    const tasks = new N8nNativeAgentTasks({
      connectionId: 'bridge-fixture',
      workflowAdmission: async (request) => {
        if (!launcher) {
          throw new Error('fixture_owner_unavailable')
        }
        return launcher.prepare(request)
      },
      findAccepted: async (id, key) => queue.findManagedRequest(id, key),
      findAttempt: async (id, key, itemId) => queue.reconcileManagedRequest(id, key, { itemId }),
      resolveBinding: async () => binding,
      getQueue: async (target) => queue.list({ hostKey: 'local', binding: target }),
      send: async (target, text, key) => ({
        ok: true,
        queueItemId: queue.enqueueManagedRequest({
          hostKey: 'local',
          binding: target,
          text,
          idempotencyKey: key
        }).id
      })
    })
    const outputs = new N8nNativeTaskOutput({
      tasks,
      repository: kernel,
      dataPlane,
      readOutput: () => provider.readOutput()
    })
    const token = randomBytes(32).toString('hex')
    const nativeControls = new N8nNativeTaskControls(tasks, queue)
    const bridge = await startN8nAgentTaskHttp(tasks, outputs, nativeControls, { token })
    let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
    let proof = ''
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, {
        nativeBridgeCredentials: true,
        workflowPublication: true
      })
      let triggerRequests = 0
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey, async (url, options) => {
        const response = await fetch(url, options)
        if (response.status === 400) {
          const detail = (await response.clone().text()).split(token).join('[redacted]')
          await writeFile(
            join(directory, 'http-400.json'),
            JSON.stringify({ path: new URL(String(url)).pathname, method: options?.method, detail })
          )
        }
        if (new URL(String(url)).pathname.startsWith('/webhook/') && options?.method === 'POST') {
          triggerRequests++
          expect(response.status).toBe(200)
          throw new Error('actual_response_lost')
        }
        return response
      })
      const engineConnectionId = await ensureN8nEngineNamespace(client)
      const connectionId = '00000000-0000-4000-8000-000000000001'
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
          connectionId: 'bridge-fixture',
          bridgeUrl: bridge.url,
          protectionGap: null,
          capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
        }),
        workflowBinding: () => binding,
        workflowAgents: () => [
          {
            id: provider.agent.id,
            displayName: provider.agent.displayName,
            system: provider.agent.system,
            available: true
          }
        ],
        credentialForN8n: () => ({
          id: 'WorkflowFix00100',
          name: 'Workflow fixture',
          type: 'httpHeaderAuth' as const,
          data: { name: 'Authorization', value: `Bearer ${token}` }
        })
      }
      launcher = new N8nWorkflowLaunchOwner(kernel.getN8nWorkflowLaunchJournal(), host, connection)
      const text = JSON.stringify(provider.source)
      const preview = new N8nStudioWorkflowImporter(host, client, {
        connectionId,
        engineConnectionId
      }).preview({ connectionId, text })
      expect(preview.ready).toBe(true)
      expect(preview.agent?.id).toBe(provider.agent.id)
      const request = {
        connectionId,
        engineConnectionId: preview.engineConnectionId,
        text,
        sourceHash: preview.sourceHash,
        workflowRunId: 'run',
        correlationId: 'correlation'
      }
      const executionOwner = new N8nExecutionControlOwner(
        client,
        {
          readTask: (input) => tasks.status(input),
          cancelTask: (input) => nativeControls.cancel(input),
          status: host.status
        },
        engineConnectionId
      )
      const requiredLauncher = () => {
        if (!launcher) {
          throw new Error('fixture_owner_unavailable')
        }
        return launcher
      }
      const executionScope = (input: { connectionId: string; executionId: string }) => {
        expect(input.connectionId).toBe(connectionId)
        return input.executionId
      }
      const consumer = createEaselN8nConsumer(
        {
          runs: {
            start: (input: unknown) => {
              expect(input).toEqual(request)
              return requiredLauncher().start(input)
            },
            get: (input: unknown) => requiredLauncher().get(input)
          },
          executions: {
            getControls: (input: { connectionId: string; executionId: string }) =>
              executionOwner.read(executionScope(input)),
            getOutputs: (input: { connectionId: string; executionId: string }) =>
              executionOwner.outputs(executionScope(input)),
            cancel: (input: { connectionId: string; executionId: string }) =>
              executionOwner.cancel(executionScope(input))
          }
        },
        { ...request, definition: provider.source }
      )
      await expect(consumer.start()).resolves.toEqual({
        launch: null,
        deliveryUnverifiable: true
      })
      expect(triggerRequests).toBe(1)
      launcher = new N8nWorkflowLaunchOwner(kernel.getN8nWorkflowLaunchJournal(), host, connection)
      await poll(async () => {
        const result = await launcher?.get({ connectionId, workflowRunId: 'run' })
        return !!result?.executionId
      }, 60_000)
      const executionId = (await launcher.get({ connectionId, workflowRunId: 'run' }))?.executionId
      if (!executionId) {
        throw new Error('fixture_execution_missing')
      }
      await poll(async () => {
        const state = (await consumer.read()).state
        if (state === 'failed') {
          throw new Error('original_task_failed')
        }
        return state === 'succeeded'
      }, provider.timeoutMs)
      const consumed = await consumer.read()
      expect(consumed.state).toBe('succeeded')
      const result = consumed.outputs
      if (!result) {
        throw new Error('fixture_saved_outputs_missing')
      }
      expect(result.outputs).toHaveLength(1)
      const verified = await provider.verify()
      for (const sha256 of [
        verified.artifactSha256,
        ...(verified.additionalArtifactSha256 ?? [])
      ]) {
        expect(result.outputs[0]?.receipt.artifactRefs.some((ref) => ref.sha256 === sha256)).toBe(
          true
        )
      }
      const accepted = await tasks.status({
        executionId,
        engineConnectionId,
        nodeId: 'image',
        requestId: 'first',
        managedAgentId: provider.agent.id
      })
      expect(accepted?.status).toBe('completed')
      expect(accepted?.binding.sessionId).toBe(binding.sessionId)
      expect(result.outputs[0]?.receipt.nativeTurnId).toBe(accepted?.turnId)
      await launcher.start(request)
      await consumer.start()
      await expect(consumer.cancel()).resolves.toBeNull()
      expect(triggerRequests).toBe(1)
      expect(provider.sends()).toBe(1)
      expect(
        (await client.listExecutions({ workflowId: result.execution.workflowId, limit: 250 })).data
      ).toHaveLength(1)
      proof = JSON.stringify(
        {
          status: 'pass',
          directory,
          originalN8nVersion: '2.41.7',
          actualProtectedTriggerRequests: triggerRequests,
          originalExecutionId: executionId,
          providerSends: provider.sends(),
          actualArtifactSha256: verified.artifactSha256,
          additionalArtifactSha256: verified.additionalArtifactSha256 ?? [],
          artifactProducer: provider.live
            ? 'original_native_reply_file_links'
            : 'lifecycle_fixture',
          businessScenario:
            process.env.ORCA_N8N_LIVE_WORKBUDDY === '1'
              ? process.env.ORCA_N8N_WORKBUDDY_VERIFY_OUTPUT === '1'
                ? 'workbuddy_native_report_output_verification'
                : 'workbuddy_native_report'
              : (process.env.ORCA_N8N_LIVE_EASEL_SCENARIO ?? null),
          scenarioEvidence: verified.evidence,
          managedAgentId: provider.agent.id,
          nativeSessionId: binding.sessionId,
          artifactMediaType: result.outputs[0]?.receipt.artifactRefs[0]?.mediaType,
          originalNativeTurn: result.outputs[0]?.receipt.nativeTurnId,
          outputs: result.outputs.length,
          fixtureProvider: !provider.live,
          liveProviderAcceptance: provider.live,
          consumer: 'createEaselN8nConsumer',
          build: false,
          push: false
        },
        null,
        2
      )
    } finally {
      await key?.revoke()
      await engine.stop()
      await bridge.close()
      queue.close()
      kernel.close()
      await provider.close()
    }
    // A receipt is successful only after this test's owned resources have closed.
    await writeFile(join(directory, 'result.json'), proof)
    console.log(JSON.stringify({ status: 'pass', receipt: join(directory, 'result.json') }))
  },
  process.env.ORCA_N8N_LIVE_EASEL_SCENARIO || process.env.ORCA_N8N_LIVE_WORKBUDDY === '1'
    ? 720_000
    : 120_000
)
