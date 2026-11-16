import { describe, expect, it, vi } from 'vitest'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'
import { prepareN8nEaselStageRetry } from './n8n-easel-stage-retry'
import type { N8nNativeHost } from './n8n-native-host'

async function fixture() {
  const f = await easelApprovedDesignFixture()
  const task = f.tasks[4]
  if (!task) {
    throw new Error('fixture task missing')
  }
  f.execution.status = 'error'
  const data = f.execution.data!.resultData
  data.lastNodeExecuted = 'scaffold: Read native output'
  data.runData!['scaffold: Native task identity'] = [
    {
      data: {
        main: [
          [
            {
              json: {
                executionId: f.execution.id,
                engineConnectionId: f.launch.engineConnectionId,
                nodeId: 'scaffold',
                requestId: 'first',
                managedAgentId: task.binding.managedAgentId
              }
            }
          ]
        ]
      }
    }
  ]
  const retry = vi
    .fn<N8nNativeHost['retryEaselStage']>()
    .mockResolvedValue({ ...f.item, id: 'new-attempt', retryOfItemId: f.item.id, status: 'queued' })
  return { ...f, retry, data }
}

describe('source-video current-stage retry scope', () => {
  it('uses current retry execution context and original approved predecessor receipts', async () => {
    const f = await fixture()
    const result = await prepareN8nEaselStageRetry(
      f.client,
      { retryEaselStage: f.retry },
      { ...f.launch, executionId: 'stale-startup-id' },
      f.execution
    )
    expect(result?.nodeId).toBe('scaffold')
    expect(f.retry).toHaveBeenCalledOnce()
    expect(f.retry.mock.calls[0]?.[1]).toContain('批准设计，继续搭建 {{ literal }}')
    expect(f.retry.mock.calls[0]?.[2]).toMatchObject({
      schema: { properties: { stage: { enum: ['scaffold'] }, status: { enum: ['completed'] } } }
    })
  })
  it('does not expose the path to publication or unrelated completed tasks', async () => {
    const f = await fixture()
    await prepareN8nEaselStageRetry(
      f.client,
      { retryEaselStage: f.retry },
      { ...f.launch, inputReceipts: undefined },
      f.execution
    )
    f.data.lastNodeExecuted = 'External publication'
    await prepareN8nEaselStageRetry(f.client, { retryEaselStage: f.retry }, f.launch, f.execution)
    expect(f.retry).not.toHaveBeenCalled()
  })
  it.each(['successor', 'output', 'approval'])(
    'refuses a stage already consumed by %s',
    async (kind) => {
      const f = await fixture()
      if (kind === 'successor') {
        f.data.runData!['build: Native task identity'] = [
          {
            data: {
              main: [
                [
                  {
                    json: {
                      executionId: f.execution.id,
                      engineConnectionId: f.launch.engineConnectionId,
                      nodeId: 'build',
                      requestId: 'first',
                      managedAgentId: 'existing'
                    }
                  }
                ]
              ]
            }
          }
        ]
      }
      if (kind === 'output') {
        f.data.runData!['scaffold: Read native output'] = [
          { data: { main: [[{ json: { output: { ...f.receipt, nodeId: 'scaffold' } } }]] } }
        ]
      }
      if (kind === 'approval') {
        f.data.runData!['scaffold: Human approval'] = [
          { metadata: { resumeUrl: 'https://example.test' } }
        ]
      }
      await expect(
        prepareN8nEaselStageRetry(f.client, { retryEaselStage: f.retry }, f.launch, f.execution)
      ).rejects.toThrow('already_consumed')
      expect(f.retry).not.toHaveBeenCalled()
    }
  )
})
