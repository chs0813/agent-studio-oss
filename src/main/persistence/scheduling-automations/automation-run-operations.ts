import { randomUUID } from 'node:crypto'
import { isN8nAutomationWorkflowRef } from '../../../shared/automation-workflow-ref'
import { isFinalAutomationRunStatus } from '../../../shared/automations-types'
import { invalidateLocalWorktreeMetadataPruneInputs } from '../../local-worktree-metadata-prune-gate'
import type {
  Automation,
  AutomationDispatchResult,
  AutomationRun,
  AutomationRunsPage,
  AutomationRunTrigger
} from '../../../shared/automations-types'
import type { PersistedState } from '../../../shared/persisted-state-types'
import {
  nextAutomationRunNumber,
  pruneAutomationRuns
} from '../../../shared/automation-run-retention'
import {
  compareAutomationRunsNewestFirst,
  paginateAutomationRuns
} from '../../../shared/automation-run-cursor'
import {
  normalizeAutomationPrecheckResult,
  normalizeAutomationRunOutputSnapshot,
  normalizeAutomationRunTerminalPaneKey,
  normalizeAutomationRunTerminalPtyId,
  normalizeAutomationRunWorkspaceDisplayName
} from './automation-context-migration'

export type AutomationRunOperations = {
  state: PersistedState
  flush: () => void
  recordManualRun: () => void
  getWorkspaceDisplayName: (workspaceId: string | null | undefined) => string | null
}

function touchAutomation(state: PersistedState, automationId: string, now: number): void {
  if (!state.automations.some((entry) => entry.id === automationId)) {
    return
  }
  state.automations = state.automations.map((entry) =>
    entry.id === automationId ? { ...entry, lastRunAt: now, updatedAt: now } : entry
  )
}

function sortedAutomationRuns(state: PersistedState, automationId?: string): AutomationRun[] {
  const runs = state.automationRuns ?? []
  return [...(automationId ? runs.filter((run) => run.automationId === automationId) : runs)]
    .map((run) => ({
      ...run,
      precheckResult: normalizeAutomationPrecheckResult(run.precheckResult)
    }))
    .sort(compareAutomationRunsNewestFirst)
}

export function listAutomationRuns(state: PersistedState, automationId?: string): AutomationRun[] {
  return sortedAutomationRuns(state, automationId)
}

export function listAutomationRunsPage(
  state: PersistedState,
  automationId: string | undefined,
  limit = 100,
  cursor?: string
): AutomationRunsPage {
  return paginateAutomationRuns(sortedAutomationRuns(state, automationId), limit, cursor)
}

export function createAutomationRun(
  operations: AutomationRunOperations,
  automation: Automation,
  scheduledFor: number,
  trigger: AutomationRunTrigger = 'scheduled',
  eventKey?: string
): AutomationRun {
  const existing = (operations.state.automationRuns ?? []).find(
    (run) =>
      run.automationId === automation.id &&
      (eventKey ? run.eventKey === eventKey : !run.eventKey && run.scheduledFor === scheduledFor)
  )
  if (existing) {
    return existing
  }
  const now = Date.now()
  // Why: retention prunes old runs, so the retained count isn't the ordinal — carry the number forward from the newest survivor.
  const runNumber = nextAutomationRunNumber(
    (operations.state.automationRuns ?? []).filter((run) => run.automationId === automation.id)
  )
  const nativeTarget =
    (!automation.action || automation.action.type === 'prompt_agent') &&
    !automation.workflowRef &&
    automation.managedAgentId
      ? {
          managedAgentId: automation.managedAgentId,
          prompt: automation.prompt,
          precheck: automation.precheck ? { ...automation.precheck } : null,
          reuseSession: automation.reuseSession
        }
      : undefined
  const run: AutomationRun = {
    ...(automation.action ? { action: structuredClone(automation.action) } : {}),
    ...(eventKey ? { eventKey } : {}),
    id: randomUUID(),
    automationId: automation.id,
    runNumber,
    runContext: automation.runContext ?? null,
    sourceContext: automation.sourceContext ?? null,
    title: `${automation.name} run ${runNumber}`,
    scheduledFor,
    status: 'pending',
    trigger,
    workspaceId: automation.workspaceId,
    workspaceDisplayName: operations.getWorkspaceDisplayName(automation.workspaceId),
    sessionKind: automation.workflowRef ? 'workflow' : nativeTarget ? 'native' : 'terminal',
    ...(nativeTarget ? { nativeTarget, nativeQueueItemId: null } : {}),
    workflowRunId: null,
    ...(isN8nAutomationWorkflowRef(automation.workflowRef) || nativeTarget
      ? {
          nativePreparation: {
            selection: {
              projectId: automation.projectId,
              workspaceMode: automation.workspaceMode,
              workspaceId: automation.workspaceId,
              baseBranch: automation.baseBranch,
              setupDecision: automation.setupDecision,
              executionTargetType: automation.executionTargetType,
              executionTargetId: automation.executionTargetId,
              executionTargetGeneration: automation.executionTargetGeneration,
              schedulerOwner: automation.schedulerOwner
            },
            tasks: []
          }
        }
      : {}),
    chatSessionId: null,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: null,
    dispatchedAt: null,
    createdAt: now
  }
  operations.state.automationRuns = pruneAutomationRuns([
    ...(operations.state.automationRuns ?? []),
    run
  ])
  if (trigger === 'manual') {
    operations.recordManualRun()
  }
  operations.flush()
  return run
}

export function recordRepeatedAutomationSkip(
  operations: AutomationRunOperations,
  automationId: string,
  error: string,
  scheduledFor: number
): AutomationRun | null {
  const runs = operations.state.automationRuns ?? []
  const latest = runs
    .filter((run) => run.automationId === automationId)
    .reduce<AutomationRun | null>(
      (newest, run) => (!newest || run.createdAt > newest.createdAt ? run : newest),
      null
    )
  if (
    !latest ||
    latest.status !== 'skipped_unavailable' ||
    latest.trigger !== 'scheduled' ||
    latest.error !== error
  ) {
    return null
  }
  if ((latest.lastOccurrenceAt ?? latest.scheduledFor) === scheduledFor) {
    return latest
  }
  const now = Date.now()
  const updated: AutomationRun = {
    ...latest,
    occurrenceCount: (latest.occurrenceCount ?? 1) + 1,
    lastOccurrenceAt: scheduledFor
  }
  // Replaced, not patched in place: the list projection caches on array identity.
  operations.state.automationRuns = runs.map((run) => (run.id === latest.id ? updated : run))
  touchAutomation(operations.state, automationId, now)
  operations.flush()
  return updated
}

export function updateAutomationRun(
  operations: AutomationRunOperations,
  result: AutomationDispatchResult
): AutomationRun {
  const index = (operations.state.automationRuns ?? []).findIndex(
    (entry) => entry.id === result.runId
  )
  if (index === -1) {
    throw new Error('Automation run not found.')
  }
  const now = Date.now()
  const current = operations.state.automationRuns[index]
  const workspaceId = result.workspaceId ?? current.workspaceId
  const workspaceDisplayName = Object.hasOwn(result, 'workspaceDisplayName')
    ? normalizeAutomationRunWorkspaceDisplayName(result.workspaceDisplayName ?? null)
    : null
  const updated: AutomationRun = {
    ...current,
    status: result.status,
    sessionKind: result.sessionKind ?? current.sessionKind,
    ticketId: Object.hasOwn(result, 'ticketId') ? result.ticketId : current.ticketId,
    workflowRunId: Object.hasOwn(result, 'workflowRunId')
      ? (result.workflowRunId ?? null)
      : current.workflowRunId,
    n8nExecution: Object.hasOwn(result, 'n8nExecution')
      ? (result.n8nExecution ?? null)
      : current.n8nExecution,
    ...(result.nativePreparation !== undefined
      ? { nativePreparation: result.nativePreparation }
      : {}),
    ...(result.nativeQueueItemId !== undefined
      ? { nativeQueueItemId: result.nativeQueueItemId }
      : {}),
    workspaceId,
    workspaceDisplayName:
      workspaceDisplayName ??
      normalizeAutomationRunWorkspaceDisplayName(current.workspaceDisplayName ?? null) ??
      operations.getWorkspaceDisplayName(workspaceId),
    terminalSessionId: Object.hasOwn(result, 'terminalSessionId')
      ? (result.terminalSessionId ?? null)
      : current.terminalSessionId,
    terminalPaneKey: Object.hasOwn(result, 'terminalPaneKey')
      ? normalizeAutomationRunTerminalPaneKey(result.terminalPaneKey)
      : normalizeAutomationRunTerminalPaneKey(current.terminalPaneKey),
    terminalPtyId: Object.hasOwn(result, 'terminalPtyId')
      ? normalizeAutomationRunTerminalPtyId(result.terminalPtyId)
      : normalizeAutomationRunTerminalPtyId(current.terminalPtyId),
    outputSnapshot: Object.hasOwn(result, 'outputSnapshot')
      ? normalizeAutomationRunOutputSnapshot(result.outputSnapshot)
      : normalizeAutomationRunOutputSnapshot(current.outputSnapshot),
    precheckResult: Object.hasOwn(result, 'precheckResult')
      ? normalizeAutomationPrecheckResult(result.precheckResult)
      : normalizeAutomationPrecheckResult(current.precheckResult),
    usage: Object.hasOwn(result, 'usage') ? (result.usage ?? null) : (current.usage ?? null),
    error: result.error ?? null,
    startedAt: current.startedAt ?? now,
    dispatchedAt:
      result.status === 'dispatched' ? (current.dispatchedAt ?? now) : current.dispatchedAt
  }
  // Replaced, not patched in place: the list projection caches on array identity.
  operations.state.automationRuns = operations.state.automationRuns.map((run) =>
    run.id === result.runId ? updated : run
  )
  if (!isFinalAutomationRunStatus(current.status) && isFinalAutomationRunStatus(updated.status)) {
    // Why: only a non-final run pins its workspace, so finishing releases the claim (#17775).
    invalidateLocalWorktreeMetadataPruneInputs()
  }
  touchAutomation(operations.state, updated.automationId, now)
  operations.flush()
  return updated
}

export function snapshotAutomationRunWorkspaceDisplayName(
  operations: AutomationRunOperations,
  workspaceId: string,
  displayName: string
): number {
  const normalizedDisplayName = normalizeAutomationRunWorkspaceDisplayName(displayName)
  if (!normalizedDisplayName) {
    return 0
  }
  let updatedCount = 0
  operations.state.automationRuns = (operations.state.automationRuns ?? []).map((run) => {
    if (run.workspaceId !== workspaceId || run.workspaceDisplayName === normalizedDisplayName) {
      return run
    }
    updatedCount += 1
    return { ...run, workspaceDisplayName: normalizedDisplayName }
  })
  if (updatedCount > 0) {
    operations.flush()
  }
  return updatedCount
}
