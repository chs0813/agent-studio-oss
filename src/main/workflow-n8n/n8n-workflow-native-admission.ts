import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { N8nAutomationAdmissionRefusal } from './n8n-automation-admission-refusal'
import type {
  N8nAgentTaskSubmission,
  N8nNativeAgentTaskDependencies
} from './n8n-native-agent-task'

/** Preserve authenticated pre-enqueue refusals without task text or origin metadata. */
export async function prepareN8nWorkflowAdmission(
  request: N8nAgentTaskSubmission,
  connectionId: string,
  prepare: N8nNativeAgentTaskDependencies['workflowAdmission']
) {
  try {
    if (!prepare) {
      throw new Error('n8n_workflow_admission_unavailable')
    }
    return await prepare(request)
  } catch (error) {
    const code =
      error instanceof Error && /^n8n_[a-z_]{1,100}$/.test(error.message)
        ? error.message
        : 'n8n_workflow_execution_unverifiable'
    const { executionId, engineConnectionId, nodeId, requestId, managedAgentId } = request
    throw new N8nAutomationAdmissionRefusal(code, connectionId, {
      executionId,
      nodeId,
      requestId,
      managedAgentId,
      ...(engineConnectionId ? { engineConnectionId } : {})
    })
  }
}

export type N8nWorkflowTextPreparer = (
  binding: NativeSessionBinding,
  text: string,
  directory: string
) => Promise<string>

export async function prepareN8nWorkflowText(
  deps: Pick<N8nNativeAgentTaskDependencies, 'prepareWorkflowText'>,
  binding: NativeSessionBinding,
  text: string,
  workflow: { easelOutputDirectory?: string } | null
): Promise<string> {
  const directory = workflow?.easelOutputDirectory
  return directory && deps.prepareWorkflowText
    ? deps.prepareWorkflowText(binding, text, directory)
    : text
}
