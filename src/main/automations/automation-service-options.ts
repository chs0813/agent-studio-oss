import type { ClaudeUsageStore } from '../claude-usage/store'
import type { CodexUsageStore } from '../codex-usage/store'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { PublishAutomationsChanged } from '../../shared/runtime-client-events'
import type { NativeAutomationRuntime } from './native-automation-runtime'
import type { HeadlessAutomationDispatcher } from './headless-dispatch'
import type { N8nWorkflowAutomationRuntime } from './n8n-workflow-automation-runtime'
import type { AutomationRunTerminalObserver } from './run-completion-watcher'

export type AutomationServiceOptions = {
  tickMs?: number
  claudeUsage?: ClaudeUsageStore
  codexUsage?: CodexUsageStore
  allowRemoteHostScheduling?: boolean
  nativeDispatcher?: NativeAutomationRuntime
  headlessDispatcher?: HeadlessAutomationDispatcher
  workflowRunReader?: () => WorkflowRunRecord[]
  n8nWorkflowDispatcher?: N8nWorkflowAutomationRuntime
  terminalObserver?: AutomationRunTerminalObserver
  onAutomationsChanged?: PublishAutomationsChanged
}
