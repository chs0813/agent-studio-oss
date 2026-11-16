import { describe, expect, it } from 'vitest'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'
import { outputsFromN8nExecution } from './n8n-execution-outputs'
import { n8nEaselTaskPrompt } from './n8n-easel-task-inputs'

const frame = (output: unknown) => ({ data: { main: [[{ json: { output } }]] } })

async function completedBuildRetry(agent = 'codex') {
  const f = await easelApprovedDesignFixture(agent)
  const data = f.execution.data?.resultData.runData
  const reader = f.execution.workflowData.nodes.find(
    (node) => node.name === 'build: Read native output'
  )
  if (!data || !reader || f.receipt.resultRef.kind !== 'provider_message') {
    throw new Error('fixture_output_missing')
  }
  const reportPath = '/original/outputs/task/build/attempts/new-build-attempt/stage-report.json'
  for (const nodeId of ['scaffold', 'build']) {
    const receipt = {
      ...f.receipt,
      nodeId,
      queueItemId: `${nodeId}-attempt`,
      nativeTurnId: `${nodeId}-turn`,
      artifactRefs: [
        {
          schemaVersion: 1 as const,
          refId: `${nodeId}-report`,
          scope: { kind: 'task' as const, id: `${nodeId}-attempt` },
          kind: 'studio_file' as const,
          uri:
            nodeId === 'build' ? reportPath : '/original/outputs/task/scaffold/stage-report.json',
          mediaType: 'application/json',
          sha256: `sha256:${'c'.repeat(64)}`
        }
      ]
    }
    data[`${nodeId}: Native task identity`] = [
      {
        data: {
          main: [
            [
              {
                json: {
                  executionId: f.execution.id,
                  nodeId,
                  requestId: 'first',
                  managedAgentId: f.item.binding.managedAgentId,
                  engineConnectionId: f.launch.engineConnectionId
                }
              }
            ]
          ]
        }
      }
    ]
    data[`${nodeId}: Read native output`] =
      nodeId === 'build' ? [frame(null), frame(receipt)] : [frame(receipt)]
  }
  reader.parameters.url = 'http://127.0.0.1:1234/tasks/easel-output'
  return { ...f, data, reader, reportPath }
}

describe('ungated Easel retry output handoff', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'hands the successful build attempt to the next %s stage without a delivery reader',
    async (agent) => {
      const f = await completedBuildRetry(agent)
      const prompt = await n8nEaselTaskPrompt(f.launch, f.execution, 'verify', f.client)
      expect(prompt).toContain(f.reportPath)
      expect(prompt).toContain('build-attempt')
      expect(prompt).toContain('批准设计，继续搭建 {{ literal }}')
      expect(
        outputsFromN8nExecution(f.execution).filter((output) => output.receipt.nodeId === 'build')
      ).toHaveLength(1)
    }
  )

  it('keeps a pending retry unavailable to the next stage', async () => {
    const f = await completedBuildRetry()
    f.data['build: Read native output'] = [frame(null)]
    await expect(n8nEaselTaskPrompt(f.launch, f.execution, 'verify', f.client)).rejects.toThrow(
      'n8n_easel_inputs_unverifiable'
    )
  })

  it('does not relax the old output endpoint to accept pending responses', async () => {
    const f = await completedBuildRetry()
    f.reader.parameters.url = 'http://127.0.0.1:1234/tasks/output'
    expect(() => outputsFromN8nExecution(f.execution)).toThrow()
  })

  it('rejects malformed pending responses on the new endpoint', async () => {
    const f = await completedBuildRetry()
    f.data['build: Read native output'] = [
      { data: { main: [[{ json: { output: null, unexpected: true } }]] } }
    ]
    expect(() => outputsFromN8nExecution(f.execution)).toThrow()
  })
})
