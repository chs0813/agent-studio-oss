import { workflowLaunchSource } from './n8n-workflow-launch.fixture'
import { studioSequenceSource } from './n8n-studio-sequence.fixture'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { N8nWorkflowLaunchOwner } from './n8n-workflow-launch-owner'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import { N8nWorkflowCreateSchema } from '../../shared/workflow-n8n-engine-types'
import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'
import { recoverN8nCallbackHost } from '../startup/n8n-callback-recovery'
import { STUDIO_RUNTIME_PARAMETER_LIMITS } from '../../shared/studio-runtime-parameters'

const owned: CollaborationKernelRepository[] = []
afterEach(() => owned.splice(0).forEach((kernel) => kernel.close()))
function fixture() {
  const kernel = new CollaborationKernelRepository(':memory:')
  owned.push(kernel)
  const source = workflowLaunchSource()
  const text = JSON.stringify(source)
  const scope = {
    connectionId: '00000000-0000-4000-8000-000000000001',
    engineConnectionId: 'engine-a'
  }
  const request = {
    ...scope,
    text,
    sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`,
    workflowRunId: 'run',
    correlationId: 'correlation'
  }
  const bridge = {
    running: true,
    connectionId: 'bridge-a',
    bridgeUrl: 'http://127.0.0.1:1234',
    protectionGap: null,
    capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
  }
  const binding = {
    agent: 'codex',
    managedAgentId: 'existing',
    sessionId: 'original',
    cwd: '/original',
    model: 'original-model'
  }
  const credential = {
    id: 'credential',
    name: 'Existing bridge',
    type: 'httpHeaderAuth' as const,
    data: { name: 'Authorization', value: 'Bearer test' }
  }
  let snapshot: N8nExecutionSnapshot | null = null
  const client = {
    installNativeBridgeCredential: vi.fn().mockResolvedValue(credential),
    createWorkflow: vi.fn().mockImplementation(async () => ({
      id: 'flow',
      name: 'Easel image',
      active: false,
      versionId: 'version'
    })),
    publishWorkflowVersion: vi.fn().mockResolvedValue({}),
    waitForWebhookRegistration: vi.fn().mockResolvedValue(undefined),
    triggerAutomation: vi
      .fn()
      .mockImplementation(async (path: string, _token: string, body: unknown) => {
        snapshot = {
          id: 'execution',
          workflowId: 'flow',
          workflowVersionId: 'version',
          status: 'running',
          mode: 'webhook',
          startedAt: null,
          stoppedAt: null,
          workflowData: {
            nodes: [
              {
                name: 'Start',
                type: 'n8n-nodes-base.webhook',
                parameters: { path, httpMethod: 'POST', authentication: 'headerAuth' },
                credentials: { httpHeaderAuth: { id: credential.id } }
              }
            ]
          },
          data: { resultData: { runData: { Start: [{ data: { main: [[{ json: { body } }]] } }] } } }
        }
        return { executionId: 'execution', workflowId: 'flow', intentId: 'run' }
      }),
    getExecutionSnapshot: vi.fn().mockImplementation(async () => {
      if (!snapshot) {
        throw new Error('not found')
      }
      return snapshot
    }),
    listExecutions: vi
      .fn()
      .mockImplementation(async () => ({ data: snapshot ? [snapshot] : [], nextCursor: null }))
  }
  const host = {
    readTask: vi.fn().mockResolvedValue(null),
    status: () => bridge,
    workflowBinding: vi.fn().mockResolvedValue(binding),
    credentialForN8n: () => credential
  }
  const connection = {
    status: () => ({ settings: scope }),
    client: () => client,
    verifiedNativeEngineIdentities: async () => [scope.engineConnectionId]
  }
  const owner = new N8nWorkflowLaunchOwner(kernel.getN8nWorkflowLaunchJournal(), host, connection)
  return { kernel, request, owner, client, host, bridge, binding, scope, source, connection }
}

describe('public controlled workflow launch uses original n8n and native owners', () => {
  it('records original terminal evidence so later cold callback recovery skips completed history', async () => {
    const f = fixture()
    await f.owner.start(f.request)
    const snapshot = await f.client.getExecutionSnapshot()
    f.client.getExecutionSnapshot.mockResolvedValue({
      ...snapshot,
      status: 'success',
      stoppedAt: new Date().toISOString()
    })
    f.bridge.running = false
    const journal = f.kernel.getN8nWorkflowLaunchJournal()
    const ensureReady = vi.fn(async () => {})
    const input = {
      connectionId: f.bridge.connectionId,
      pendingNativeWork: false,
      limit: STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.default,
      journal,
      ensureReady,
      verify: (launch: { workflowRunId: string; executionId?: string }) =>
        launch.executionId
          ? f.owner.verifyExecutionForRecovery(launch.workflowRunId, launch.executionId)
          : Promise.resolve()
    }
    await recoverN8nCallbackHost(input)
    expect(journal.get(f.request.workflowRunId)?.terminalExecution?.status).toBe('success')
    expect(ensureReady).not.toHaveBeenCalled()
    f.client.getExecutionSnapshot.mockClear()
    await recoverN8nCallbackHost(input)
    expect(f.client.getExecutionSnapshot).not.toHaveBeenCalled()
  })

  it.each(['running', 'unverifiable'] as const)(
    'restores callbacks from original %s execution facts without replaying the workflow',
    async (status) => {
      const f = fixture()
      await f.owner.start(f.request)
      if (status === 'unverifiable') {
        f.client.getExecutionSnapshot.mockRejectedValue(new Error('engine unavailable'))
      }
      f.bridge.running = false
      const ensureReady = vi.fn(async () => {
        f.bridge.running = true
      })
      const before = f.client.triggerAutomation.mock.calls.length
      f.client.listExecutions.mockClear()
      await recoverN8nCallbackHost({
        connectionId: f.bridge.connectionId,
        pendingNativeWork: false,
        limit: STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.default,
        journal: f.kernel.getN8nWorkflowLaunchJournal(),
        ensureReady,
        verify: (launch) =>
          launch.executionId
            ? f.owner.verifyExecutionForRecovery(launch.workflowRunId, launch.executionId)
            : Promise.resolve()
      })
      expect(ensureReady).toHaveBeenCalledOnce()
      expect(f.client.triggerAutomation).toHaveBeenCalledTimes(before)
      expect(f.client.listExecutions).not.toHaveBeenCalled()
      expect(
        f.kernel.getN8nWorkflowLaunchJournal().get(f.request.workflowRunId)?.terminalExecution
      ).toBeUndefined()
    }
  )
  it('reads, resumes and admits the frozen launch after credential renewal on the same engine', async () => {
    const f = fixture()
    await f.owner.start(f.request)
    const original = f.kernel.getN8nWorkflowLaunchJournal().get('run')
    f.scope.connectionId = '00000000-0000-4000-8000-000000000002'
    const renewed = { ...f.request, connectionId: f.scope.connectionId }
    await expect(
      f.owner.get({ connectionId: f.request.connectionId, workflowRunId: 'run' })
    ).rejects.toThrow('n8n_execution_connection_changed')
    await expect(f.owner.start(f.request)).rejects.toThrow('n8n_execution_connection_changed')
    expect(
      await f.owner.get({ connectionId: renewed.connectionId, workflowRunId: 'run' })
    ).toMatchObject({
      connectionId: renewed.connectionId,
      engineConnectionId: 'engine-a',
      executionId: 'execution'
    })
    expect(await f.owner.start(renewed)).toMatchObject({ connectionId: renewed.connectionId })
    expect(
      await f.owner.prepare({
        executionId: 'execution',
        engineConnectionId: 'engine-a',
        nodeId: 'image',
        requestId: 'first',
        managedAgentId: 'existing',
        text: 'Use the existing image module.',
        workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
      })
    ).toEqual({ binding: f.binding })
    expect(f.kernel.getN8nWorkflowLaunchJournal().get('run')).toEqual(original)
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
    f.scope.engineConnectionId = 'foreign-engine'
    f.client.getExecutionSnapshot.mockClear()
    await expect(
      f.owner.get({ connectionId: renewed.connectionId, workflowRunId: 'run' })
    ).rejects.toThrow('n8n_execution_engine_mismatch')
    await expect(f.owner.start(renewed)).rejects.toThrow('n8n_execution_engine_mismatch')
    expect(f.client.getExecutionSnapshot).not.toHaveBeenCalled()
  })
  it('rejects a missing resume source before writing a launch or publishing to n8n', async () => {
    const f = fixture()
    await expect(
      f.owner.start({
        ...f.request,
        easelResume: { sourceWorkflowRunId: 'missing', resumeAtStage: 'transcribe' }
      })
    ).rejects.toThrow('n8n_easel_resume_source_unverifiable')
    expect(f.client.installNativeBridgeCredential).not.toHaveBeenCalled()
    expect(f.client.createWorkflow).not.toHaveBeenCalled()
    expect(f.kernel.getN8nWorkflowLaunchJournal().get('run')).toBeNull()
  })
  it('freezes certified prefix recovery through the public launch owner across connection renewal', async () => {
    const f = fixture()
    const prefix = await easelPrefixFixture()
    f.scope.engineConnectionId = 'engine'
    f.bridge.connectionId = prefix.bridgeConnectionId
    f.host.workflowBinding.mockResolvedValue(prefix.item.binding)
    f.host.readTask.mockResolvedValue(prefix.item)
    prefix.sourceLaunch.connectionId = '00000000-0000-4000-8000-000000000002'
    f.kernel.getN8nWorkflowLaunchJournal().update('original-run', () => prefix.sourceLaunch)
    const read = f.client.getExecutionSnapshot.getMockImplementation()!
    f.client.getExecutionSnapshot.mockImplementation(async (id?: string) =>
      id === '14' ? prefix.execution : read()
    )
    const text = JSON.stringify(prefix.source)
    const request = {
      ...f.request,
      ...f.scope,
      text,
      sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`,
      easelResume: prefix.resume
    }
    await f.owner.start(request)
    const draft = f.client.createWorkflow.mock.calls[0]?.[0]
    expect(draft?.nodes.filter((node) => node.name.endsWith('Submit native task'))).toHaveLength(9)
    expect(f.kernel.getN8nWorkflowLaunchJournal().get('run')?.reusedOutputs).toEqual([
      prefix.receipt
    ])
    await f.owner.start(request)
    expect(f.client.createWorkflow).toHaveBeenCalledTimes(1)
    await expect(
      f.owner.start({ ...request, easelResume: { ...prefix.resume, resumeAtStage: 'scenes' } })
    ).rejects.toThrow('n8n_workflow_launch_request_conflict')
  })
  it.each([false, true])(
    'freezes the complete artifact-json prompt (sequence: %s)',
    async (sequence) => {
      const f = fixture()
      const base = sequence ? studioSequenceSource() : f.source
      const source = {
        ...base,
        nodes: base.nodes.map((node) =>
          node.type === 'agent_task'
            ? {
                ...node,
                config: {
                  ...node.config,
                  output: {
                    mode: 'structured',
                    source: 'artifact_json',
                    schema: {
                      type: 'object',
                      properties: { ok: { type: 'boolean' } },
                      required: ['ok']
                    }
                  }
                }
              }
            : node
        )
      }
      const text = JSON.stringify(source)
      await f.owner.start({
        ...f.request,
        text,
        sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`
      })
      const created = N8nWorkflowCreateSchema.parse(f.client.createWorkflow.mock.calls[0][0])
      const delivered = created.nodes
        .filter((node) => node.name.includes('Submit native task'))
        .map((node) => {
          const body = node.parameters.jsonBody
          if (typeof body !== 'string') {
            throw new Error('fixture_submit_body_missing')
          }
          const literal = body.match(/text: ("(?:[^"\\]|\\.)*")/)
          if (!literal) {
            throw new Error('fixture_prompt_literal_missing')
          }
          const value: unknown = JSON.parse(literal[1])
          if (typeof value !== 'string') {
            throw new Error('fixture_prompt_not_text')
          }
          return value
        })
      const saved = f.kernel.getN8nWorkflowLaunchJournal().get('run')
      expect(delivered).toHaveLength(sequence ? 3 : 1)
      expect(saved?.prompt).toBe(delivered[0])
      if (sequence) {
        expect(saved?.tasks?.map((task) => task.prompt)).toEqual(delivered)
      }
      if (!sequence) {
        const submission = {
          executionId: 'execution',
          engineConnectionId: 'engine-a',
          nodeId: 'image',
          requestId: 'first',
          managedAgentId: 'existing',
          text: delivered[0],
          workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
        }
        await expect(f.owner.prepare(submission)).resolves.toEqual({ binding: f.binding })
        await expect(
          f.owner.prepare({ ...submission, text: 'Use the existing image module.' })
        ).rejects.toThrow('n8n_workflow_admission_mismatch')
      }
    }
  )

  it('freezes each stage and recovers all original bindings without another trigger or new sessions', async () => {
    const f = fixture()
    const source = studioSequenceSource()
    source.nodes[3].config.target = { mode: 'fixed_agent', agentId: 'reviewer' }
    f.host.workflowBinding.mockImplementation(async (id: string) =>
      id === 'reviewer'
        ? { ...f.binding, agent: 'hermes', managedAgentId: id, sessionId: 'original-reviewer' }
        : f.binding
    )
    const text = JSON.stringify(source)
    const request = {
      ...f.request,
      text,
      sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`
    }
    await f.owner.start(request)
    expect(f.host.workflowBinding).toHaveBeenCalledTimes(2)
    const journal = f.kernel.getN8nWorkflowLaunchJournal()
    const saved = journal.get('run')
    expect(saved?.tasks?.map((task) => task.nodeId)).toEqual(['design-table', 'preview', 'deliver'])
    const recovered = new N8nWorkflowLaunchOwner(journal, f.host, f.connection)
    f.host.workflowBinding.mockRejectedValue(new Error('current configuration changed'))
    await recovered.start(request)
    const execution = await f.client.getExecutionSnapshot()
    const runData = execution.data?.resultData.runData
    if (!runData) {
      throw new Error('fixture_execution_data_missing')
    }
    const created = N8nWorkflowCreateSchema.parse(f.client.createWorkflow.mock.calls.at(0)?.at(0))
    execution.workflowData.nodes.push(
      ...N8nExecutionSnapshotSchema.shape.workflowData.shape.nodes.parse(
        created.nodes.filter((node) => node.type === 'n8n-nodes-base.set')
      )
    )
    for (const [stageIndex, task] of (saved?.tasks ?? []).entries()) {
      const submission = {
        executionId: 'execution',
        engineConnectionId: 'engine-a',
        requestId: 'first',
        nodeId: task.nodeId,
        managedAgentId: task.binding.managedAgentId,
        text: task.prompt,
        workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
      }
      await expect(recovered.prepare(submission)).rejects.toThrow('stage_not_reached')
      const identity =
        stageIndex === 0 ? 'Native task identity' : `${task.nodeId}: Native task identity`
      runData[identity] = [
        {
          data: {
            main: [
              [
                {
                  json: {
                    executionId: 'execution',
                    engineConnectionId: 'engine-a',
                    requestId: 'first',
                    nodeId: task.nodeId,
                    managedAgentId: task.binding.managedAgentId
                  }
                }
              ]
            ]
          }
        }
      ]
      expect(await recovered.prepare(submission)).toEqual({ binding: task.binding })
      await expect(
        recovered.prepare({ ...submission, text: `${submission.text}changed` })
      ).rejects.toThrow('admission_mismatch')
      await expect(recovered.prepare({ ...submission, managedAgentId: 'other' })).rejects.toThrow(
        'admission_mismatch'
      )
      await expect(recovered.prepare({ ...submission, nodeId: 'unadmitted' })).rejects.toThrow(
        'admission_mismatch'
      )
    }
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
    expect(f.host.workflowBinding).toHaveBeenCalledTimes(2)
  })
  it('atomically claims workflow creation for concurrent owners of one request', async () => {
    const f = fixture()
    await Promise.all([f.owner.start(f.request), f.owner.start(f.request)])
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
  })
  it('admits reached stages on an original same-version retry without rebinding older execution pages', async () => {
    const f = fixture()
    const text = JSON.stringify(studioSequenceSource())
    await f.owner.start({
      ...f.request,
      text,
      sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`
    })
    const original = await f.client.getExecutionSnapshot()
    const created = N8nWorkflowCreateSchema.parse(f.client.createWorkflow.mock.calls[0][0])
    original.workflowData.nodes.push(
      ...N8nExecutionSnapshotSchema.shape.workflowData.shape.nodes.parse(
        created.nodes.filter((node) => node.type === 'n8n-nodes-base.set')
      )
    )
    const retry = { ...original, id: 'retry', retryOf: original.id }
    f.client.getExecutionSnapshot.mockImplementation(async (id?: string) =>
      id === 'retry' ? retry : original
    )
    const launch = f.kernel.getN8nWorkflowLaunchJournal().get('run')!
    const task = launch.tasks![1]!
    const request = {
      executionId: 'retry',
      engineConnectionId: 'engine-a',
      nodeId: task.nodeId,
      requestId: 'first',
      managedAgentId: 'existing',
      text: task.prompt,
      workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
    }
    await expect(f.owner.prepare(request)).rejects.toThrow('stage_not_reached')
    retry.data!.resultData.runData![`${task.nodeId}: Native task identity`] = [
      {
        data: {
          main: [
            [
              {
                json: {
                  executionId: request.executionId,
                  engineConnectionId: request.engineConnectionId,
                  nodeId: request.nodeId,
                  requestId: request.requestId,
                  managedAgentId: request.managedAgentId
                }
              }
            ]
          ]
        }
      }
    ]
    await expect(f.owner.prepare(request)).resolves.toEqual({ binding: f.binding })
    expect(
      (await f.owner.get({ connectionId: f.scope.connectionId, workflowRunId: 'run' }))?.executionId
    ).toBe('retry')
    await expect(f.owner.prepare({ ...request, executionId: original.id })).rejects.toThrow(
      /stage_not_reached|execution_identity_unverifiable/
    )
    expect(f.kernel.getN8nWorkflowLaunchJournal().get('run')?.executionId).toBe('retry')
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
  })
  it('never recreates a workflow after its creation response was lost', async () => {
    const f = fixture()
    f.client.createWorkflow.mockRejectedValue(new Error('creation response lost'))
    await expect(f.owner.start(f.request)).rejects.toThrow('creation response lost')
    await expect(f.owner.start(f.request)).rejects.toThrow('n8n_workflow_creation_unverifiable')
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
    expect(f.client.triggerAutomation).not.toHaveBeenCalled()
    expect(
      (await f.owner.get({ connectionId: f.scope.connectionId, workflowRunId: 'run' }))
        ?.creationRequestedAt
    ).toBeDefined()
  })
  it('publishes the protected linear consumer once and freezes the original native binding', async () => {
    const f = fixture()
    const result = await f.owner.start(f.request)
    expect(result.executionId).toBe('execution')
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
    expect(f.client.publishWorkflowVersion).toHaveBeenCalledWith('flow', 'version')
    expect(f.kernel.getN8nWorkflowLaunchJournal().get('run')?.binding).toEqual(f.binding)
    await f.owner.start(f.request)
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
  })
  it('recovers a lost trigger response after restart without another trigger or creation', async () => {
    const f = fixture()
    const actual = f.client.triggerAutomation.getMockImplementation()
    f.client.triggerAutomation.mockImplementation(async (...args) => {
      await actual?.(...args)
      throw new Error('response lost')
    })
    await expect(f.owner.start(f.request)).rejects.toThrow('response lost')
    const restarted = new N8nWorkflowLaunchOwner(f.kernel.getN8nWorkflowLaunchJournal(), f.host, {
      status: () => ({ settings: f.scope }),
      client: () => f.client,
      verifiedNativeEngineIdentities: async () => [f.scope.engineConnectionId]
    })
    expect(
      (await restarted.get({ connectionId: f.scope.connectionId, workflowRunId: 'run' }))
        ?.executionId
    ).toBe('execution')
    await restarted.start(f.request)
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
  })
  it('refuses changed source and service before creating or resending native work', async () => {
    const f = fixture()
    await f.owner.start(f.request)
    await expect(
      f.owner.start({ ...f.request, sourceHash: `sha256:${'a'.repeat(64)}` })
    ).rejects.toThrow()
    await expect(
      f.owner.get({ connectionId: '00000000-0000-4000-8000-000000000002', workflowRunId: 'run' })
    ).rejects.toThrow()
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
    expect(f.client.triggerAutomation).toHaveBeenCalledOnce()
  })
  it('admits only the frozen text, Agent, version and original protected execution', async () => {
    const f = fixture()
    await f.owner.start(f.request)
    const submission = {
      executionId: 'execution',
      engineConnectionId: 'engine-a',
      nodeId: 'image',
      requestId: 'first',
      managedAgentId: 'existing',
      text: 'Use the existing image module.',
      workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
    }
    f.binding.cwd = '/changed-after-launch'
    expect(await f.owner.prepare(submission)).toEqual({
      binding: { ...f.binding, cwd: '/original' }
    })
    await expect(f.owner.prepare({ ...submission, text: 'another prompt' })).rejects.toThrow()
    await expect(
      f.owner.prepare({ ...submission, managedAgentId: 'another-agent' })
    ).rejects.toThrow()
  })
})
