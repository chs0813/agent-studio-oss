import { describe, expect, it, vi } from 'vitest'
import { startWorkshopN8nTask, readWorkshopN8nTask } from './workshop-n8n-task'
import { WorkflowDefinitionV2Schema } from '../../../../shared/agent-studio/workflow-v2-types'
import { sourceVideoPipelineFixture } from '../../../../shared/media/easel-source-video-pipeline.fixture'

const connectionId = 'a0baecb0-792b-4dab-894a-d0c57257d2a3'
const agent = { id: 'writer', workspaceId: 'workspace', displayName: 'Writer' }
function fixture() {
  const api = {
    getStatus: vi.fn().mockResolvedValue({ settings: { connectionId } }),
    studioImports: { preview: vi.fn(), create: vi.fn() },
    runs: { start: vi.fn(), get: vi.fn() },
    executions: {
      getControls: vi.fn(),
      getOutputs: vi.fn(),
      cancel: vi.fn(),
      decide: vi.fn(),
      retry: vi.fn()
    }
  }
  api.studioImports.preview.mockImplementation(async ({ text }) => ({
    connectionId,
    engineConnectionId: 'original-engine',
    ready: true,
    sourceHash: `sha256:${Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (n) => n.toString(16).padStart(2, '0')).join('')}`,
    agent: { id: agent.id }
  }))
  api.runs.start.mockImplementation(async (request) => ({
    connectionId,
    engineConnectionId: request.engineConnectionId,
    workflowRunId: request.workflowRunId,
    executionId: 'execution-1'
  }))
  return api
}
describe('Workshop n8n task consumer', () => {
  it('submits the full stage source through the original scoped launcher once', async () => {
    const api = fixture()
    const sourcePipeline = sourceVideoPipelineFixture()
    await startWorkshopN8nTask(api, agent, 'Resources', vi.fn(), sourcePipeline)
    const submitted = api.runs.start.mock.calls[0]?.[0]
    const source = WorkflowDefinitionV2Schema.parse(JSON.parse(submitted.text))
    expect(source.nodes.filter((node) => node.type === 'agent_task')).toHaveLength(10)
    expect(source.nodes.filter((node) => node.type === 'approval')).toHaveLength(2)
    expect(api.runs.start).toHaveBeenCalledOnce()
    expect(api.studioImports.create).not.toHaveBeenCalled()
  })
  it('reads completed stage artifacts while waiting for human approval without replaying work', async () => {
    const api = fixture()
    const pointer = {
      connectionId,
      engineConnectionId: 'original-engine',
      workflowRunId: 'existing-run',
      executionId: 'execution-1'
    }
    api.runs.get.mockResolvedValue(pointer)
    api.executions.getControls.mockResolvedValue({
      execution: { id: 'execution-1', status: 'waiting' },
      businessApproval: true
    })
    const outputs = {
      execution: { id: 'execution-1', status: 'waiting' },
      outputs: [
        {
          sourceNodeName: 'design-table: Read native output',
          receipt: {
            executionId: 'execution-1',
            artifactRefs: [{ refId: 'design-table-file' }]
          }
        }
      ]
    }
    api.executions.getOutputs.mockResolvedValue(outputs)
    expect((await readWorkshopN8nTask(api, pointer))?.outputs).toEqual(outputs)
    expect(api.executions.getOutputs).toHaveBeenCalledWith({
      connectionId,
      executionId: 'execution-1'
    })
    expect(api.runs.start).not.toHaveBeenCalled()
  })
  it('freezes the selected existing Agent and saves its pointer before the original owner starts', async () => {
    const api = fixture()
    const save = vi.fn()
    const launch = await startWorkshopN8nTask(api, agent, 'Use the original Easel module.', save)
    const request = api.runs.start.mock.calls[0]?.[0]
    const definition = WorkflowDefinitionV2Schema.parse(JSON.parse(request.text))
    expect(definition.nodes.find((node) => node.type === 'agent_task')?.config).toMatchObject({
      target: { mode: 'fixed_agent', agentId: 'writer' },
      promptTemplate: 'Use the original Easel module.',
      legacyWorkspaceId: 'workspace'
    })
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(
      api.runs.start.mock.invocationCallOrder[0]!
    )
    expect(launch.executionId).toBe('execution-1')
  })
  it('keeps a recoverable pointer on lost acknowledgement and never re-launches during reads', async () => {
    const api = fixture()
    api.runs.start.mockRejectedValue(new Error('delivery_unverifiable'))
    const save = vi.fn()
    await expect(startWorkshopN8nTask(api, agent, 'Original task', save)).rejects.toThrow(
      'delivery_unverifiable'
    )
    const pointer = save.mock.calls[0]?.[0]
    api.runs.get.mockResolvedValue({ ...pointer, executionId: 'execution-1' })
    api.executions.getControls.mockResolvedValue({
      execution: { id: 'execution-1', status: 'running' }
    })
    const result = await readWorkshopN8nTask(api, pointer)
    expect(result?.controls.execution.status).toBe('running')
    expect(api.runs.start).toHaveBeenCalledTimes(1)
    expect(api.executions.getOutputs).not.toHaveBeenCalled()
  })
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
    'does not replace the selected %s identity with OpenClaw or another Agent',
    async (system) => {
      const api = fixture()
      await startWorkshopN8nTask(api, { ...agent, system }, 'Original task', vi.fn())
      expect(
        JSON.parse(api.runs.start.mock.calls[0]?.[0].text).nodes[1].config.target.agentId
      ).toBe('writer')
    }
  )
  it('refuses a changed source hash, unavailable bridge or different target before launch', async () => {
    for (const patch of [
      { sourceHash: 'sha256:bad' },
      { ready: false },
      { agent: { id: 'another' } }
    ]) {
      const api = fixture()
      const original = api.studioImports.preview.getMockImplementation()!
      api.studioImports.preview.mockImplementation(async (input) => ({
        ...(await original(input)),
        ...patch
      }))
      await expect(startWorkshopN8nTask(api, agent, 'Original task', vi.fn())).rejects.toThrow()
      expect(api.runs.start).not.toHaveBeenCalled()
    }
  })
  it('refuses controls or receipts from another execution and preserves the captured service scope', async () => {
    const api = fixture()
    const pointer = {
      connectionId,
      engineConnectionId: 'original-engine',
      workflowRunId: 'original-run'
    }
    api.runs.get.mockResolvedValue({ ...pointer, executionId: 'execution-1' })
    api.executions.getControls.mockResolvedValue({
      execution: { id: 'another', status: 'success' }
    })
    await expect(readWorkshopN8nTask(api, pointer)).rejects.toThrow('scope')
    api.executions.getControls.mockResolvedValue({
      execution: { id: 'execution-1', status: 'success' }
    })
    api.executions.getOutputs.mockResolvedValue({ execution: { id: 'another' }, outputs: [] })
    await expect(readWorkshopN8nTask(api, pointer)).rejects.toThrow('scope')
    expect(api.executions.getOutputs).toHaveBeenCalledWith({
      connectionId,
      executionId: 'execution-1'
    })
  })
  it.each([
    { status: 'success', businessApproval: false },
    { status: 'waiting', businessApproval: true }
  ])(
    'restores the accepted retry with cached stage receipts at $status',
    async ({ status, businessApproval }) => {
      const api = fixture()
      const pointer = {
        connectionId,
        engineConnectionId: 'original-engine',
        workflowRunId: 'original-run',
        executionId: 'accepted-retry'
      }
      api.runs.get.mockResolvedValue({
        ...pointer,
        executionId: 'initial-execution',
        engineWorkflow: { workflowId: 'original-workflow' }
      })
      const execution = {
        id: 'accepted-retry',
        workflowId: 'original-workflow',
        status
      }
      api.executions.getControls.mockResolvedValue({ execution, businessApproval })
      api.executions.getOutputs.mockResolvedValue({
        execution,
        outputs: [
          {
            receipt: {
              executionId: 'initial-execution',
              artifactRefs: [{ refId: 'design-table-file' }]
            }
          },
          { receipt: { executionId: 'accepted-retry', artifactRefs: [{ refId: 'preview-file' }] } }
        ]
      })
      const restored = await readWorkshopN8nTask(api, pointer)
      expect(restored?.launch.executionId).toBe('initial-execution')
      expect(restored?.controls.execution.id).toBe('accepted-retry')
      expect(restored?.outputs?.outputs.map((entry) => entry.receipt.executionId)).toEqual([
        'initial-execution',
        'accepted-retry'
      ])
      expect(api.executions.getOutputs).toHaveBeenCalledWith({
        connectionId,
        executionId: 'accepted-retry'
      })
      expect(api.runs.start).not.toHaveBeenCalled()
    }
  )
})
