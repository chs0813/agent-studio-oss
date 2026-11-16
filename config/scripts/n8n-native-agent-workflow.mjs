import {
  buildN8nNativeAgentWorkflow,
  addN8nHumanApproval
} from '../../src/main/workflow-n8n/n8n-native-task-workflow.ts'

export function nativeAgentProofWorkflow({ token, credential, ...options }) {
  return buildN8nNativeAgentWorkflow({
    workflowId: 'nw1-native-agent-proof',
    title: 'Studio NW-1 native Agent proof',
    sourceNodeId: 'studio-agent',
    prompt:
      'Create nw1-proof.txt in the current workspace containing exactly NW1-NATIVE-AGENT-OK followed by a newline. Then reply with NW1-NATIVE-AGENT-OK. Do not use network or touch any other files.',
    ...options,
    auth: credential ?? { kind: 'test_token', token }
  })
}
export function nativeAgentHumanApprovalWorkflow(options) {
  return addN8nHumanApproval(nativeAgentProofWorkflow(options))
}
