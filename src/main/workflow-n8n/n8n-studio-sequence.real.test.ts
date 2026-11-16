import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { N8nBusinessApprovalFeedbackSchema } from '../../shared/workflow-n8n-execution-controls'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { N8nEngineClient } from './n8n-engine-client'
import { businessApprovalResumeUrl } from './n8n-execution-snapshot'
import { readN8nReviewedStageContext } from './n8n-reviewed-stage-context'
import { ensureN8nEngineNamespace, readN8nEngineNamespace } from './n8n-engine-namespace'
import { N8nNativeAgentTasks } from './n8n-native-agent-task'
import { N8nNativeTaskOutput } from './n8n-native-task-output'
import type { N8nNativeOutputReceipt } from '../../shared/workflow-n8n-execution-outputs'
import { N8nNativeTaskControls } from './n8n-native-task-controls'
import { startN8nAgentTaskHttp } from './n8n-agent-task-http'
import { N8nWorkflowLaunchOwner } from './n8n-workflow-launch-owner'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { N8nStudioWorkflowImporter } from './n8n-studio-workflow-importer'
import { easelSequenceFixture } from './n8n-studio-sequence.fixture'

/** Actual pinned engine and original owners; provider bytes/lifecycle are deliberately synthetic. */
it.skipIf(process.env.ORCA_REAL_N8N_SEQUENCE !== '1')(
  'runs ten Easel stages with predecessor receipts and two durable human waits across restarts',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    if (!cli || !process.env.N8N_NODE_PATH) {
      throw new Error('pinned_n8n_runtime_required')
    }
    expect(
      JSON.parse(await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')).version
    ).toBe('2.41.7')
    const directory = await mkdtemp(join(tmpdir(), 'studio-n8n-sequence-'))
    const engine = await prepareApprovalRuntime(join(directory, 'engine'))
    const { source, provider } = easelSequenceFixture(directory)
    const firstGate = 'design-table: Human approval'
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
    let launcher: N8nWorkflowLaunchOwner | undefined
    const tasks = new N8nNativeAgentTasks({
      connectionId: 'sequence-bridge',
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
    const materialize = vi.spyOn(outputs, 'materialize')
    const reviewed: N8nNativeOutputReceipt[] = []
    let firstApprovalRef: string | undefined
    let firstApprovalLink: string | null = null
    const firstNotes = '第2场保留原素材。\n{{ feedback is literal data }}'
    let feedbackBeforeRestart: unknown
    const token = randomBytes(32).toString('hex')
    const nativeControls = new N8nNativeTaskControls(tasks, queue)
    const bridge = await startN8nAgentTaskHttp(tasks, outputs, nativeControls, { token })
    let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
    const waits: { node: string; sends: number; outputCount: number }[] = []
    let triggerRequests = 0
    let succeeded = false
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, {
        nativeBridgeCredentials: true,
        workflowPublication: true
      })
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey, async (url, options) => {
        if (new URL(String(url)).pathname.startsWith('/webhook/') && options?.method === 'POST') {
          triggerRequests++
        }
        return fetch(url, options)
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
          connectionId: 'sequence-bridge',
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
          id: 'SequenceFix00100',
          name: 'Sequence fixture',
          type: 'httpHeaderAuth' as const,
          data: { name: 'Authorization', value: `Bearer ${token}` }
        })
      }
      launcher = new N8nWorkflowLaunchOwner(kernel.getN8nWorkflowLaunchJournal(), host, connection)
      const text = JSON.stringify(source)
      const preview = new N8nStudioWorkflowImporter(host, client, {
        connectionId,
        engineConnectionId
      }).preview({ connectionId, text })
      expect(preview.ready).toBe(true)
      const request = {
        connectionId,
        engineConnectionId,
        text,
        sourceHash: preview.sourceHash,
        workflowRunId: 'sequence-run',
        correlationId: 'sequence-correlation'
      }
      const started = await launcher.start(request)
      const executionId = started.executionId
      if (!executionId) {
        throw new Error('fixture_execution_missing')
      }
      const controls = new N8nExecutionControlOwner(
        client,
        {
          readTask: (input) => tasks.status(input),
          cancelTask: (input) => nativeControls.cancel(input),
          status: host.status
        },
        engineConnectionId
      )
      for (const [index, node] of [firstGate, 'preview: Human approval'].entries()) {
        await poll(async () => {
          const snapshot = await client.getExecutionSnapshot(executionId)
          if (snapshot.status === 'error') {
            throw new Error(`sequence_failed_before_${node}`)
          }
          return (
            snapshot.status === 'waiting' && snapshot.data?.resultData.lastNodeExecuted === node
          )
        }, 360_000)
        expect(provider.sends()).toBe(index === 0 ? 4 : 8)
        const before = await controls.read(executionId)
        if (!before.businessApprovalRef) {
          throw new Error('n8n_business_approval_ref_missing')
        }
        expect(before.businessApprovalRef).toMatch(/^sha256:[a-f0-9]{64}$/)
        expect(before.businessApprovalPrompt).toContain(
          index === 0 ? 'approve-design' : 'approve-preview'
        )
        const saved = await controls.outputs(executionId)
        expect(saved.outputs).toHaveLength(index === 0 ? 4 : 8)
        const stage = saved.outputs[index === 0 ? 3 : 7]
        if (!stage) {
          throw new Error('reviewed_stage_receipt_missing')
        }
        reviewed.push(stage.receipt)
        if (index === 0) {
          firstApprovalRef = before.businessApprovalRef
          firstApprovalLink = businessApprovalResumeUrl(
            await client.getExecutionSnapshot(executionId)
          )
        } else {
          const observed = await client.getExecutionSnapshot(executionId)
          const firstJson =
            observed.data?.resultData.runData?.[firstGate]?.at(-1)?.data?.main?.[0]?.[0]?.json
          const feedback = z
            .object({
              body: N8nBusinessApprovalFeedbackSchema.extend({ decision: z.literal('approved') })
            })
            .parse(firstJson).body
          expect(feedback.notes).toBe(firstNotes)
          expect(feedback.approvalRef).toBe(firstApprovalRef)
          feedbackBeforeRestart = feedback
          const launch = kernel.getN8nWorkflowLaunchJournal().get(request.workflowRunId)
          if (!launch) {
            throw new Error('original_launch_missing')
          }
          const context = readN8nReviewedStageContext(
            launch,
            observed,
            'design-table',
            firstGate,
            0
          )
          expect(context.notes).toBe(firstNotes)
          expect(context.receipt).toEqual(reviewed[0])
          expect(before.businessApprovalRef).not.toBe(firstApprovalRef)
          await expect(controls.decide(executionId, 'approved', firstApprovalRef)).rejects.toThrow(
            'n8n_business_approval_ref_mismatch'
          )
          if (!firstApprovalLink) {
            throw new Error('first_approval_link_missing')
          }
          // A delayed signed POST must also be refused by the actual current Wait node.
          await expect(
            client.resumeBusinessApproval(executionId, firstApprovalLink, 'approved')
          ).rejects.toThrow('n8n_business_approval_http_404')
          expect(
            (await client.getExecutionSnapshot(executionId)).data?.resultData.lastNodeExecuted
          ).toBe(node)
          expect((await controls.read(executionId)).businessApprovalRef).toBe(
            before.businessApprovalRef
          )
          expect(provider.sends()).toBe(index === 0 ? 4 : 8)
        }
        waits.push({ node, sends: provider.sends(), outputCount: saved.outputs.length })
        await engine.stop()
        await engine.start()
        launcher = new N8nWorkflowLaunchOwner(
          kernel.getN8nWorkflowLaunchJournal(),
          host,
          connection
        )
        const recovered = await launcher.start(request)
        expect(recovered.executionId).toBe(executionId)
        expect(provider.sends()).toBe(index === 0 ? 4 : 8)
        if (index === 1) {
          const after = await client.getExecutionSnapshot(executionId)
          const json =
            after.data?.resultData.runData?.[firstGate]?.at(-1)?.data?.main?.[0]?.[0]?.json
          expect(
            z
              .object({
                body: N8nBusinessApprovalFeedbackSchema.extend({ decision: z.literal('approved') })
              })
              .parse(json).body
          ).toEqual(feedbackBeforeRestart)
          const launch = kernel.getN8nWorkflowLaunchJournal().get(request.workflowRunId)
          if (!launch) {
            throw new Error('original_launch_missing')
          }
          expect(
            readN8nReviewedStageContext(launch, after, 'design-table', firstGate, 0)
          ).toMatchObject({
            notes: firstNotes,
            receipt: reviewed[0],
            approvalRef: firstApprovalRef
          })
        }
        expect((await controls.read(executionId)).businessApprovalRef).toBe(
          before.businessApprovalRef
        )
        // Also verify that the retained disposable CLI helper consumes the scoped address.
        await (index === 0
          ? controls.decide(executionId, 'approved', before.businessApprovalRef, firstNotes)
          : engine.resume('approved'))
      }
      await poll(async () => {
        const snapshot = await client.getExecutionSnapshot(executionId)
        if (snapshot.status === 'error') {
          throw new Error('sequence_failed_after_approval')
        }
        return snapshot.status === 'success'
      }, 360_000)
      expect(provider.sends()).toBe(10)
      expect(triggerRequests).toBe(1)
      const saved = await controls.outputs(executionId)
      expect(new Set(saved.outputs.map((entry) => entry.receipt.nodeId)).size).toBe(10)
      for (const expectedReceipt of reviewed) {
        expect(materialize).toHaveBeenCalledWith(expect.objectContaining({ expectedReceipt }))
        expect(
          saved.outputs.find((entry) => entry.receipt.nodeId === expectedReceipt.nodeId)?.receipt
        ).toEqual(expectedReceipt)
      }
      if (process.env.ORCA_N8N_SEQUENCE_RECEIPT_PATH) {
        await writeFile(
          process.env.ORCA_N8N_SEQUENCE_RECEIPT_PATH,
          JSON.stringify(
            {
              engine: '2.41.7',
              waits,
              executionId,
              triggerRequests,
              providerSends: provider.sends(),
              nativeStages: 10,
              predecessorReceiptHandoffs: 9,
              realEngineRestarts: 2,
              approvedReceiptVersions: reviewed.length,
              approvedVersionBindingsVerified: true,
              staleApprovalViewRefused: true,
              delayedSignedPostRefusedByEngine: true,
              approvalTestRuntimeScopedAddressVerified: true,
              reviewNotesPersistedVerbatim: true,
              reviewNotesBoundToCheckpointRef: true,
              reviewNotesPersistedAcrossRestart: true,
              historicalInputReceiptAndFeedbackBound: true,
              fixtureProvider: true,
              validMedia: false,
              liveModelAcceptance: false,
              originalWholeFilmAccepted: false
            },
            null,
            2
          )
        )
      }
      succeeded = true
    } finally {
      await key?.revoke()
      await engine.stop()
      await bridge.close()
      queue.close()
      kernel.close()
      await provider.close()
      if (!succeeded) {
        const entries = await readdir(join(directory, 'engine'))
        for (const entry of entries.filter((name) => name.endsWith('-private.log'))) {
          let diagnostic = (await readFile(join(directory, 'engine', entry), 'utf8')).slice(-6000)
          diagnostic = diagnostic.split(token).join('[redacted]')
          if (key) {
            diagnostic = diagnostic.split(key.apiKey).join('[redacted]')
          }
          const receiptPath = process.env.ORCA_N8N_SEQUENCE_RECEIPT_PATH
          if (receiptPath) {
            await writeFile(`${receiptPath}.failure.log`, diagnostic, { mode: 0o600 })
          }
        }
      }
      await rm(directory, { recursive: true, force: true })
    }
  },
  // Ten production receipt intervals and two engine restarts.
  840_000
)
