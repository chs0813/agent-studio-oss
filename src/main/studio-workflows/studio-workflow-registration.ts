import { isN8nAutomationWorkflowRef } from '../../shared/automation-workflow-ref'
import type { Automation, AutomationRun } from '../../shared/automations-types'
import { setStudioWorkflowRunner } from './studio-workflow-runner'

type AutomationSource = {
  listAutomations(): Pick<
    Automation,
    'id' | 'name' | 'enabled' | 'rrule' | 'workflowRef' | 'runContext'
  >[]
  listAutomationRuns(): Pick<AutomationRun, 'automationId' | 'status' | 'createdAt'>[]
}
type RunSummary = Pick<AutomationRun, 'status' | 'createdAt'>

/**
 * Offers department managers the automations bound to n8n workflows: they can see them and run
 * one now. Running goes through 自动化's own run path, so prechecks, approvals inside the workflow
 * and run history stay exactly as when the operator presses Run.
 */
export function registerStudioWorkflows(
  store: AutomationSource,
  runNow: (automationId: string) => Promise<Pick<AutomationRun, 'id' | 'status'>>
): void {
  const workflowAutomation = (id: string) =>
    store
      .listAutomations()
      .find((entry) => entry.id === id && isN8nAutomationWorkflowRef(entry.workflowRef))
  setStudioWorkflowRunner({
    projectFor: (automationId) => workflowAutomation(automationId)?.runContext?.projectId ?? null,
    list: () => {
      const runs = store.listAutomationRuns()
      return store
        .listAutomations()
        .filter((entry) => isN8nAutomationWorkflowRef(entry.workflowRef))
        .map((entry) => {
          const last = runs
            .filter((run) => run.automationId === entry.id)
            .reduce<RunSummary | null>(
              (latest, run) => (!latest || run.createdAt > latest.createdAt ? run : latest),
              null
            )
          return {
            automationId: entry.id,
            name: entry.name,
            enabled: entry.enabled,
            schedule: entry.rrule,
            lastRun: last ? { status: last.status, at: last.createdAt } : null
          }
        })
    },
    run: async (automationId) => {
      if (!workflowAutomation(automationId)) {
        throw new Error('studio_workflow_not_found')
      }
      const run = await runNow(automationId)
      return { runId: run.id, status: run.status }
    }
  })
}
