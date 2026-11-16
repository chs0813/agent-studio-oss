import { N8nAutomationWebhookPathSchema } from './n8n-automation-trigger'
import type { N8nWorkflowDraft, N8nBridgeCredential } from './n8n-native-task-workflow'

/** The original Webhook/response nodes own execution; main binds the acknowledged identity. */
export function addN8nReviewTrigger(
  draft: N8nWorkflowDraft,
  credential: N8nBridgeCredential,
  path: string
): void {
  N8nAutomationWebhookPathSchema.parse(path)
  const start = draft.nodes.find((node) => node.name === 'Executor: Start')
  if (!start) {
    throw new Error('n8n_review_template_required')
  }
  start.type = 'n8n-nodes-base.webhook'
  start.typeVersion = 2.1
  start.credentials = { httpHeaderAuth: { id: credential.id, name: credential.name } }
  start.parameters = {
    httpMethod: 'POST',
    path,
    authentication: 'headerAuth',
    responseMode: 'responseNode'
  }
  draft.nodes.push({
    id: 'review-acknowledgement',
    name: 'Review acknowledgement',
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.4,
    position: [60, -120],
    parameters: {
      respondWith: 'json',
      responseBody:
        '={{ { executionId: $execution.id, workflowId: $workflow.id, intentId: $json.body.studioReview.intentId } }}'
    }
  })
  draft.connections['Executor: Start'] = {
    main: [[{ node: 'Review acknowledgement', type: 'main', index: 0 }]]
  }
  draft.connections['Review acknowledgement'] = {
    main: [[{ node: 'Executor: Native task identity', type: 'main', index: 0 }]]
  }
}
