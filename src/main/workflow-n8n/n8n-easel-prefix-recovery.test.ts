import { describe, expect, it } from 'vitest'
import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'
import { recoverN8nEaselPrefix } from './n8n-easel-prefix-recovery'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { N8nAgentTaskIdentitySchema } from './n8n-native-agent-task'
import { n8nEaselTaskPrompt } from './n8n-easel-task-inputs'

describe('certified Easel prefixes retain original native ownership', () => {
  it('recertifies preserved outputs from a native retry with no version metadata', async () => {
    const f = await easelPrefixFixture()
    f.execution.workflowData.connections = {}
    f.execution.workflowData.settings = {}
    const execution = { ...f.execution, id: '18', retryOf: '14', workflowVersionId: null }
    f.sourceLaunch.executionId = execution.id
    const client = { getExecutionSnapshot: async () => f.execution }
    const input = { ...f, execution, client }
    expect(await recoverN8nEaselPrefix(input)).toEqual([f.receipt])
    expect(f.readTask).toHaveBeenCalledWith(expect.objectContaining({ executionId: '14' }))
  })
  it.each(['missing-parent', 'changed-graph', 'wrong-execution'])(
    'refuses a retry prefix with %s before reading original outputs',
    async (fault) => {
      const f = await easelPrefixFixture()
      f.execution.workflowData.connections = {}
      f.execution.workflowData.settings = {}
      const execution = structuredClone(f.execution)
      execution.id = '18'
      execution.workflowVersionId = null
      execution.retryOf = fault === 'missing-parent' ? null : '14'
      f.sourceLaunch.executionId = fault === 'wrong-execution' ? '19' : '18'
      if (fault === 'changed-graph') {
        execution.workflowData.nodes[0]!.parameters.path = 'foreign-path'
      }
      const client = { getExecutionSnapshot: async () => f.execution }
      const input = { ...f, execution, client }
      await expect(recoverN8nEaselPrefix(input)).rejects.toThrow('n8n_workflow_execution_mismatch')
      expect(f.readTask).not.toHaveBeenCalled()
    }
  )
  it.each(['legacy', 'handoff', 'inherited-legacy', 'missing-handoff'])(
    'recertifies completed prefixes with %s input receipts',
    async (mode) => {
      const f = await easelPrefixFixture()
      const receipt = {
        ...f.receipt,
        nodeId: 'transcribe',
        queueItemId: 'queue-2',
        nativeTurnId: 'turn-2'
      }
      const item = { ...f.item, id: 'queue-2', turnId: 'turn-2', text: f.tasks[1]!.prompt }
      Object.assign(f.execution.data!.resultData.runData!, {
        'transcribe: Native task identity': [
          {
            data: {
              main: [
                [
                  {
                    json: {
                      executionId: '14',
                      nodeId: 'transcribe',
                      requestId: 'first',
                      managedAgentId: 'existing',
                      engineConnectionId: 'engine'
                    }
                  }
                ]
              ]
            }
          }
        ],
        'transcribe: Read native output': [{ data: { main: [[{ json: { output: receipt } }]] } }]
      })
      if (mode !== 'legacy') {
        f.sourceLaunch.inputReceipts = 1
      }
      if (mode === 'handoff') {
        item.text = await n8nEaselTaskPrompt(f.sourceLaunch, f.execution, 'transcribe', f.client)
      }
      if (mode === 'inherited-legacy') {
        f.sourceLaunch.reusedOutputs = [f.receipt, receipt]
      }
      const recovered = recoverN8nEaselPrefix({
        ...f,
        resume: { ...f.resume, resumeAtStage: 'scenes' },
        readTask: async (input) => {
          const identity = N8nAgentTaskIdentitySchema.parse(input)
          return identity.nodeId === 'transcribe' ? item : f.item
        }
      })
      if (mode === 'missing-handoff') {
        await expect(recovered).rejects.toThrow('n8n_easel_resume_output_unverifiable')
        return
      }
      const outputs = await recovered
      expect(outputs).toEqual([f.receipt, receipt])
      const flow = convertStudioNativeLinearFlow(
        f.source,
        {
          url: f.sourceLaunch.bridge.url,
          credential: { kind: 'credential', ...f.sourceLaunch.bridge.credential },
          engineConnectionId: 'engine'
        },
        outputs
      ).draft
      expect(flow.nodes.filter((node) => node.name.endsWith('Submit native task'))).toHaveLength(8)
      expect(flow.nodes.filter((node) => node.parameters.resume === 'webhook')).toHaveLength(2)
    }
  )
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'reads the original %s receipt without generating a submission or dropping gates',
    async (agent) => {
      const f = await easelPrefixFixture(agent)
      const outputs = await recoverN8nEaselPrefix(f)
      expect(outputs).toEqual([f.receipt])
      const flow = convertStudioNativeLinearFlow(
        f.source,
        {
          url: f.sourceLaunch.bridge.url,
          credential: { kind: 'credential', ...f.sourceLaunch.bridge.credential },
          engineConnectionId: 'engine'
        },
        outputs
      ).draft
      expect(flow.nodes.filter((node) => node.name.endsWith('Submit native task'))).toHaveLength(9)
      expect(flow.nodes.find((node) => node.name === 'Submit native task')).toBeUndefined()
      expect(flow.nodes.filter((node) => node.parameters.resume === 'webhook')).toHaveLength(2)
      const identity = flow.nodes.find((node) => node.name === 'Native task identity')
      expect(identity?.parameters).toMatchObject({
        assignments: {
          assignments: expect.arrayContaining([
            { id: 'execution', name: 'executionId', type: 'string', value: '14' }
          ])
        }
      })
      expect(
        flow.nodes.find((node) => node.name === 'Read native output')?.parameters.jsonBody
      ).toContain('expectedReceipt:')
      expect(flow.connections['Native task identity'].main[0][0].node).toBe('Read native output')
    }
  )
  it.each(['running', 'waiting', 'unknown'])('refuses a %s original execution', async (status) => {
    const f = await easelPrefixFixture()
    await expect(
      recoverN8nEaselPrefix({ ...f, execution: { ...f.execution, status } })
    ).rejects.toThrow('n8n_easel_resume_execution_not_terminal')
    expect(f.readTask).not.toHaveBeenCalled()
  })
  it.each(['working', 'unknown', 'submitted'] as const)(
    'refuses a %s original native task',
    async (status) => {
      const f = await easelPrefixFixture()
      f.item.status = status
      await expect(recoverN8nEaselPrefix(f)).rejects.toThrow('n8n_easel_resume_native_not_terminal')
    }
  )
  it.each(['sessionId', 'cwd', 'model', 'managedAgentId'] as const)(
    'refuses changed frozen %s',
    async (field) => {
      const f = await easelPrefixFixture()
      f.tasks[0]!.binding = { ...f.tasks[0]!.binding, [field]: 'changed' }
      await expect(recoverN8nEaselPrefix(f)).rejects.toThrow('n8n_easel_resume_binding_changed')
    }
  )
  it('refuses changed prefix instructions, original turn, engine, bridge and missing outputs', async () => {
    for (const change of ['prompt', 'turn', 'engine', 'bridge', 'output']) {
      const f = await easelPrefixFixture()
      if (change === 'prompt') {
        f.tasks[0]!.prompt += 'changed'
      }
      if (change === 'turn') {
        f.item.turnId = 'changed'
      }
      if (change === 'engine') {
        f.engineConnectionId = 'changed'
      }
      if (change === 'bridge') {
        f.bridgeConnectionId = 'changed'
      }
      if (change === 'output') {
        delete f.execution.data!.resultData.runData!['Read native output']
      }
      await expect(recoverN8nEaselPrefix(f)).rejects.toThrow(/n8n_easel_resume_/)
    }
  })
  it('refuses reuse across a human gate without its accepted snapshot', async () => {
    const f = await easelPrefixFixture()
    await expect(
      recoverN8nEaselPrefix({ ...f, resume: { ...f.resume, resumeAtStage: 'scaffold' } })
    ).rejects.toThrow('n8n_reviewed_stage_source_unverifiable')
  })
  it('refuses missing source provenance, changed remaining Agent and missing observed queue items', async () => {
    const f = await easelPrefixFixture()
    await expect(
      recoverN8nEaselPrefix({ ...f, execution: { ...f.execution, workflowVersionId: 'changed' } })
    ).rejects.toThrow('n8n_workflow_execution_mismatch')
    await expect(recoverN8nEaselPrefix({ ...f, readTask: async () => null })).rejects.toThrow(
      'n8n_easel_resume_native_not_terminal'
    )
    f.tasks[9]!.binding = { ...f.tasks[9]!.binding, sessionId: 'changed' }
    await expect(recoverN8nEaselPrefix(f)).rejects.toThrow('n8n_easel_resume_binding_changed')
  })
})
