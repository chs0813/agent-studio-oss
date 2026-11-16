import { z } from 'zod'
import type { N8nWorkflowDraft, N8nBridgeCredential } from './n8n-native-task-workflow'

export const N8nAutomationWebhookPathSchema = z
  .string()
  .regex(/^studio-automation-[a-zA-Z0-9-]{1,100}$/)
const originExpression = ", automationOrigin: $('Start').first().json.body.studioAutomation"

/** The original Webhook and response nodes trigger n8n; native task ownership is unchanged. */
export function addN8nAutomationTrigger(
  draft: N8nWorkflowDraft,
  credential: N8nBridgeCredential,
  path: string
): void {
  addN8nProtectedNativeTrigger(draft, credential, path, 'automation')
}

export function addN8nProtectedNativeTrigger(
  draft: N8nWorkflowDraft,
  credential: N8nBridgeCredential,
  path: string,
  kind: 'automation' | 'workflow'
): void {
  N8nAutomationWebhookPathSchema.parse(path)
  const start = draft.nodes.find((node) => node.name === 'Start')
  const submit = draft.nodes.find(
    (node) =>
      node.name === 'Submit native task' ||
      (kind === 'workflow' && node.name.endsWith(': Submit native task'))
  )
  if (!start || !submit || typeof submit.parameters.jsonBody !== 'string') {
    throw new Error('n8n_automation_native_template_required')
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
  const origin =
    kind === 'automation'
      ? originExpression
      : ", workflowOrigin: $('Start').first().json.body.studioWorkflow"
  const acknowledgement =
    kind === 'automation' ? 'Automation acknowledgement' : 'Workflow acknowledgement'
  const field = kind === 'automation' ? 'studioAutomation' : 'studioWorkflow'
  const submissions =
    kind === 'workflow'
      ? draft.nodes.filter(
          (node) => node.name === 'Submit native task' || node.name.endsWith(': Submit native task')
        )
      : [submit]
  for (const node of submissions) {
    if (
      node.type !== 'n8n-nodes-base.httpRequest' ||
      typeof node.parameters.jsonBody !== 'string'
    ) {
      throw new Error('n8n_automation_native_template_required')
    }
    node.parameters.jsonBody = node.parameters.jsonBody.replace(' }) }}', `${origin} }) }}`)
  }
  draft.nodes.push({
    id: `${kind}-acknowledgement`,
    name: acknowledgement,
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.4,
    position: [60, -120],
    parameters: {
      respondWith: 'json',
      responseBody: `={{ { executionId: $execution.id, workflowId: $workflow.id, intentId: $json.body.${field}.intentId } }}`
    }
  })
  draft.connections.Start = {
    main: [[{ node: acknowledgement, type: 'main', index: 0 }]]
  }
  draft.connections[acknowledgement] = {
    main: [[{ node: 'Native task identity', type: 'main', index: 0 }]]
  }
}

/** Only the product's protected native template is eligible for scheduled admission. */
export function readN8nAutomationTrigger(workflow: {
  nodes: {
    name: string
    type: string
    parameters: Record<string, unknown>
    credentials?: unknown
  }[]
}): { path: string; credentialId: string } | null {
  const start = workflow.nodes.find((node) => node.name === 'Start')
  const submit = workflow.nodes.find((node) => node.name === 'Submit native task')
  const path = N8nAutomationWebhookPathSchema.safeParse(start?.parameters.path)
  const credentials = z
    .object({ httpHeaderAuth: z.object({ id: z.string().min(1) }) })
    .safeParse(start?.credentials)
  if (
    start?.type !== 'n8n-nodes-base.webhook' ||
    start.parameters.httpMethod !== 'POST' ||
    start.parameters.authentication !== 'headerAuth' ||
    start.parameters.responseMode !== 'responseNode' ||
    !path.success ||
    !credentials.success ||
    submit?.type !== 'n8n-nodes-base.httpRequest' ||
    typeof submit.parameters.jsonBody !== 'string' ||
    !submit.parameters.jsonBody.includes(originExpression)
  ) {
    return null
  }
  return { path: path.data, credentialId: credentials.data.httpHeaderAuth.id }
}
