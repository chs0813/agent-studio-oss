import { describe, expect, it } from 'vitest'
import { N8nWorkflowLaunchSchema } from './n8n-workflow-launch-types'
import { N8nExecutionSnapshotSchema, businessApprovalRefAt } from './n8n-execution-snapshot'
import {
  readN8nReviewedStageContext,
  readN8nRetryReviewedStageContext
} from './n8n-reviewed-stage-context'

function fixture() {
  const launch = N8nWorkflowLaunchSchema.parse({
    workflowRunId: 'run',
    intentId: 'run',
    correlationId: 'correlation',
    connectionId: '00000000-0000-4000-8000-000000000001',
    engineConnectionId: 'engine',
    sourceHash: `sha256:${'a'.repeat(64)}`,
    sourcePlanHash: `sha256:${'b'.repeat(64)}`,
    createdAt: '2026-10-13T00:00:00Z',
    creationRequestedAt: '2026-10-13T00:00:00Z',
    triggerRequestedAt: '2026-10-13T00:00:00Z',
    engineWorkflow: { workflowId: 'flow', versionId: 'version' },
    executionId: '1',
    webhookPath: 'studio-automation-workflow-test',
    nodeId: 'design',
    prompt: 'Frozen prompt',
    binding: { agent: 'grok', managedAgentId: 'agent', sessionId: 'session', cwd: '/workspace' },
    bridge: {
      connectionId: 'bridge',
      url: 'http://127.0.0.1:1234',
      credential: { id: 'credential', name: 'Bridge' }
    }
  })
  const identity = {
    executionId: '1',
    engineConnectionId: 'engine',
    nodeId: 'design',
    requestId: 'first',
    managedAgentId: 'agent'
  }
  const receipt = {
    executionId: '1',
    nodeId: 'design',
    queueItemId: 'queue',
    nativeTurnId: 'turn',
    resultRef: {
      schemaVersion: 1,
      kind: 'provider_message',
      refId: 'message',
      scope: { kind: 'task', id: 'task' },
      provider: 'grok',
      sessionId: 'session',
      messageId: 'final',
      ownerAgentId: 'agent'
    },
    valueRefs: [],
    artifactRefs: []
  }
  const feedback = {
    decision: 'approved',
    approvalRef: 'placeholder',
    notes: '原文\n{{ literal }}'
  }
  const execution = N8nExecutionSnapshotSchema.parse({
    id: '1',
    workflowId: 'flow',
    workflowVersionId: 'version',
    status: 'waiting',
    mode: 'webhook',
    startedAt: null,
    stoppedAt: null,
    workflowData: {
      nodes: [
        {
          name: 'Start',
          type: 'n8n-nodes-base.webhook',
          parameters: {
            httpMethod: 'POST',
            path: launch.webhookPath,
            authentication: 'headerAuth'
          },
          credentials: { httpHeaderAuth: { id: 'credential' } }
        },
        { name: 'Native task identity', type: 'n8n-nodes-base.set', parameters: {} },
        {
          name: 'Read native output',
          type: 'n8n-nodes-base.httpRequest',
          parameters: { method: 'POST', url: `${launch.bridge.url}/tasks/output` },
          credentials: { httpHeaderAuth: { id: launch.bridge.credential.id } }
        },
        {
          name: 'Human approval',
          type: 'n8n-nodes-base.wait',
          parameters: { resume: 'webhook', httpMethod: 'POST' }
        }
      ]
    },
    data: {
      resultData: {
        lastNodeExecuted: 'Human approval',
        runData: {
          Start: [
            {
              data: {
                main: [
                  [
                    {
                      json: { body: { studioWorkflow: { workflowRunId: 'run', intentId: 'run' } } }
                    }
                  ]
                ]
              }
            }
          ],
          'Native task identity': [{ data: { main: [[{ json: identity }]] } }],
          'Read native output': [{ data: { main: [[{ json: { output: receipt } }]] } }],
          'Human approval': [
            {
              metadata: { resumeUrl: 'http://127.0.0.1:5678/webhook-waiting/1?signature=fixture' },
              source: [
                { previousNode: 'Read native output', previousNodeOutput: 0, previousNodeRun: 0 }
              ],
              data: { main: [[{ json: { body: feedback } }]] }
            }
          ]
        }
      }
    }
  })
  const ref = businessApprovalRefAt(execution, 'Human approval', 0)
  if (!ref) {
    throw new Error('fixture ref missing')
  }
  feedback.approvalRef = ref
  return { launch, execution, receipt, feedback }
}

describe('review context from the original source execution', () => {
  it('binds historical feedback to the exact input receipt without exporting private URLs', () => {
    const f = fixture()
    const context = readN8nReviewedStageContext(
      f.launch,
      f.execution,
      'design',
      'Human approval',
      0
    )
    expect(context).toMatchObject({
      approvalRef: f.feedback.approvalRef,
      notes: f.feedback.notes,
      receipt: f.receipt
    })
    expect(JSON.stringify(context)).not.toContain('signature')
    expect(JSON.stringify(context)).not.toContain('resumeUrl')
    f.feedback.notes = 'changed later'
    expect(context.notes).not.toBe(f.feedback.notes)
  })
  it.each(['source', 'ref', 'receipt', 'session', 'identity', 'missing', 'index'])(
    'refuses %s mismatch instead of using the latest gate or saved fallback',
    (change) => {
      const f = fixture()
      if (change === 'source') {
        f.execution.workflowId = 'other'
      }
      if (change === 'ref') {
        f.feedback.approvalRef = `sha256:${'0'.repeat(64)}`
      }
      if (change === 'receipt') {
        f.receipt.nodeId = 'other'
      }
      if (change === 'session') {
        f.receipt.resultRef.sessionId = 'other'
      }
      if (change === 'identity') {
        f.launch.engineConnectionId = 'other'
      }
      if (change === 'missing') {
        delete f.execution.data?.resultData.runData?.['Human approval']
      }
      expect(() =>
        readN8nReviewedStageContext(
          f.launch,
          f.execution,
          'design',
          'Human approval',
          change === 'index' ? 1 : 0
        )
      ).toThrow()
    }
  )
  it('uses the original source run rather than a later output from the same node', () => {
    const f = fixture()
    const data = f.execution.data?.resultData.runData
    if (!data) {
      throw new Error('fixture data missing')
    }
    const later = structuredClone(f.receipt)
    later.queueItemId = 'later-queue'
    data['Read native output']?.push({ data: { main: [[{ json: { output: later } }]] } })
    expect(
      readN8nReviewedStageContext(f.launch, f.execution, 'design', 'Human approval', 0).receipt
    ).toEqual(f.receipt)
    const frame = data['Human approval']?.[0]
    if (!frame) {
      throw new Error('fixture frame missing')
    }
    frame.source = []
    expect(() =>
      readN8nReviewedStageContext(f.launch, f.execution, 'design', 'Human approval', 0)
    ).toThrow('n8n_reviewed_stage_source_unverifiable')
  })
  it('verifies a versionless retry against its original frozen graph before reading approval', async () => {
    const f = fixture()
    f.execution.workflowData.connections = {}
    f.execution.workflowData.settings = {}
    const retry = structuredClone(f.execution)
    retry.id = '2'
    retry.retryOf = '1'
    retry.mode = 'retry'
    retry.workflowVersionId = null
    const data = retry.data!.resultData.runData!
    data['Native task identity']![0]!.data!.main![0]![0]!.json = {
      executionId: '2',
      engineConnectionId: 'engine',
      nodeId: 'design',
      requestId: 'first',
      managedAgentId: 'agent'
    }
    const receipt = { ...f.receipt, executionId: '2' }
    data['Read native output']![0]!.data!.main![0]![0]!.json = { output: receipt }
    const reference = businessApprovalRefAt(retry, 'Human approval', 0)!
    data['Human approval']![0]!.data!.main![0]![0]!.json = {
      body: { ...f.feedback, approvalRef: reference }
    }
    const client = {
      getExecutionSnapshot: async (id: string) => {
        expect(id).toBe('1')
        return f.execution
      }
    }
    const launch = { ...f.launch, executionId: '2' }
    const context = await readN8nRetryReviewedStageContext(
      client,
      launch,
      retry,
      'design',
      'Human approval',
      0
    )
    expect(context).toMatchObject({ approvalRef: reference, receipt, decision: 'approved' })
    retry.workflowData.settings = { changed: true }
    await expect(
      readN8nRetryReviewedStageContext(client, launch, retry, 'design', 'Human approval', 0)
    ).rejects.toThrow('n8n_workflow_execution_mismatch')
  })
})
