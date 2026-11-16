import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import { N8nReviewOriginSchema } from './n8n-review-native-admission-types'
import {
  N8nNativeOutputReceiptSchema,
  type N8nNativeOutputReceipt
} from '../../shared/workflow-n8n-execution-outputs'
import {
  n8nNativeTaskName,
  n8nNativeTaskPromptExpression,
  scopeN8nNativeTaskNodes,
  type N8nNativeOutputBinding
} from './n8n-native-task-bindings'

export type N8nWorkflowEdge = { node: string; type: 'main'; index: number }
export type N8nWorkflowNode = {
  id: string
  name: string
  type: string
  typeVersion: number
  position: [number, number]
  parameters: Record<string, unknown>
  credentials?: Record<string, { id: string; name: string }>
  notes?: string
  notesInFlow?: boolean
}
export type N8nWorkflowDraft = {
  id: string
  name: string
  active: false
  settings: { executionOrder: 'v1'; saveExecutionProgress?: boolean }
  nodes: N8nWorkflowNode[]
  connections: Record<string, { main: N8nWorkflowEdge[][] }>
  meta?: Record<string, unknown>
}
export type N8nBridgeCredential = { kind: 'credential'; id: string; name: string }
export type N8nNativeWorkflowOptions = {
  url: string
  managedAgentId: string
  auth: N8nBridgeCredential | { kind: 'test_token'; token: string }
  workflowId: string
  title: string
  prompt: string
  sourceNodeId: string
  engineConnectionId?: string
  output?: WorkflowTaskSpec['output']
  nodeLabel?: string
  outputBinding?: N8nNativeOutputBinding
  reviewOrigin?: { intentId: string; workflowRunId: string }
  reusedOutput?: N8nNativeOutputReceipt
}

/** n8n owns the business DAG; native task and output owners retain their existing contracts. */
export function n8nNativeTaskPromptText(
  prompt: string,
  output?: WorkflowTaskSpec['output']
): string {
  if (output?.mode !== 'structured' || output.source !== 'artifact_json') {
    return prompt
  }
  return [
    prompt,
    'Write the value matching the output schema to a UTF-8 JSON file inside the assigned workspace. Compute the SHA-256 of its exact final bytes. Return only a single JSON object with schemaVersion: 1, workspace-relative artifactPath, and sha256: "sha256:<64 lowercase hexadecimal digits>". Use the actual file and hash, with no Markdown fences or surrounding explanation. artifact_json is the output source, not a code-fence label.',
    `Output schema:\n${JSON.stringify(output.schema ?? {}, null, 2)}`
  ].join('\n\n')
}

export function buildN8nNativeAgentWorkflow(options: N8nNativeWorkflowOptions): N8nWorkflowDraft {
  const { url, managedAgentId, auth } = options
  const reused = options.reusedOutput
    ? N8nNativeOutputReceiptSchema.parse(options.reusedOutput)
    : undefined
  if (
    reused &&
    (reused.nodeId !== options.sourceNodeId ||
      reused.resultRef.kind !== 'provider_message' ||
      reused.resultRef.ownerAgentId !== managedAgentId)
  ) {
    throw new Error('n8n_output_identity_mismatch')
  }
  const identityName = n8nNativeTaskName('Native task identity', options.nodeLabel)
  const selector = options.nodeLabel
    ? `$(${JSON.stringify(identityName)})`
    : `$('Native task identity')`
  const identity = `...${selector}.first().json`
  const http = (
    name: string,
    route: string,
    body: string,
    position: [number, number]
  ): N8nWorkflowNode => ({
    id: name,
    name,
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.4,
    position,
    ...(auth.kind === 'credential'
      ? { credentials: { httpHeaderAuth: { id: auth.id, name: auth.name } } }
      : {}),
    parameters: {
      method: 'POST',
      url: `${url}${route}`,
      ...(auth.kind === 'test_token'
        ? {
            sendHeaders: true,
            headerParameters: {
              parameters: [{ name: 'Authorization', value: `Bearer ${auth.token}` }]
            }
          }
        : { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' }),
      sendBody: true,
      specifyBody: 'json',
      // n8n's expression delimiter scanner treats adjacent closing object braces
      // as the expression end. Pretty nested literals and the final space keep
      // structured output schemas inside the actual pinned engine expression.
      jsonBody: `={{ JSON.stringify({${identity}${body} }) }}`,
      options: { timeout: 30_000 }
    }
  })
  const condition = (
    name: string,
    operation: string,
    value: string,
    position: [number, number]
  ): N8nWorkflowNode => ({
    id: name,
    name,
    type: 'n8n-nodes-base.if',
    typeVersion: 2.3,
    position,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: name,
            leftValue: '={{ $json.item.status }}',
            rightValue: value,
            operator: { type: 'string', operation }
          }
        ],
        combinator: 'and'
      },
      options: {}
    }
  })
  const edge = (node: string): N8nWorkflowEdge => ({ node, type: 'main', index: 0 })
  const prompt = n8nNativeTaskPromptExpression(
    n8nNativeTaskPromptText(options.prompt, options.output),
    options.outputBinding
  )
  const reviewOrigin = options.reviewOrigin
    ? `, reviewOrigin: JSON.parse(${n8nNativeTaskPromptExpression(JSON.stringify(N8nReviewOriginSchema.parse(options.reviewOrigin)))})`
    : ''
  const workflow: N8nWorkflowDraft = {
    id: options.workflowId,
    name: options.title,
    active: false,
    // Original n8n progress persistence makes accepted native identity readable during a live turn.
    settings: { executionOrder: 'v1', saveExecutionProgress: true },
    nodes: [
      {
        id: 'start',
        name: 'Start',
        type: 'n8n-nodes-base.manualTrigger',
        typeVersion: 1,
        position: [0, 0],
        parameters: {}
      },
      {
        id: 'native-identity',
        name: 'Native task identity',
        type: 'n8n-nodes-base.set',
        typeVersion: 3.4,
        position: [120, 0],
        parameters: {
          assignments: {
            assignments: [
              {
                id: 'execution',
                name: 'executionId',
                type: 'string',
                value: reused?.executionId ?? '={{ $execution.id }}'
              },
              { id: 'node', name: 'nodeId', type: 'string', value: options.sourceNodeId },
              { id: 'request', name: 'requestId', type: 'string', value: 'first' },
              { id: 'agent', name: 'managedAgentId', type: 'string', value: managedAgentId },
              ...(options.engineConnectionId
                ? [
                    {
                      id: 'engine',
                      name: 'engineConnectionId',
                      type: 'string',
                      value: options.engineConnectionId
                    }
                  ]
                : [])
            ]
          },
          options: {}
        }
      },
      http('Submit native task', '/tasks', `, text: ${prompt}${reviewOrigin}`, [240, 0]),
      {
        id: 'wait',
        name: 'Await native receipt',
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        position: [480, 0],
        // n8n persists interval waits starting at 65 seconds, so an engine restart
        // can resume the original execution instead of losing an in-memory timer.
        parameters: { amount: 65, unit: 'seconds' }
      },
      http('Read native receipt', '/tasks/status', '', [720, 0]),
      condition('Completed?', 'equals', 'completed', [960, 0]),
      // Unknown is an observation gap. Keep querying the original accepted item.
      condition(
        'Still running?',
        'regex',
        '^(queued|dispatching|submitted|working|unknown)$',
        [1200, 240]
      ),
      http(
        'Read native output',
        '/tasks/output',
        (options.output ? `, output: ${JSON.stringify(options.output, null, 2)}` : '') +
          (reused
            ? `, expectedReceipt: JSON.parse(${n8nNativeTaskPromptExpression(JSON.stringify(reused))})`
            : ''),
        [1200, 0]
      ),
      {
        id: 'done',
        name: 'Native result',
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        position: [1200, 0],
        parameters: {}
      },
      { ...http('Native failure', '/tasks/poll', '', [1440, 240]), id: 'stop' }
    ],
    connections: {
      // n8n persists this first item's identity. A workflow-level retry reuses
      // completed node data and must query the same accepted native task.
      Start: { main: [[edge('Native task identity')]] },
      'Native task identity': { main: [[edge('Submit native task')]] },
      'Submit native task': { main: [[edge('Await native receipt')]] },
      'Await native receipt': { main: [[edge('Read native receipt')]] },
      'Read native receipt': { main: [[edge('Completed?')]] },
      'Completed?': { main: [[edge('Read native output')], [edge('Still running?')]] },
      'Read native output': { main: [[edge('Native result')]] },
      'Still running?': { main: [[edge('Await native receipt')], [edge('Native failure')]] },
      'Native failure': { main: [[edge('Completed?')]] }
    }
  }
  if (reused) {
    const names = new Set(['Start', 'Native task identity', 'Read native output', 'Native result'])
    workflow.nodes = workflow.nodes.filter((node) => names.has(node.name))
    workflow.connections = {
      Start: { main: [[edge('Native task identity')]] },
      'Native task identity': { main: [[edge('Read native output')]] },
      'Read native output': { main: [[edge('Native result')]] }
    }
  }
  return scopeN8nNativeTaskNodes(workflow, options.nodeLabel)
}

export { addN8nHumanApproval } from './n8n-human-approval'
