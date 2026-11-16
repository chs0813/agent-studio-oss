import { expect, it } from 'vitest'
import { addN8nHumanApproval, buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { N8nExecutionSnapshotSchema, businessApprovalRefAt } from './n8n-execution-snapshot'
import { n8nHumanReviewControls } from './n8n-human-reask'
import { N8nScopedDecisionSchema } from '../../shared/workflow-n8n-execution-scope'

it.each(['design', 'preview'] as const)(
  'preserves original %s reask without resubmitting a task',
  (policy) => {
    const flow = buildN8nNativeAgentWorkflow({
      url: 'http://127.0.0.1:1234',
      managedAgentId: 'existing',
      auth: { kind: 'credential', id: 'bridge', name: 'Bridge' },
      workflowId: 'original',
      title: 'Original',
      prompt: 'Frozen prompt',
      sourceNodeId: 'original'
    })

    addN8nHumanApproval(flow, undefined, 'Review actual output', policy)
    expect(flow.connections['Approved?'].main[1][0].node).toBe('Review again?')
    expect(flow.connections['Review again?'].main.map((edges) => edges[0].node)).toEqual([
      'Read native output',
      'Approval rejected'
    ])
    expect(
      flow.nodes.find((node) => node.name === 'Read native output')?.parameters.jsonBody
    ).toContain(
      'expectedReceipt: $runIndex > 0 ? $("Read native output").first(0, 0).json.output : undefined'
    )
    expect(
      flow.nodes.find((node) => node.name === 'Read delivery receipt')?.parameters.jsonBody
    ).toContain('expectedReceipt: $("Read native output").first(0, 0).json.output')
    expect(
      flow.nodes.find((node) => node.name === 'Review again?')?.parameters.conditions
    ).toMatchObject({
      combinator: 'and',
      conditions: [
        { rightValue: policy === 'design' ? '^(revise|rejected)$' : '^revise$' },
        { leftValue: '={{ $json.body.approvalRef ?? "" }}' }
      ]
    })
    expect(flow.nodes.filter((node) => node.name === 'Submit native task')).toHaveLength(1)
  }
)

it('does not expose revise or old notes from an unverified gate or feedback reference', () => {
  const flow = addN8nHumanApproval(
    buildN8nNativeAgentWorkflow({
      url: 'http://127.0.0.1:1234',
      managedAgentId: 'existing',
      auth: { kind: 'test_token', token: 'fixture' },
      workflowId: 'original',
      title: 'Original',
      prompt: 'Frozen',
      sourceNodeId: 'original'
    }),
    undefined,
    'Review',
    'preview'
  )
  const metadata = { resumeUrl: 'https://engine.example/webhook-waiting/1?signature=fixture' }
  const snapshot = N8nExecutionSnapshotSchema.parse({
    id: '1',
    workflowId: 'original',
    mode: 'manual',
    status: 'waiting',
    startedAt: null,
    stoppedAt: null,
    workflowData: { nodes: flow.nodes },
    data: {
      resultData: {
        lastNodeExecuted: 'Human approval',
        runData: { 'Human approval': [{ metadata }, { metadata }] }
      }
    }
  })
  const frames = snapshot.data?.resultData.runData?.['Human approval']
  if (!frames) {
    throw new Error('fixture frames missing')
  }
  frames[0].data = {
    main: [
      [
        {
          json: {
            body: {
              decision: 'revise',
              approvalRef: businessApprovalRefAt(snapshot, 'Human approval', 0),
              notes: 'Verified original notes'
            }
          }
        }
      ]
    ]
  }
  expect(n8nHumanReviewControls(snapshot)).toEqual({
    decisions: ['approved', 'revise'],
    previousNotes: 'Verified original notes'
  })
  frames[0].data = {
    main: [
      [
        {
          json: {
            body: {
              decision: 'revise',
              approvalRef: `sha256:${'a'.repeat(64)}`,
              notes: 'Wrong epoch'
            }
          }
        }
      ]
    ]
  }
  expect(n8nHumanReviewControls(snapshot)).toEqual({ decisions: ['approved', 'revise'] })
  const reask = snapshot.workflowData.nodes.find((node) => node.name === 'Review again?')
  if (!reask) {
    throw new Error('fixture gate missing')
  }
  reask.parameters.conditions = {}
  expect(n8nHumanReviewControls(snapshot)).toEqual({ decisions: ['approved', 'rejected'] })
  expect(
    N8nScopedDecisionSchema.parse({
      connectionId: 'selected',
      executionId: '1',
      decision: 'revise'
    }).decision
  ).toBe('revise')
})
