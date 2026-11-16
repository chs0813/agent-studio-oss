import type { AutomationPrecheckResult, Automation } from '../../shared/automations-types'
import type { Store } from '../persistence'
import { runAutomationPrecheck } from './precheck-runner'
import type { AutomationRunTargetResult } from './run-target-resolution'

type AutomationPrecheckStore = Pick<Store, 'listAutomations' | 'listAutomationRuns'>

export async function runAutomationPrecheckForRun({
  store,
  automationId,
  runId,
  resolveTarget
}: {
  store: AutomationPrecheckStore
  automationId: string
  runId: string
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
}): Promise<AutomationPrecheckResult | null> {
  const automation = store.listAutomations().find((entry) => entry.id === automationId)
  if (!automation) {
    throw new Error('Automation not found.')
  }
  const run = store.listAutomationRuns(automationId).find((entry) => entry.id === runId)
  if (!run) {
    throw new Error('Automation run not found.')
  }
  const snapshot = run.nativeTarget
    ? { ...automation, ...run.nativePreparation?.selection, precheck: run.nativeTarget.precheck }
    : automation
  if (run.trigger !== 'scheduled' || !snapshot.precheck) {
    return null
  }
  const target = resolveTarget(snapshot)
  if (!target.ok) {
    return {
      command: snapshot.precheck.command,
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: target.error,
      startedAt: Date.now(),
      completedAt: Date.now()
    }
  }
  return await runAutomationPrecheck({
    precheck: snapshot.precheck,
    target:
      snapshot.executionTargetType === 'ssh'
        ? { type: 'ssh', cwd: target.cwd, connectionId: snapshot.executionTargetId }
        : { type: 'local', cwd: target.cwd }
  })
}
