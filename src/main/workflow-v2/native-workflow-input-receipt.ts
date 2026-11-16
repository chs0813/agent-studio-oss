import {
  NativeWorkflowInputReceiptSchema,
  type NativeWorkflowInputReceipt,
  type WorkflowResolvedPrompt
} from '../../shared/agent-studio/workflow-input-receipt'
import { workflowPromptHash } from '../workflow/workflow-prompt-evidence'

export function resolveNativeWorkflowInput(
  resolved: string | WorkflowResolvedPrompt,
  identity: Omit<NativeWorkflowInputReceipt, 'schemaVersion' | 'promptSha256' | 'inputs'>
): { prompt: string; inputReceipt?: NativeWorkflowInputReceipt } {
  if (typeof resolved === 'string') {
    return { prompt: resolved }
  }
  if (workflowPromptHash(resolved.prompt) !== resolved.promptSha256) {
    throw new Error('workflow_native_input_prompt_mismatch')
  }
  return {
    prompt: resolved.prompt,
    inputReceipt: NativeWorkflowInputReceiptSchema.parse({
      ...identity,
      schemaVersion: 1,
      promptSha256: resolved.promptSha256,
      inputs: resolved.inputs
    })
  }
}
