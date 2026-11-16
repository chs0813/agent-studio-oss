import { afterEach, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { addN8nWorkflowTrigger } from './n8n-workflow-trigger'
import { N8nWorkflowLaunchSchema } from './n8n-workflow-launch-types'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import { n8nNativeBridgeCredentialId } from './n8n-native-bridge-credential'
import type { N8nAgentTaskIdentity } from './n8n-native-agent-task'
import { N8nExecutionControlOwner } from './n8n-execution-controls'

const owned: CollaborationKernelRepository[] = []
afterEach(() => owned.splice(0).forEach((kernel) => kernel.close()))
async function fixture() {
  const f = await easelPrefixFixture()
  const kernel = new CollaborationKernelRepository(':memory:')
  owned.push(kernel)
  const journal = kernel.getN8nWorkflowLaunchJournal()
  journal.update(f.sourceLaunch.workflowRunId, () => f.sourceLaunch)
  const launch = N8nWorkflowLaunchSchema.parse({
    ...f.sourceLaunch,
    workflowRunId: 'resume-run',
    intentId: 'resume-run',
    executionId: '16',
    engineWorkflow: { workflowId: 'resume-flow', versionId: 'resume-version' },
    webhookPath: 'studio-automation-workflow-resume',
    easelResume: f.resume,
    reusedOutputs: [f.receipt]
  })
  journal.update(launch.workflowRunId, () => launch)
  const flow = convertStudioNativeLinearFlow(
    f.source,
    {
      url: launch.bridge.url,
      credential: { kind: 'credential', ...launch.bridge.credential },
      engineConnectionId: 'engine'
    },
    [f.receipt]
  ).draft
  addN8nWorkflowTrigger(
    flow,
    { kind: 'credential', ...launch.bridge.credential },
    launch.webhookPath
  )
  const execution = N8nExecutionSnapshotSchema.parse({
    ...f.execution,
    id: '16',
    workflowId: 'resume-flow',
    workflowVersionId: 'resume-version',
    workflowData: { nodes: flow.nodes, connections: flow.connections, settings: flow.settings },
    data: {
      resultData: {
        runData: {
          Start: [
            {
              data: {
                main: [
                  [
                    {
                      json: {
                        body: {
                          studioWorkflow: { workflowRunId: 'resume-run', intentId: 'resume-run' }
                        }
                      }
                    }
                  ]
                ]
              }
            }
          ],
          'Native task identity': f.execution.data!.resultData.runData!['Native task identity'],
          'Read native output': [
            { error: { messages: ['original message temporarily unverifiable'] } }
          ]
        }
      }
    }
  })
  const retry = { ...execution, id: '17', retryOf: '16', status: 'running' }
  const snapshots = new Map([
    ['14', f.execution],
    ['16', execution],
    ['17', retry]
  ])
  const get = async (id: string) => {
    const value = snapshots.get(id)
    if (!value) {
      throw new Error('missing execution')
    }
    return value
  }
  const client = {
    getExecutionSnapshot: vi.fn(get),
    getExecution: vi.fn(get),
    retryExecution: vi.fn(async () => retry),
    stopExecution: vi.fn(async () => execution),
    resumeBusinessApproval: vi.fn(async () => {})
  }
  const host = {
    readTask: vi.fn(async (_identity: N8nAgentTaskIdentity) => f.item),
    cancelTask: vi.fn(async () => f.item),
    status: () => ({
      running: true,
      connectionId: launch.bridge.connectionId,
      bridgeUrl: launch.bridge.url,
      protectionGap: null,
      capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
    })
  }
  const owner = new N8nExecutionControlOwner(client, host, 'engine', journal)
  return { ...f, kernel, journal, launch, execution, retry, client, host, owner }
}
it('reads a certified old native identity before output reread succeeds without treating it as a new task', async () => {
  const f = await fixture()
  const controls = await f.owner.read('16')
  expect(controls.nativeTasks?.[0]?.task).toMatchObject({
    state: 'known',
    id: 'queue',
    status: 'completed'
  })
  expect((await f.owner.outputs('16')).outputs).toEqual([])
  expect(f.host.cancelTask).not.toHaveBeenCalled()
})
it('keeps foreign old identities, changed published versions and unregistered launches rejected', async () => {
  for (const change of ['identity', 'version', 'journal']) {
    const f = await fixture()
    if (change === 'identity') {
      f.execution.data!.resultData.runData!['Native task identity']![0]!.data!.main[0]![0]!.json = {
        executionId: '14',
        nodeId: 'transcribe',
        requestId: 'first',
        managedAgentId: 'existing',
        engineConnectionId: 'engine'
      }
    }
    if (change === 'version') {
      f.execution.workflowVersionId = 'changed'
    }
    const owner =
      change === 'journal' ? new N8nExecutionControlOwner(f.client, f.host, 'engine') : f.owner
    await expect(owner.read('16')).rejects.toThrow(/n8n_.*(identity|execution|version)/)
  }
})
it('binds an actual same-version retry to the same run and refuses a second retry from the stale page', async () => {
  const f = await fixture()
  await expect(f.owner.retry('16', false)).resolves.toMatchObject({ id: '17', retryOf: '16' })
  expect(f.journal.get('resume-run')?.executionId).toBe('17')
  await expect(f.owner.read('17')).resolves.toMatchObject({ execution: { id: '17' } })
  await expect(f.owner.read('16')).resolves.toMatchObject({ execution: { id: '16' } })
  await expect(f.owner.retry('16', false)).rejects.toThrow('n8n_workflow_retry_not_current')
  expect(f.client.retryExecution).toHaveBeenCalledTimes(1)
})
it('keeps a changed queue item or native turn unverifiable and refuses to retry it', async () => {
  for (const field of ['id', 'turnId'] as const) {
    const f = await fixture()
    f.item[field] = 'changed'
    expect((await f.owner.read('16')).nativeTask.state).toBe('unverifiable')
    await expect(f.owner.retry('16', false)).rejects.toThrow('n8n_native_task_retry_unverifiable')
    expect(f.client.retryExecution).not.toHaveBeenCalled()
  }
})
it('does not attach a retry with a changed workflow version or missing native parent link', async () => {
  for (const field of ['workflowVersionId', 'retryOf'] as const) {
    const f = await fixture()
    f.retry[field] = 'foreign'
    await expect(f.owner.retry('16', false)).rejects.toThrow(/n8n_.*mismatch|missing execution/)
    expect(f.journal.get('resume-run')?.executionId).toBe('16')
  }
})
it('accepts native null-version retry metadata only through the exact original workflow snapshot', async () => {
  const f = await fixture()
  f.retry.workflowVersionId = null
  await expect(f.owner.retry('16', false)).resolves.toMatchObject({ id: '17' })
  expect(f.journal.get('resume-run')?.executionId).toBe('17')
  await expect(f.owner.read('17')).resolves.toMatchObject({
    execution: { workflowVersionId: null }
  })
})
it.each(['connections', 'settings', 'node-version', 'missing-graph'])(
  'refuses null version metadata when the original %s cannot certify the same workflow',
  async (change) => {
    const f = await fixture()
    f.retry.workflowVersionId = null
    f.retry.workflowData = { ...f.execution.workflowData }
    if (change === 'connections') {
      f.retry.workflowData.connections = { Start: {} }
    }
    if (change === 'settings') {
      f.retry.workflowData.settings = { executionOrder: 'legacy' }
    }
    if (change === 'node-version') {
      f.retry.workflowData.nodes = f.retry.workflowData.nodes.map((node, index) =>
        index === 0 ? { ...node, typeVersion: 999 } : node
      )
    }
    if (change === 'missing-graph') {
      delete f.retry.workflowData.connections
    }
    await expect(f.owner.retry('16', false)).rejects.toThrow('n8n_workflow_execution_mismatch')
    expect(f.journal.get('resume-run')?.executionId).toBe('16')
  }
)
it('bounds a null-version native retry cycle rather than inferring a published version', async () => {
  const f = await fixture()
  f.retry.workflowVersionId = null
  f.retry.retryOf = '17'
  await expect(f.owner.read('17')).rejects.toThrow('n8n_workflow_execution_mismatch')
  expect(f.client.getExecutionSnapshot).toHaveBeenCalledTimes(2)
})
it('recovers an actual retry after its response was lost before retrying that original failed execution', async () => {
  const f = await fixture()
  f.retry.workflowVersionId = null
  f.retry.status = 'error'
  const next = { ...f.retry, id: '18', retryOf: '17', status: 'running' }
  const get = f.client.getExecutionSnapshot.getMockImplementation()!
  f.client.getExecutionSnapshot.mockImplementation(async (id) => (id === '18' ? next : get(id)))
  f.client.getExecution.mockImplementation(async (id) => (id === '18' ? next : get(id)))
  f.client.retryExecution.mockResolvedValue(next)
  await expect(f.owner.read('17')).resolves.toMatchObject({ execution: { id: '17' } })
  await expect(f.owner.retry('17', false)).resolves.toMatchObject({ id: '18', retryOf: '17' })
  expect(f.journal.get('resume-run')?.executionId).toBe('18')
  await expect(f.owner.retry('16', false)).rejects.toThrow('n8n_workflow_retry_not_current')
  expect(f.client.retryExecution).toHaveBeenCalledTimes(1)
})

it('reads the authenticated legacy Workflow pre-enqueue refusal only inside the certified published launch', async () => {
  const f = await fixture()
  f.retry.workflowVersionId = null
  f.retry.status = 'error'
  f.launch.bridge.credential.id = n8nNativeBridgeCredentialId(f.launch.bridge.connectionId)
  f.journal.update(f.launch.workflowRunId, () => f.launch)
  for (const node of f.execution.workflowData.nodes) {
    if (node.credentials?.httpHeaderAuth) {
      node.credentials.httpHeaderAuth.id = f.launch.bridge.credential.id
    }
  }
  const identity = {
    executionId: '17',
    nodeId: 'scenes',
    requestId: 'first',
    managedAgentId: 'existing',
    engineConnectionId: 'engine'
  }
  const data = f.retry.data!.resultData
  data.lastNodeExecuted = 'scenes: Submit native task'
  data.runData!['scenes: Native task identity'] = [{ data: { main: [[{ json: identity }]] } }]
  data.runData!['scenes: Submit native task'] = [
    {
      error: {
        messages: [
          `503 - ${JSON.stringify(JSON.stringify({ error: 'n8n_workflow_execution_mismatch' }))}`
        ]
      }
    }
  ]
  f.host.readTask.mockImplementation(async (value) => {
    if (value.executionId === '17') {
      throw new Error('queue item absent')
    }
    return f.item
  })
  expect(
    (await f.owner.read('17')).nativeTasks?.find((t) => t.nodeId === 'scenes')?.task.state
  ).toBe('none')
  data.runData!['scenes: Submit native task']![0]!.error!.messages = [
    `503 - ${JSON.stringify(JSON.stringify({ error: 'unknown_error' }))}`
  ]
  expect(
    (await f.owner.read('17')).nativeTasks?.find((t) => t.nodeId === 'scenes')?.task.state
  ).toBe('unverifiable')
})
