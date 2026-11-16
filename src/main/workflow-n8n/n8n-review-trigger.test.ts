import { describe, expect, it } from 'vitest'
import { buildN8nReviewTaskWorkflow } from './n8n-review-task-workflow'
import { reviewWorkflowOptions } from './n8n-review-workflow.fixture'
import { addN8nReviewTrigger } from './n8n-review-trigger'

describe('protected original n8n review trigger', () => {
  it('acknowledges the original execution before either native Agent starts', () => {
    const draft = buildN8nReviewTaskWorkflow({
      ...reviewWorkflowOptions,
      reviewOrigin: { intentId: 'intent', workflowRunId: 'review-run' }
    })
    addN8nReviewTrigger(draft, reviewWorkflowOptions.credential, 'studio-automation-review-test')
    expect(draft.nodes.find((node) => node.name === 'Executor: Start')).toMatchObject({
      type: 'n8n-nodes-base.webhook',
      credentials: { httpHeaderAuth: { id: reviewWorkflowOptions.credential.id } },
      parameters: { httpMethod: 'POST', authentication: 'headerAuth', responseMode: 'responseNode' }
    })
    expect(draft.connections['Executor: Start'].main[0][0].node).toBe('Review acknowledgement')
    expect(draft.connections['Review acknowledgement'].main[0][0].node).toBe(
      'Executor: Native task identity'
    )
    expect(draft.nodes.filter((node) => node.type === 'n8n-nodes-base.manualTrigger')).toHaveLength(
      0
    )
  })
})
