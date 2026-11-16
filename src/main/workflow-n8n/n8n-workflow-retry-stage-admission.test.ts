import { afterEach, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'
import { N8nWorkflowLaunchOwner } from './n8n-workflow-launch-owner'
import type { N8nWorkflowLaunchClient } from './n8n-workflow-launch-transport'
import { migrateN8nNativeFailures } from './n8n-native-failure-retry'

const owned: CollaborationKernelRepository[] = []
afterEach(() => owned.splice(0).forEach((kernel) => kernel.close()))

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  'passes the bound retry identity and original approval to the next %s stage',
  async (agent) => {
    const f = await easelApprovedDesignFixture(agent)
    const kernel = new CollaborationKernelRepository(':memory:')
    owned.push(kernel)
    const journal = kernel.getN8nWorkflowLaunchJournal()
    journal.update(f.launch.workflowRunId, () => f.launch)
    f.execution.workflowData.connections = f.converted.draft.connections
    f.execution.workflowData.settings = f.converted.draft.settings
    for (const node of f.execution.workflowData.nodes) {
      if (node.name === 'Native failure' || node.name.endsWith(': Native failure')) {
        node.type = 'n8n-nodes-base.stopAndError'
        node.typeVersion = 1
        node.parameters = { errorMessage: '={{ "native_task_" + $json.item.status }}' }
        delete node.credentials
        delete f.converted.draft.connections[node.name]
      }
    }
    const retry = structuredClone(f.execution)
    retry.id = '15'
    retry.retryOf = f.execution.id
    retry.workflowVersionId = 'checked-failure-migration'
    retry.workflowData = migrateN8nNativeFailures(retry.workflowData)
    const task = f.tasks.find((entry) => entry.nodeId === 'scaffold')
    const data = retry.data?.resultData.runData
    if (!task || !data) {
      throw new Error('fixture_stage_missing')
    }
    const identity = {
      executionId: retry.id,
      nodeId: task.nodeId,
      requestId: 'first',
      managedAgentId: task.binding.managedAgentId,
      engineConnectionId: f.launch.engineConnectionId
    }
    data['scaffold: Native task identity'] = [{ data: { main: [[{ json: identity }]] } }]
    const client: N8nWorkflowLaunchClient = {
      getExecutionSnapshot: vi.fn(async (id: string) => {
        if (id === retry.id) {
          return retry
        }
        if (id === f.execution.id) {
          return f.execution
        }
        throw new Error('fixture_execution_missing')
      }),
      installNativeBridgeCredential:
        vi.fn<N8nWorkflowLaunchClient['installNativeBridgeCredential']>(),
      createWorkflow: vi.fn<N8nWorkflowLaunchClient['createWorkflow']>(),
      publishWorkflowVersion: vi.fn<N8nWorkflowLaunchClient['publishWorkflowVersion']>(),
      waitForWebhookRegistration: vi.fn<N8nWorkflowLaunchClient['waitForWebhookRegistration']>(),
      triggerAutomation: vi.fn<N8nWorkflowLaunchClient['triggerAutomation']>(),
      listExecutions: vi.fn<N8nWorkflowLaunchClient['listExecutions']>()
    }
    const owner = new N8nWorkflowLaunchOwner(
      journal,
      {
        readTask: f.readTask,
        workflowBinding: vi.fn(async () => task.binding),
        status: () => ({
          running: true,
          connectionId: f.launch.bridge.connectionId,
          bridgeUrl: f.launch.bridge.url,
          protectionGap: null,
          capabilities: { task: true, status: true, output: true, cancel: true, retry: true }
        }),
        credentialForN8n: () => ({
          ...f.launch.bridge.credential,
          type: 'httpHeaderAuth',
          data: { name: 'Authorization', value: 'Bearer isolated-fixture' }
        })
      },
      {
        status: () => ({ settings: { connectionId: f.launch.connectionId } }),
        client: () => client,
        verifiedNativeEngineIdentities: async () => [f.launch.engineConnectionId]
      }
    )
    const result = await owner.prepare({
      ...identity,
      text: task.prompt,
      workflowOrigin: { workflowRunId: f.launch.workflowRunId, intentId: f.launch.intentId }
    })
    expect(journal.get(f.launch.workflowRunId)?.executionId).toBe(retry.id)
    expect(result.binding).toEqual(task.binding)
    expect(result.text).toContain(f.feedback.approvalRef)
    expect(result.text).toContain(f.feedback.notes)
    expect(result.text).toContain('"decision":"approved"')
    expect(client.createWorkflow).not.toHaveBeenCalled()
    expect(client.triggerAutomation).not.toHaveBeenCalled()
  }
)
