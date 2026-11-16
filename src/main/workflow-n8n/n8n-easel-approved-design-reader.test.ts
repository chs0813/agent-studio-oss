import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'
import { createN8nEaselApprovedDesignReader } from './n8n-easel-approved-design-reader'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

async function fixture(agent = 'codex') {
  const f = await easelApprovedDesignFixture(agent)
  const root = mkdtempSync(join(tmpdir(), 'easel-approved-design-'))
  roots.push(root)
  f.launch.binding.cwd = root
  f.launch.tasks?.forEach((task) => {
    task.binding.cwd = root
  })
  const task = f.launch.tasks?.find((value) => value.nodeId === 'verify')
  if (!task) {
    throw new Error('verify fixture missing')
  }
  f.execution.status = 'waiting'
  const data = f.execution.data?.resultData.runData
  if (!data) {
    throw new Error('execution fixture missing')
  }
  data['verify: Native task identity'] = [
    {
      data: {
        main: [
          [
            {
              json: {
                executionId: f.execution.id,
                nodeId: 'verify',
                requestId: 'first',
                managedAgentId: 'existing',
                engineConnectionId: 'engine'
              }
            }
          ]
        ]
      }
    }
  ]
  const item = { ...f.item, binding: task.binding, status: 'working' as const }
  const runtime = {
    host: {
      workflowLaunchJournal: () => ({ get: () => f.launch }),
      readTask: vi.fn(async (identity: { nodeId: string }) =>
        identity.nodeId === 'verify' ? item : f.item
      ),
      status: () => ({
        running: true,
        connectionId: f.launch.bridge.connectionId,
        bridgeUrl: f.launch.bridge.url,
        protectionGap: null,
        capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
      }),
      credentialForN8n: () => ({
        id: f.launch.bridge.credential.id,
        name: 'test',
        type: 'httpHeaderAuth' as const,
        data: { name: 'Authorization', value: 'Bearer fixture' }
      })
    },
    connection: {
      status: () => ({ settings: { connectionId: f.launch.connectionId } }),
      verifiedNativeEngineIdentities: async () => ['engine'],
      client: () => ({
        ...f.client,
        installNativeBridgeCredential: vi.fn(),
        createWorkflow: vi.fn(),
        publishWorkflowVersion: vi.fn(),
        waitForWebhookRegistration: vi.fn(),
        triggerAutomation: vi.fn(),
        listExecutions: vi.fn()
      })
    }
  }
  return {
    ...f,
    runtime,
    reader: createN8nEaselApprovedDesignReader(() => runtime),
    source: { workflowRunId: f.launch.workflowRunId, nodeId: 'verify' },
    context: { path: root, executionHostId: 'local' as const }
  }
}

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  'reuses the original approved design for the active %s task',
  async (agent) => {
    const f = await fixture(agent)
    const design = await f.reader(f.source, f.context)
    expect(design.approvalRef).toBe(f.feedback.approvalRef)
    expect(design.receipt.nodeId).toBe('design-table')
    expect(design.binding.agent).toBe(agent)
  }
)

it('rejects absent, rejected, stale, and foreign approval scopes', async () => {
  const f = await fixture()
  await expect(f.reader(f.source, { ...f.context, path: tmpdir() })).rejects.toThrow(
    'scope_mismatch'
  )
  await expect(f.reader({ ...f.source, nodeId: 'ingest' }, f.context)).rejects.toThrow(
    'task_not_current'
  )
  f.feedback.decision = 'rejected'
  await expect(f.reader(f.source, f.context)).rejects.toThrow('approval_unverifiable')
  f.feedback.decision = 'approved'
  f.execution.status = 'error'
  await expect(f.reader(f.source, f.context)).rejects.toThrow('execution_not_current')
  const unavailable = createN8nEaselApprovedDesignReader(() => undefined)
  await expect(unavailable(f.source, f.context)).rejects.toThrow('scope_mismatch')
})

it('resolves the desktop panel from the current workspace while retaining the frozen task owner', async () => {
  const f = await fixture('hermes')
  const design = await f.reader(f.source, f.context)
  expect(design.binding.managedAgentId).toBe('existing')
  await expect(f.reader(f.source, { ...f.context, path: tmpdir() })).rejects.toThrow(
    'scope_mismatch'
  )
})
