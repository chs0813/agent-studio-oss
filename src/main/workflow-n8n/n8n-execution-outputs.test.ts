import { describe, expect, it, vi } from 'vitest'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { outputsFromN8nExecution } from './n8n-execution-outputs'

function fixture() {
  const identity = {
    executionId: '1',
    engineConnectionId: 'engine-a',
    nodeId: 'image',
    requestId: 'first',
    managedAgentId: 'existing'
  }
  const receipt = {
    executionId: '1',
    nodeId: 'image',
    queueItemId: 'accepted',
    nativeTurnId: 'original-turn',
    resultRef: {
      schemaVersion: 1,
      kind: 'provider_message',
      refId: 'original-message',
      scope: { kind: 'task', id: 'original-task' },
      provider: 'hermes',
      sessionId: 'original-session',
      messageId: 'final',
      ownerAgentId: 'existing'
    },
    valueRefs: [],
    artifactRefs: [
      {
        schemaVersion: 1,
        kind: 'provider_artifact',
        refId: 'original-image',
        scope: { kind: 'task', id: 'original-task' },
        uri: 'file:///original/image.png',
        mediaType: 'image/png',
        byteLength: 4,
        sha256: `sha256:${'a'.repeat(64)}`
      }
    ]
  }
  const snapshot: N8nExecutionSnapshot = {
    id: '1',
    workflowId: 'flow',
    status: 'success',
    mode: 'webhook',
    startedAt: null,
    stoppedAt: null,
    workflowData: {
      nodes: [
        { name: 'Native task identity', type: 'n8n-nodes-base.set', parameters: {} },
        {
          name: 'Image: Read native output',
          type: 'n8n-nodes-base.httpRequest',
          parameters: { method: 'POST', url: 'http://127.0.0.1:1234/tasks/output' }
        }
      ]
    },
    data: {
      resultData: {
        runData: {
          'Native task identity': [{ data: { main: [[{ json: identity }]] } }],
          'Image: Read native output': [{ data: { main: [[{ json: { output: receipt } }]] } }]
        }
      }
    }
  }
  return { snapshot, identity, receipt }
}

describe('saved native outputs from the original n8n execution', () => {
  it('preserves original message, turn, artifact URI and hash without regenerating outputs', () => {
    const f = fixture()
    expect(outputsFromN8nExecution(f.snapshot)).toEqual([
      { sourceNodeName: 'Image: Read native output', receipt: f.receipt }
    ])
  })
  it('reads completed Easel outputs after strictly empty pending frames', () => {
    const f = fixture()
    const reader = f.snapshot.workflowData.nodes[1]
    const frames = f.snapshot.data?.resultData.runData?.['Image: Read native output']
    if (!reader || !frames) {
      throw new Error('fixture missing')
    }
    reader.parameters.url = 'http://127.0.0.1:1234/tasks/easel-output'
    frames.unshift({ data: { main: [[{ json: { output: null } }]] } })
    expect(outputsFromN8nExecution(f.snapshot)).toEqual([
      { sourceNodeName: 'Image: Read native output', receipt: f.receipt }
    ])
  })
  it.each([
    { route: 'output', value: { output: null } },
    { route: 'easel-output', value: { output: null, unexpected: true } }
  ])('refuses an invalid empty response from $route', ({ route, value }) => {
    const f = fixture()
    const reader = f.snapshot.workflowData.nodes[1]
    const frames = f.snapshot.data?.resultData.runData?.['Image: Read native output']
    if (!reader || !frames) {
      throw new Error('fixture missing')
    }
    reader.parameters.url = `http://127.0.0.1:1234/tasks/${route}`
    frames.push({ data: { main: [[{ json: value }]] } })
    expect(() => outputsFromN8nExecution(f.snapshot)).toThrow()
  })
  it('returns no output for an execution that has not reached the output node', () => {
    const f = fixture()
    f.snapshot.data = undefined
    expect(outputsFromN8nExecution(f.snapshot)).toEqual([])
  })
  it('ignores user data shaped like an output outside the original native output endpoint', () => {
    const f = fixture()
    f.snapshot.workflowData.nodes[1]!.parameters.url = 'https://example.test/report'
    expect(outputsFromN8nExecution(f.snapshot)).toEqual([])
  })
  it.each(['executionId', 'nodeId'] as const)(
    'refuses another task %s in a saved receipt',
    (key) => {
      const f = fixture()
      f.receipt[key] = 'unrelated'
      expect(() => outputsFromN8nExecution(f.snapshot)).toThrow('n8n_output_identity_mismatch')
    }
  )
  it('rejects malformed completed-output payload instead of presenting an empty successful result', () => {
    const f = fixture()
    f.receipt.nativeTurnId = ''
    expect(() => outputsFromN8nExecution(f.snapshot)).toThrow()
  })
  it.each(['claude-code', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'preserves the original %s provider identity in the common receipt',
    (provider) => {
      const f = fixture()
      f.receipt.resultRef.provider = provider
      expect(outputsFromN8nExecution(f.snapshot)[0]?.receipt.resultRef).toEqual(f.receipt.resultRef)
    }
  )
  it('deduplicates repeated identical engine frames and rejects conflicting output for one turn', () => {
    const f = fixture()
    if (!f.snapshot.data?.resultData.runData) {
      throw new Error('fixture missing')
    }
    const frames = f.snapshot.data.resultData.runData['Image: Read native output']
    if (!frames) {
      throw new Error('fixture missing')
    }
    frames.push({ data: { main: [[{ json: { output: structuredClone(f.receipt) } }]] } })
    expect(outputsFromN8nExecution(f.snapshot)).toHaveLength(1)
    const conflict = structuredClone(f.receipt)
    conflict.resultRef.messageId = 'another-message'
    frames.push({ data: { main: [[{ json: { output: conflict } }]] } })
    expect(() => outputsFromN8nExecution(f.snapshot)).toThrow('n8n_output_receipt_conflict')
  })
  it('rejects a receipt from another managed Agent', () => {
    const f = fixture()
    f.receipt.resultRef.ownerAgentId = 'another-agent'
    expect(() => outputsFromN8nExecution(f.snapshot)).toThrow('n8n_output_identity_mismatch')
  })
  it('checks original engine namespace before returning any saved result', async () => {
    const f = fixture()
    const client = {
      getExecutionSnapshot: vi.fn().mockResolvedValue(f.snapshot),
      getExecution: vi.fn(),
      stopExecution: vi.fn(),
      retryExecution: vi.fn(),
      resumeBusinessApproval: vi.fn()
    }
    const owner = new N8nExecutionControlOwner(client, undefined, 'engine-b')
    await expect(owner.outputs('1')).rejects.toThrow('n8n_execution_engine_mismatch')
    const valid = new N8nExecutionControlOwner(client, undefined, 'engine-a')
    await expect(valid.outputs('1')).resolves.toMatchObject({
      execution: { id: '1', status: 'success' },
      outputs: [{ receipt: f.receipt }]
    })
    expect(client.getExecutionSnapshot).toHaveBeenCalledTimes(2)
  })
})
