import type { NativeHostDependencies } from './n8n-native-host-dependencies'
import type { N8nNativeHostSettings } from '../../shared/workflow-n8n-settings'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  N8nNativeAgentTasks,
  type N8nNativeAgentTaskDependencies,
  type N8nAgentTaskSubmission
} from './n8n-native-agent-task'
import { N8nNativeTaskControls } from './n8n-native-task-controls'
import { N8nNativeTaskOutput } from './n8n-native-task-output'
import { N8nReviewNativeAdmission } from './n8n-review-native-admission'
import { readN8nNativeOutputHistory } from './n8n-native-output-history'
import { prepareN8nEaselText } from './n8n-easel-native-retry'
import { admitNativeChatSend } from '../native-chat/native-chat-send-admission'

type Hooks = {
  automationVerifier: () => N8nNativeAgentTaskDependencies['verifyAutomationOrigin']
  workflowVerifier: () => N8nNativeAgentTaskDependencies['workflowAdmission']
  reviewVerifier: () => ((request: N8nAgentTaskSubmission) => Promise<unknown>) | null
  observe: (runId: string) => void
  resolveBinding: (id: string) => NativeSessionBinding
}
export function createN8nNativeHostTasks(
  deps: NativeHostDependencies,
  settings: N8nNativeHostSettings,
  hooks: Hooks
) {
  const reviewAdmission = deps.outputs
    ? new N8nReviewNativeAdmission({
        bridgeConnectionId: settings.connectionId,
        findAttempt: (id, key, itemId) => deps.queue.findManagedRequestAttempt(id, key, itemId),
        repository: deps.outputs.repository,
        onEvidence: (runId) => hooks.observe(runId),
        verify: async (request) => {
          const verify = hooks.reviewVerifier()
          if (!verify) {
            throw new Error('n8n_review_admission_unavailable')
          }
          return verify(request)
        }
      })
    : null
  const tasks = new N8nNativeAgentTasks({
    connectionId: settings.connectionId,
    prepareWorkflowText: (binding, text, directory) =>
      prepareN8nEaselText(deps.store, binding, text, directory),
    workflowAdmission: async (request) => {
      const verify = hooks.workflowVerifier()
      if (!verify) {
        throw new Error('n8n_workflow_admission_unavailable')
      }
      return verify(request)
    },
    reviewAdmission: {
      prepare: async (request) => {
        if (!reviewAdmission) {
          throw new Error('n8n_review_admission_unavailable')
        }
        return reviewAdmission.prepare(request)
      },
      recordAccepted: async (request, item) => {
        if (request.reviewOrigin && !reviewAdmission) {
          throw new Error('n8n_review_admission_unavailable')
        }
        await reviewAdmission?.recordAccepted(request, item)
      }
    },
    verifyAutomationOrigin: async (request) => {
      const verify = hooks.automationVerifier()
      if (!verify) {
        throw new Error('n8n_automation_admission_unavailable')
      }
      return verify(request)
    },
    findAccepted: (id, key) => deps.queue.reconcileManagedRequest(id, key),
    findAttempt: (id, key, itemId) => deps.queue.reconcileManagedRequest(id, key, { itemId }),
    resolveBinding: async (id) => hooks.resolveBinding(id),
    getQueue: async (binding) => deps.queue.list({ hostKey: 'local', binding }),
    send: async (binding, text, clientRequestId, options) => {
      const admission = (nativeBinding: typeof binding) =>
        admitNativeChatSend(
          { binding: nativeBinding, text, clientRequestId },
          {
            adapters: deps.adapters,
            store: deps.store,
            ...(options?.isolatedSession ? { frozenTaskBinding: true as const } : {}),
            enqueue: (item) =>
              deps.queue.enqueueManagedRequest({
                ...item,
                ...(options?.frozenBinding ? { preserveText: true } : {})
              })
          }
        )
      const result = await admission(binding)
      if (
        !result.ok &&
        !options?.frozenBinding &&
        result.error === 'managed_codex_session_rebound_retry' &&
        binding.managedAgentId
      ) {
        // The shared owner rejected before enqueue; refresh its prepared session once.
        return admission(hooks.resolveBinding(binding.managedAgentId))
      }
      return result
    }
  })
  const controls = new N8nNativeTaskControls(tasks, deps.queue)
  const outputs = deps.outputs
    ? new N8nNativeTaskOutput({
        ...deps.outputs,
        tasks,
        reviewAdmission: {
          outputScope: (identity, item) => reviewAdmission?.outputScope(identity, item) ?? null,
          recordOutput: (identity, item, output) =>
            reviewAdmission?.recordOutput(identity, item, output)
        },
        readOutput: (binding, turnId, text, finalMessageId) =>
          readN8nNativeOutputHistory(binding, deps.adapters, {
            turnId,
            text,
            finalMessageId
          })
      })
    : undefined
  return { tasks, controls, outputs }
}
