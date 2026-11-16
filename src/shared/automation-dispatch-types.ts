import type {
  Automation,
  AutomationPrecheckResult,
  AutomationRun,
  AutomationRunOutputSnapshot,
  AutomationRunStatus,
  AutomationRunUsage
} from './automations-types'
import type { N8nAutomationExecution } from './automation-workflow-ref'

export type AutomationDispatchRequest = {
  automation: Automation
  run: AutomationRun
  dispatchToken: string
}

export type AutomationDispatchResult = {
  ticketId?: string | null
  runId: string
  status: AutomationRunStatus
  sessionKind?: AutomationRun['sessionKind']
  workflowRunId?: string | null
  n8nExecution?: N8nAutomationExecution | null
  /** Main-process owner updates only; renderer dispatch results must omit this journal. */
  nativePreparation?: AutomationRun['nativePreparation']
  /** Main-process native queue receipt; never supplied by renderer dispatch. */
  nativeQueueItemId?: string | null
  workspaceId?: string | null
  workspaceDisplayName?: string | null
  terminalSessionId?: string | null
  terminalPaneKey?: string | null
  terminalPtyId?: string | null
  outputSnapshot?: AutomationRunOutputSnapshot | null
  precheckResult?: AutomationPrecheckResult | null
  usage?: AutomationRunUsage | null
  error?: string | null
}
