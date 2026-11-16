import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'

export const reviewExecutorTask: WorkflowTaskSpec = {
  workspaceId: 'workspace',
  targetAgentId: 'executor-agent',
  prompt: 'Write the draft. Round: {{roundInput}}',
  bindings: { roundInput: { kind: 'review_round_input' } },
  maxAttempts: 1,
  output: { mode: 'structured', schema: { type: 'object', required: ['title'] } }
}
export const reviewReviewerTask: WorkflowTaskSpec = {
  workspaceId: 'workspace',
  targetAgentId: 'reviewer-agent',
  prompt: 'Review exactly {{draft}}. Preserve {{draft}} in receivedDraft.',
  bindings: { draft: { kind: 'node_output', nodeId: 'draft-node', port: 'result' } },
  maxAttempts: 1,
  output: {
    mode: 'structured',
    schema: { type: 'object', required: ['decision', 'receivedDraft'] }
  }
}
export const reviewWorkflowOptions = {
  url: 'http://127.0.0.1:1234',
  credential: { kind: 'credential', id: 'fixture-credential', name: 'Fixture' } as const,
  engineConnectionId: 'stable-engine',
  workflowId: 'review-flow',
  title: 'Existing Agent review',
  executor: { nodeId: 'draft-node', task: reviewExecutorTask },
  reviewer: { nodeId: 'review-node', task: reviewReviewerTask },
  roundInput: {
    round: 0,
    previousDraftRefId: null,
    previousDraftSha256: null,
    reviewRefId: null,
    decision: null,
    reasons: null
  }
}
