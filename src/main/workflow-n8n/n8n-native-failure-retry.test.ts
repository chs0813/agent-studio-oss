import { describe, expect, it, vi } from 'vitest'
import { buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import { N8nWorkflowDetailSchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nEngineClient } from './n8n-engine-client'
import { assertN8nWorkflowRetryOrigin } from './n8n-workflow-retry-origin'
import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'
import { addN8nWorkflowTrigger } from './n8n-workflow-trigger'
import {
  migrateN8nNativeFailures,
  prepareN8nNativeFailureRetry,
  sameN8nNativeRetryGraph
} from './n8n-native-failure-retry'

function fixture() {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    managedAgentId: 'original-agent',
    auth: { kind: 'credential', id: 'original-credential', name: 'Original bridge' },
    workflowId: 'original-flow',
    title: 'Original flow',
    prompt: 'Original task',
    sourceNodeId: 'scaffold',
    nodeLabel: 'scaffold'
  })
  const failure = flow.nodes.find((node) => node.name === 'scaffold: Native failure')
  if (!failure) {
    throw new Error('fixture_failure_missing')
  }
  Object.assign(failure, {
    type: 'n8n-nodes-base.stopAndError',
    typeVersion: 1,
    parameters: { errorMessage: '={{ "native_task_" + $json.item.status }}' }
  })
  delete failure.credentials
  delete flow.connections[failure.name]
  const execution = N8nExecutionSnapshotSchema.parse({
    id: '39',
    retryOf: '38',
    workflowId: flow.id,
    workflowVersionId: null,
    status: 'error',
    mode: 'retry',
    startedAt: null,
    workflowData: flow,
    data: { resultData: { lastNodeExecuted: failure.name } }
  })
  let current = N8nWorkflowDetailSchema.parse({ ...flow, versionId: 'old-version' })
  const client = {
    getWorkflow: vi.fn(async () => structuredClone(current)),
    saveWorkflowDraft: vi
      .fn<N8nEngineClient['saveWorkflowDraft']>()
      .mockImplementation(async (_id, draft) => {
        current = N8nWorkflowDetailSchema.parse({ ...current, ...draft, versionId: 'new-version' })
        return current
      })
  }
  return { flow, execution, client, current }
}

describe('cached original native failure migration', () => {
  it('certifies the exact 37→38→39 retry chain through the single graph migration', async () => {
    const f = fixture()
    const { sourceLaunch } = await easelPrefixFixture()
    const launch = {
      ...sourceLaunch,
      engineWorkflow: { workflowId: f.flow.id, versionId: 'version-37' }
    }
    f.flow.nodes[0].name = 'Start'
    f.flow.connections.Start = f.flow.connections['scaffold: Start']
    delete f.flow.connections['scaffold: Start']
    addN8nWorkflowTrigger(
      f.flow,
      { kind: 'credential', ...launch.bridge.credential },
      launch.webhookPath
    )
    const original = N8nExecutionSnapshotSchema.parse({
      ...f.execution,
      id: '37',
      retryOf: null,
      workflowVersionId: 'version-37',
      workflowData: f.flow,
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
                            studioWorkflow: {
                              workflowRunId: launch.workflowRunId,
                              intentId: launch.intentId
                            }
                          }
                        }
                      }
                    ]
                  ]
                }
              }
            ]
          }
        }
      }
    })
    const second = { ...original, id: '38', retryOf: '37', workflowVersionId: null }
    const third = { ...second, id: '39', retryOf: '38' }
    const migrated = {
      ...third,
      id: '40',
      retryOf: '39',
      workflowVersionId: 'migrated-version',
      workflowData: migrateN8nNativeFailures(third.workflowData)
    }
    const snapshots = new Map([
      ['37', original],
      ['38', second],
      ['39', third]
    ])
    const client = {
      getExecutionSnapshot: vi.fn(async (id: string) => {
        const snapshot = snapshots.get(id)
        if (!snapshot) {
          throw new Error('missing_original_execution')
        }
        return snapshot
      })
    }
    await expect(assertN8nWorkflowRetryOrigin(client, launch, migrated)).resolves.toBeUndefined()
    expect(client.getExecutionSnapshot.mock.calls.map(([id]) => id)).toEqual(['39', '38', '37'])
    const drifted = structuredClone(migrated)
    drifted.workflowData.nodes[2].parameters.changed = true
    await expect(assertN8nWorkflowRetryOrigin(client, launch, drifted)).rejects.toThrow(
      'n8n_workflow_execution_mismatch'
    )
    await expect(
      assertN8nWorkflowRetryOrigin(client, launch, {
        ...third,
        workflowVersionId: 'unrelated-version'
      })
    ).rejects.toThrow('n8n_workflow_execution_mismatch')
  })
  it('changes only generated failure nodes and their return edges, preserving original identities', () => {
    const f = fixture()
    const migrated = migrateN8nNativeFailures(f.execution.workflowData)
    expect(migrated).not.toEqual(f.execution.workflowData)
    expect(migrated.nodes.filter((node) => node.name !== 'scaffold: Native failure')).toEqual(
      f.execution.workflowData.nodes.filter((node) => node.name !== 'scaffold: Native failure')
    )
    expect(migrated.nodes.find((node) => node.name === 'scaffold: Native failure')).toMatchObject({
      id: 'scaffold-stop',
      type: 'n8n-nodes-base.httpRequest',
      credentials: { httpHeaderAuth: { id: 'original-credential' } },
      parameters: { url: 'http://127.0.0.1:1234/tasks/poll' }
    })
    expect(sameN8nNativeRetryGraph(migrated, f.execution.workflowData)).toBe(true)
    expect(sameN8nNativeRetryGraph(f.execution.workflowData, migrated)).toBe(false)
    expect(migrateN8nNativeFailures(migrated)).toEqual(migrated)
    for (const key of ['active', 'versionId', 'extra']) {
      expect(
        sameN8nNativeRetryGraph({ ...migrated, [key]: 'unexpected' }, f.execution.workflowData)
      ).toBe(false)
    }
  })

  it('saves and reads back the checked original draft before enabling loadWorkflow', async () => {
    const f = fixture()
    await expect(prepareN8nNativeFailureRetry(f.client, f.execution)).resolves.toBe(true)
    expect(f.client.saveWorkflowDraft).toHaveBeenCalledTimes(1)
    expect(f.client.getWorkflow).toHaveBeenCalledTimes(2)
    await expect(prepareN8nNativeFailureRetry(f.client, f.execution)).resolves.toBe(true)
    expect(f.client.saveWorkflowDraft).toHaveBeenCalledTimes(1)
  })

  it('uses the immutable original version when n8n expanded runtime defaults', async () => {
    const f = fixture()
    const receipt = f.execution.workflowData.nodes.find(
      (node) => node.name === 'scaffold: Read native receipt'
    )
    if (!receipt) {
      throw new Error('fixture_receipt_missing')
    }
    receipt.parameters.provideSslCertificates = false
    const getWorkflowVersion = vi.fn<N8nEngineClient['getWorkflowVersion']>().mockResolvedValue({
      workflowId: f.flow.id,
      versionId: 'immutable-version',
      nodes: f.flow.nodes,
      connections: f.flow.connections
    })
    await expect(
      prepareN8nNativeFailureRetry(
        { ...f.client, getWorkflowVersion },
        f.execution,
        'immutable-version'
      )
    ).resolves.toBe(true)
    expect(getWorkflowVersion).toHaveBeenCalledExactlyOnceWith(f.flow.id, 'immutable-version')
    const changed = fixture()
    changed.execution.workflowData.nodes[0].parameters.runtimeDefault = false
    changed.current.nodes[0].parameters.userEdit = true
    await expect(
      prepareN8nNativeFailureRetry(
        { ...changed.client, getWorkflowVersion },
        changed.execution,
        'immutable-version'
      )
    ).rejects.toThrow('n8n_native_task_retry_definition_changed')
    expect(changed.client.saveWorkflowDraft).not.toHaveBeenCalled()
  })

  it('refuses an immutable version from another workflow before saving', async () => {
    const f = fixture()
    f.execution.workflowData.nodes[0].parameters.runtimeDefault = false
    const getWorkflowVersion = vi.fn<N8nEngineClient['getWorkflowVersion']>().mockResolvedValue({
      workflowId: 'foreign-flow',
      versionId: 'immutable-version',
      nodes: f.flow.nodes,
      connections: f.flow.connections
    })
    await expect(
      prepareN8nNativeFailureRetry(
        { ...f.client, getWorkflowVersion },
        f.execution,
        'immutable-version'
      )
    ).rejects.toThrow('n8n_native_task_retry_definition_changed')
    expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
  })

  it.each(['prompt', 'credential', 'edge', 'settings'])(
    'rejects %s drift without saving',
    async (kind) => {
      const f = fixture()
      if (kind === 'prompt') {
        f.current.nodes[0].parameters.extra = 'changed'
      }
      if (kind === 'credential') {
        f.current.nodes[2].credentials = { httpHeaderAuth: { id: 'other' } }
      }
      if (kind === 'edge') {
        f.current.connections.Start = { main: [] }
      }
      if (kind === 'settings') {
        f.current.settings.executionOrder = 'v0'
      }
      await expect(prepareN8nNativeFailureRetry(f.client, f.execution)).rejects.toThrow(
        'n8n_native_task_retry_definition_changed'
      )
      expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
    }
  )

  it('rejects a saved draft that cannot be verified, and never retries the write', async () => {
    const f = fixture()
    f.client.saveWorkflowDraft.mockImplementationOnce(async () => f.current)
    await expect(prepareN8nNativeFailureRetry(f.client, f.execution)).rejects.toThrow(
      'n8n_native_retry_migration_unverified'
    )
    expect(f.client.saveWorkflowDraft).toHaveBeenCalledTimes(1)
  })
})
