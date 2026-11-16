import type { N8nWorkflowDraft } from './n8n-native-task-workflow'
import { n8nNativeTaskName } from './n8n-native-task-bindings'
import { n8nHumanReaskConditions, type N8nHumanReaskPolicy } from './n8n-human-reask'
import {
  n8nBusinessApprovalSuffix,
  n8nBusinessApprovalReferenceExpression
} from './n8n-business-approval-address'

/** Business waits remain native n8n nodes, scoped to the stage's actual output. */
export function addN8nHumanApproval(
  workflow: N8nWorkflowDraft,
  nodeLabel?: string,
  prompt?: string,
  reaskPolicy?: N8nHumanReaskPolicy
): N8nWorkflowDraft {
  const name = (value: string) => n8nNativeTaskName(value, nodeLabel)
  const id = (value: string) => (nodeLabel ? `${nodeLabel}-${value}` : value)
  const edge = (value: string) => ({ node: name(value), type: 'main' as const, index: 0 })
  const readName = name('Read native output')
  const read = workflow.nodes.find((node) => node.name === readName)
  const ending = ' }) }}'
  const body = read?.parameters.jsonBody
  if (
    !read ||
    !workflow.connections[readName]?.main[0] ||
    typeof body !== 'string' ||
    !body.endsWith(ending)
  ) {
    throw new Error('n8n_workflow_native_output_required')
  }
  workflow.nodes.push(
    {
      id: id('human-approval'),
      name: name('Human approval'),
      type: 'n8n-nodes-base.wait',
      typeVersion: 1.1,
      position: [1200, 0],
      parameters: {
        resume: 'webhook',
        httpMethod: 'POST',
        responseMode: 'onReceived',
        options: { webhookSuffix: n8nBusinessApprovalSuffix(name('Human approval')) }
      },
      ...(prompt ? { notes: prompt, notesInFlow: true } : {})
    },
    {
      id: id('approved'),
      name: name('Approved?'),
      type: 'n8n-nodes-base.if',
      typeVersion: 2.3,
      position: [1440, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: [
            {
              id: id('approved'),
              leftValue: '={{ $json.body.decision }}',
              rightValue: 'approved',
              operator: { type: 'string', operation: 'equals' }
            },
            {
              id: id('reviewed-checkpoint'),
              leftValue: '={{ $json.body.approvalRef ?? "" }}',
              rightValue: n8nBusinessApprovalReferenceExpression(name('Human approval')),
              operator: { type: 'string', operation: 'equals' }
            }
          ],
          combinator: 'and'
        },
        options: {}
      }
    },
    {
      ...read,
      id: id('delivery-receipt'),
      name: name('Read delivery receipt'),
      position: [1680, 0],
      parameters: {
        ...read.parameters,
        // Approval resumes the reviewed snapshot; it must not recertify changed files.
        jsonBody: `${body.slice(0, -ending.length)}, expectedReceipt: $(${JSON.stringify(readName)}).first(${reaskPolicy ? '0, 0' : ''}).json.output${ending}`
      }
    },
    {
      id: id('rejected'),
      name: name('Approval rejected'),
      type: 'n8n-nodes-base.stopAndError',
      typeVersion: 1,
      position: [1680, 240],
      parameters: { errorMessage: 'business_approval_rejected' }
    }
  )
  workflow.connections[readName].main[0] = [edge('Human approval')]
  workflow.connections[name('Human approval')] = { main: [[edge('Approved?')]] }
  workflow.connections[name('Approved?')] = {
    main: [[edge('Read delivery receipt')], [edge('Approval rejected')]]
  }
  workflow.connections[name('Read delivery receipt')] = { main: [[edge('Native result')]] }
  if (reaskPolicy) {
    // A re-question preserves the reviewed version; it never submits another native task.
    read.parameters = {
      ...read.parameters,
      jsonBody: `${body.slice(0, -ending.length)}, expectedReceipt: $runIndex > 0 ? $(${JSON.stringify(readName)}).first(0, 0).json.output : undefined${ending}`
    }
    workflow.nodes.push({
      id: id('review-again'),
      name: name('Review again?'),
      type: 'n8n-nodes-base.if',
      typeVersion: 2.3,
      position: [1680, 360],
      notes: JSON.stringify({ studioHumanApprovalReask: reaskPolicy }),
      parameters: {
        conditions: n8nHumanReaskConditions(
          reaskPolicy,
          name('Human approval'),
          id('review-again')
        ),
        options: {}
      }
    })
    workflow.connections[name('Approved?')].main[1] = [edge('Review again?')]
    workflow.connections[name('Review again?')] = {
      main: [[edge('Read native output')], [edge('Approval rejected')]]
    }
  }
  return workflow
}
