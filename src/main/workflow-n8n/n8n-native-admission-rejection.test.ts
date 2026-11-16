import { describe, expect, it, vi } from 'vitest'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import { hasOriginalNativeAdmissionRejection } from './n8n-native-admission-rejection'
import { n8nNativeBridgeCredentialId } from './n8n-native-bridge-credential'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nNativeHost } from './n8n-native-host'
const identity = {
  executionId: '17',
  engineConnectionId: 'n8n-tag:original',
  nodeId: 'agent',
  requestId: 'first',
  managedAgentId: 'existing'
}
const host = { connectionId: 'original-bridge', bridgeUrl: 'http://127.0.0.1:9401' }
function snapshot() {
  return N8nExecutionSnapshotSchema.parse({
    id: '17',
    workflowId: 'flow',
    status: 'error',
    mode: 'webhook',
    startedAt: null,
    workflowData: {
      nodes: [
        { name: 'Native task identity', type: 'n8n-nodes-base.set', parameters: {} },
        {
          name: 'Submit native task',
          type: 'n8n-nodes-base.httpRequest',
          parameters: { url: `${host.bridgeUrl}/tasks` },
          credentials: { httpHeaderAuth: { id: n8nNativeBridgeCredentialId(host.connectionId) } }
        }
      ]
    },
    data: {
      resultData: {
        runData: {
          'Native task identity': [{ data: { main: [[{ json: identity }]] } }],
          'Submit native task': [
            {
              error: {
                context: {
                  data: {
                    error: 'n8n_automation_execution_mismatch',
                    admission: { state: 'rejected', connectionId: host.connectionId, identity }
                  }
                }
              }
            }
          ]
        }
      }
    }
  })
}
describe('protected original bridge rejection evidence', () => {
  it('recognizes a renamed original submit stage only for the exact refused task identity', () => {
    const execution = snapshot()
    const submit = execution.workflowData.nodes.find((node) => node.name === 'Submit native task')
    const frames = execution.data?.resultData.runData
    if (!submit || !frames) {
      throw new Error('Missing original fixture')
    }
    submit.name = 'Review submit'
    frames[submit.name] = frames['Submit native task']
    delete frames['Submit native task']
    expect(hasOriginalNativeAdmissionRejection(execution, host, identity)).toBe(true)
    expect(
      hasOriginalNativeAdmissionRejection(execution, host, { ...identity, nodeId: 'other-task' })
    ).toBe(false)
    submit.credentials = { httpHeaderAuth: { id: 'unrelated-credential' } }
    expect(hasOriginalNativeAdmissionRejection(execution, host, identity)).toBe(false)
  })
  it('does not use an earlier refusal after the original node resumed or a different node failed', () => {
    const execution = snapshot()
    const frames = execution.data?.resultData.runData
    if (!frames || !execution.data) {
      throw new Error('Missing original fixture')
    }
    const refused = frames['Submit native task'][0]
    frames['Submit native task'].push({
      data: { main: [[{ json: { id: 'accepted-item', status: 'working' } }]] }
    })
    expect(hasOriginalNativeAdmissionRejection(execution, host, identity)).toBe(false)
    frames['Submit native task'] = [refused]
    execution.data.resultData.lastNodeExecuted = 'Another failed node'
    expect(hasOriginalNativeAdmissionRejection(execution, host, identity)).toBe(false)
  })
  it.each(['missing', 'unreachable'])(
    'projects authenticated rejection when the native read is %s',
    async (kind) => {
      const execution = snapshot()
      const readTask = vi.fn<N8nNativeHost['readTask']>().mockResolvedValue(null)
      if (kind === 'unreachable') {
        readTask.mockRejectedValue(new Error('Execution host unreachable'))
      }
      const originalHost = {
        readTask,
        cancelTask: vi.fn<N8nNativeHost['cancelTask']>(),
        status: () => ({
          ...host,
          running: true,
          protectionGap: null,
          capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
        })
      }
      const owner = new N8nExecutionControlOwner(
        {
          getExecutionSnapshot: async () => execution,
          getExecution: vi.fn<N8nEngineClient['getExecution']>(),
          stopExecution: vi.fn<N8nEngineClient['stopExecution']>(),
          retryExecution: vi.fn<N8nEngineClient['retryExecution']>(),
          resumeBusinessApproval: vi.fn<N8nEngineClient['resumeBusinessApproval']>()
        },
        originalHost
      )
      expect((await owner.read(execution.id)).nativeTask.state).toBe('none')
      if (!execution.data?.resultData.runData) {
        throw new Error('Missing original fixture frames')
      }
      execution.data.resultData.runData['Submit native task'] = [{ error: {} }]
      expect((await owner.read(execution.id)).nativeTask.state).toBe('unverifiable')
    }
  )
  it('reads the double encoded 503 response stored by original n8n HTTP Request v4.2', () => {
    const original = snapshot()
    const frame = original.data?.resultData.runData?.['Submit native task']?.[0]
    if (!frame?.error) {
      throw new Error('Missing original error fixture')
    }
    const body = {
      error: 'n8n_automation_execution_mismatch',
      admission: { state: 'rejected', connectionId: host.connectionId, identity }
    }
    Reflect.deleteProperty(frame.error, 'context')
    Object.assign(frame.error, { messages: [`503 - ${JSON.stringify(JSON.stringify(body))}`] })
    const parsed = N8nExecutionSnapshotSchema.parse(original)
    expect(hasOriginalNativeAdmissionRejection(parsed, host, identity)).toBe(true)
    Object.assign(frame.error, { messages: ['503 - "not a JSON receipt"'] })
    expect(
      hasOriginalNativeAdmissionRejection(
        N8nExecutionSnapshotSchema.parse(original),
        host,
        identity
      )
    ).toBe(false)
  })
  it('recognizes matching pre-admission refusals without treating arbitrary failures as no task', () => {
    expect(hasOriginalNativeAdmissionRejection(snapshot(), host, identity)).toBe(true)
    const ordinary = snapshot()
    if (!ordinary.data?.resultData.runData) {
      throw new Error('Missing fixture frames')
    }
    ordinary.data.resultData.runData['Submit native task'] = [
      { error: { context: { data: { error: 'unreachable' } } } }
    ]
    expect(hasOriginalNativeAdmissionRejection(ordinary, host, identity)).toBe(false)
    expect(
      hasOriginalNativeAdmissionRejection(
        snapshot(),
        { ...host, connectionId: 'other-bridge' },
        identity
      )
    ).toBe(false)
    expect(
      hasOriginalNativeAdmissionRejection(
        snapshot(),
        {
          ...host,
          bridgeUrl: 'https://another.invalid'
        },
        identity
      )
    ).toBe(false)
  })
})
