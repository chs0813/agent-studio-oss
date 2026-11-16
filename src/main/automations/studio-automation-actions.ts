import { recordAutomationActionFailure } from './studio-automation-events'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { createHash } from 'node:crypto'
import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { Store } from '../persistence'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'
import type { AutomationRunWriter } from './automation-run-writer'

type BusinessAction = Exclude<NonNullable<Automation['action']>, { type: 'prompt_agent' }>
export type StudioActionInputs = Omit<
  ConstructorParameters<typeof StudioAutomationActions>[0],
  'store'
>
import {
  latestRoutineTicket,
  skipMissedRoutine,
  supersedeUndeliveredRoutine
} from './studio-routine-supersede'
const ACTION_WAITING_FOR_OWNER = 'Automation action is waiting for its original owner.'
const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/** Only trigger history lives here; tickets and native workflow execution retain their owners. */
export class StudioAutomationActions {
  constructor(
    private readonly deps: {
      organization: StudioOrganizationReader
      rooms?: RoomV2Repository
      tickets: Pick<StudioTicketService, 'list' | 'open' | 'requesterForRoutine'> &
        Partial<Pick<StudioTicketService, 'subscribe' | 'supersedeRoutine' | 'isQuotaPaused'>>
      workflows?: Pick<
        StudioWorkflowRuns,
        'createTicket' | 'getTicket' | 'preview' | 'start'
      > | null
      store: Pick<
        Store,
        | 'listAutomations'
        | 'listAutomationRuns'
        | 'getLatestAutomationOccurrence'
        | 'advanceAutomationNextRun'
      >
    }
  ) {}

  async evaluate(
    automation: Automation,
    now: number,
    runs: AutomationRunWriter,
    manual = false,
    eventKey?: string,
    retained?: AutomationRun
  ): Promise<AutomationRun | null> {
    let action = retained?.action ?? automation.action
    if (!action || action.type === 'prompt_agent') {
      return null
    }
    const scheduledFor =
      retained?.scheduledFor ??
      (manual || eventKey ? now : this.deps.store.getLatestAutomationOccurrence(automation, now))
    if (scheduledFor === null) {
      return null
    }
    const unit = this.unit(action)
    const unitId = action.target.kind === 'department' ? action.target.unitId : (unit?.id ?? null)
    if (action.type === 'open_ticket' && action.routine) {
      const last = latestRoutineTicket(this.deps.tickets.list(), unitId, action.routine.id)
      if (last && last.status !== 'accepted' && !this.deps.tickets.isQuotaPaused?.(last)) {
        if (!supersedeUndeliveredRoutine(this.deps.tickets, last, now)) {
          return null
        }
      }
      if (
        (last && (last.routine?.scheduledFor ?? 0) >= scheduledFor) ||
        (!retained &&
          !manual &&
          !eventKey &&
          skipMissedRoutine(automation, scheduledFor, now, runs))
      ) {
        this.deps.store.advanceAutomationNextRun(automation.id, now)
        return null
      }
    }
    const run = runs.createRun(
      automation,
      scheduledFor,
      eventKey ? 'event' : manual ? 'manual' : 'scheduled',
      eventKey
    )
    if (run.status !== 'pending') {
      return run
    }
    if (run.action && run.action.type !== 'prompt_agent') {
      action = run.action
    }
    const context = run.runContext ?? automation.runContext
    const projectRef = context
      ? {
          projectId: context.projectId,
          repoId: context.repoId,
          workspaceMode:
            automation.workspaceMode === 'new_per_run'
              ? ('isolated_worktree' as const)
              : ('reuse' as const),
          ...(automation.baseBranch ? { baseRef: automation.baseBranch } : {})
        }
      : undefined
    try {
      if (action.type === 'run_workflow') {
        if (!unit || !this.deps.workflows) {
          throw new Error('studio_automation_workflow_owner_unavailable')
        }
        const ticket = this.deps.workflows.createTicket(
          {
            workflowId: action.workflowId,
            version: action.version,
            requestId: `automation-${hash(`${automation.id}:${run.eventKey ?? run.scheduledFor}`)}`,
            unitId: unit.id,
            ...(action.target.kind === 'role'
              ? { assignee: { kind: 'role' as const, roleId: action.target.roleId } }
              : {}),
            title: action.title,
            goal: action.goal,
            acceptance: action.acceptance,
            projectId: unit.projectId ?? context?.projectId ?? null,
            ...(projectRef ? { projectRef } : {}),
            ...(action.input === undefined ? {} : { input: action.input })
          },
          { kind: 'automation', automationId: automation.id, scheduledFor: run.scheduledFor }
        )
        runs.updateRun({
          runId: run.id,
          status: 'pending',
          ticketId: ticket.ticketId,
          sessionKind: 'workflow'
        })
        await this.resumeWorkflow(automation, { ...run, ticketId: ticket.ticketId }, runs)
      } else {
        const routine = action.routine
        const identity =
          routine && unitId
            ? `routine:${unitId}:${routine.id}:${scheduledFor}`
            : `automation:${automation.id}:${eventKey ?? scheduledFor}`
        const at = new Date(now).toISOString()
        const ticket = this.deps.tickets.open({
          schemaVersion: 1,
          ticketId: `ticket-${hash(identity)}`,
          kind: routine ? 'routine' : 'work',
          ...(routine && unitId
            ? {
                routine: {
                  unitId,
                  routineId: routine.id,
                  review: routine.review,
                  scheduledFor
                }
              }
            : {}),
          ...(action.target.kind === 'role'
            ? { assignee: { kind: 'role' as const, roleId: action.target.roleId } }
            : {}),
          hire: null,
          staffing: null,
          parentTicketId: null,
          title: action.title,
          goal: action.goal,
          acceptance: action.acceptance,
          priority: 'normal',
          department: unit?.name ?? action.target.kind,
          unitId,
          projectId: unit?.projectId ?? context?.projectId ?? null,
          ...(projectRef ? { projectRef } : {}),
          execution: { mode: 'direct' },
          requester:
            routine && unitId
              ? this.deps.tickets.requesterForRoutine(unitId)
              : { kind: 'operator' },
          source:
            routine && unitId
              ? { kind: 'routine', unitId, routineId: routine.id }
              : { kind: 'automation', automationId: automation.id, scheduledFor },
          status: 'waiting',
          waitingReason: 'department_missing',
          returns: 0,
          dispatch: null,
          report: null,
          reviewNote: null,
          taskContractIds: [],
          createdAt: at,
          updatedAt: at
        })
        runs.updateRun({ runId: run.id, status: 'completed', ticketId: ticket.ticketId })
      }
    } catch (error) {
      const failed = runs.updateRun({
        runId: run.id,
        status: 'pending',
        error: error instanceof Error ? error.message : ACTION_WAITING_FOR_OWNER
      })
      recordAutomationActionFailure(this.deps, automation, failed)
      return failed
    }
    if (!manual && !eventKey) {
      this.deps.store.advanceAutomationNextRun(automation.id, now)
    }
    return (
      this.deps.store.listAutomationRuns(automation.id).find((entry) => entry.id === run.id) ?? run
    )
  }

  async reconcile(runs: AutomationRunWriter): Promise<void> {
    for (const automation of this.deps.store.listAutomations()) {
      for (const run of this.deps.store.listAutomationRuns(automation.id)) {
        if (
          run.status !== 'pending' ||
          !(run.action ?? automation.action) ||
          (run.action ?? automation.action)?.type === 'prompt_agent'
        ) {
          continue
        }
        try {
          await (run.ticketId
            ? this.resumeWorkflow(automation, run, runs)
            : this.evaluate(
                automation,
                run.scheduledFor,
                runs,
                run.trigger === 'manual',
                run.eventKey,
                run
              ))
        } catch (error) {
          const failed = runs.updateRun({
            runId: run.id,
            status: 'pending',
            error: error instanceof Error ? error.message : ACTION_WAITING_FOR_OWNER
          })
          recordAutomationActionFailure(this.deps, automation, failed)
        }
      }
    }
  }

  private unit(action: BusinessAction) {
    const snapshot = this.deps.organization()
    const target = action.target
    const unitId =
      target.kind === 'department'
        ? target.unitId
        : snapshot.roles.find((role) => role.id === target.roleId)?.organizationUnitId
    return snapshot.organizationUnits.find((unit) => unit.id === unitId)
  }

  private async resumeWorkflow(
    automation: Automation,
    run: AutomationRun,
    runs: AutomationRunWriter
  ): Promise<void> {
    const action = run.action ?? automation.action
    const workflows = this.deps.workflows
    if (action?.type !== 'run_workflow' || !workflows || !run.ticketId) {
      return
    }
    const ticket = workflows.getTicket({ ticketId: run.ticketId })
    if (!ticket || ticket.status === 'waiting') {
      return
    }
    const execution = ticket.execution?.mode === 'workflow' ? ticket.execution : null
    if (execution?.workflowRunId) {
      runs.updateRun({
        runId: run.id,
        status: 'pending',
        sessionKind: 'workflow',
        workflowRunId: execution.workflowRunId
      })
      if (ticket.status !== 'open') {
        return
      }
    }
    const request = {
      workflowId: action.workflowId,
      version: action.version,
      workflowRunId: execution?.workflowRunId ?? `automation-run-${run.id}`,
      correlationId: ticket.ticketId,
      ticketId: ticket.ticketId,
      expectedTicketUpdatedAt: ticket.updatedAt,
      ...(action.input === undefined ? {} : { input: action.input })
    }
    const preview = workflows.preview(request)
    if (!preview.ready || !preview.previewHash) {
      return
    }
    const started = await workflows.start({ ...request, previewHash: preview.previewHash })
    runs.updateRun({
      runId: run.id,
      status: 'dispatched',
      sessionKind: 'workflow',
      workflowRunId: started.workflowRunId
    })
  }
}
