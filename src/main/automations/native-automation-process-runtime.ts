import { readN8nNativeOutputHistory } from '../workflow-n8n/n8n-native-output-history'
import { textFromMessage } from '../workflow/workflow-data-plane-utils'
import type { Store } from '../persistence'
import type {
  AutomationPrecheckResult,
  AutomationDispatchResult
} from '../../shared/automations-types'
import { isFinalAutomationRunStatus } from '../../shared/automations-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { acquireNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { admitNativeChatSend } from '../native-chat/native-chat-send-admission'
import { NativeAutomationRuntime } from './native-automation-runtime'
import {
  prepareAutomationNativeSession,
  type AutomationNativePreparationDependencies
} from './automation-native-session-preparation'

export function createNativeAutomationRuntime(
  store: Store,
  preparation: AutomationNativePreparationDependencies,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  mark: (
    result: AutomationDispatchResult
  ) => ReturnType<Store['updateAutomationRun']> | Promise<ReturnType<Store['updateAutomationRun']>>,
  precheck: (automationId: string, runId: string) => Promise<AutomationPrecheckResult | null>
): NativeAutomationRuntime {
  const queue = () => acquireNativeChatMessageQueue(adapters)
  return new NativeAutomationRuntime({
    read: (id) => store.listAutomationRuns().find((run) => run.id === id),
    save: async (result) => {
      const run = await mark(result)
      await store.flushPendingOrThrowAsync()
      return run
    },
    findAccepted: (id, key) => queue().reconcileManagedRequest(id, key),
    output: async (item) => {
      if (!item.turnId) {
        throw new Error('automation_native_output_turn_missing')
      }
      const history = await readN8nNativeOutputHistory(item.binding, adapters, {
        turnId: item.turnId,
        text: item.text
      })
      const message = history.messages.findLast(
        (value) =>
          value.role === 'assistant' && value.turnId === item.turnId && value.phase !== 'commentary'
      )
      if (!message) {
        throw new Error('automation_native_output_message_unverifiable')
      }
      const text = textFromMessage(message)
      return {
        format: 'plain_text',
        content: text.slice(0, 20_000),
        capturedAt: Date.now(),
        truncated: text.length > 20_000
      }
    },
    precheck: (run) => precheck(run.automationId, run.id),
    prepare: async (snapshot) => {
      let run = snapshot
      const automation = store.listAutomations().find((value) => value.id === run.automationId)
      const target = run.nativeTarget
      if (!automation || !target || !run.nativePreparation) {
        throw new Error('automation_native_target_missing')
      }
      await preparation.sourceBinding(target.managedAgentId)
      const assertCurrent = () => {
        const current = store.listAutomationRuns().find((value) => value.id === run.id)
        if (!current || isFinalAutomationRunStatus(current.status)) {
          throw new Error('automation_native_run_closed')
        }
      }
      if (target.reuseSession && run.nativePreparation.tasks.length === 0) {
        const reusable = store
          .listAutomationRuns(run.automationId)
          .find(
            (previous) =>
              previous.id !== run.id &&
              previous.status === 'completed' &&
              previous.nativeTarget?.managedAgentId === target.managedAgentId &&
              previous.nativePreparation?.workspace?.workspaceId ===
                run.nativePreparation?.selection.workspaceId
          )?.nativePreparation
        const task = reusable?.tasks.find(
          (value) =>
            value.managedAgentId === target.managedAgentId && value.creation.state === 'ready'
        )
        if (task && reusable?.workspace) {
          const nativePreparation = {
            ...run.nativePreparation,
            workspace: reusable.workspace,
            tasks: [task]
          }
          await preparation.save(run.id, nativePreparation)
          run = { ...run, nativePreparation }
        }
      }
      const binding = await prepareAutomationNativeSession(
        preparation,
        automation,
        run,
        target.managedAgentId,
        assertCurrent
      )
      if (!binding) {
        throw new Error('automation_native_binding_unavailable')
      }
      return binding
    },
    send: (binding: NativeSessionBinding, text, key) =>
      admitNativeChatSend(
        { binding, text, clientRequestId: key },
        {
          adapters,
          store,
          frozenTaskBinding: true,
          enqueue: (input) => queue().enqueueManagedRequest({ ...input, preserveText: true })
        }
      )
  })
}
