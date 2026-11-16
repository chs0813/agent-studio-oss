import type { Automation, AutomationRun } from '../../shared/automations-types'
import { isFinalAutomationRunStatus } from '../../shared/automations-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  prepareAutomationNativeSession,
  type AutomationNativePreparationDependencies
} from './automation-native-session-preparation'
import {
  N8nAgentTaskSubmissionSchema,
  type N8nAgentTaskSubmission
} from '../workflow-n8n/n8n-native-agent-task'

type Dependencies = AutomationNativePreparationDependencies & {
  load: (intentId: string) => { automation: Automation; run: AutomationRun } | null
}

/** Only prepares frozen run metadata; original n8n execution and native queue own lifecycle. */
export class N8nAutomationNativeAdmission {
  private readonly preparing = new Map<string, Promise<NativeSessionBinding | undefined>>()
  constructor(private readonly deps: Dependencies) {}

  async prepare(input: unknown): Promise<NativeSessionBinding | undefined> {
    const request = N8nAgentTaskSubmissionSchema.parse(input)
    if (!request.automationOrigin) {
      return undefined
    }
    const key = request.automationOrigin.intentId
    const previous = this.preparing.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => this.prepareTask(request))
    this.preparing.set(key, next)
    try {
      return await next
    } finally {
      if (this.preparing.get(key) === next) {
        this.preparing.delete(key)
      }
    }
  }

  private current(request: N8nAgentTaskSubmission) {
    const origin = request.automationOrigin
    const record = origin ? this.deps.load(origin.intentId) : null
    const execution = record?.run.n8nExecution
    if (
      !record ||
      !origin ||
      !execution ||
      record.run.automationId !== record.automation.id ||
      execution.workflowId !== origin.workflowId ||
      execution.version !== origin.versionId ||
      (request.engineConnectionId && execution.engineConnectionId !== request.engineConnectionId) ||
      (execution.executionId && execution.executionId !== request.executionId)
    ) {
      throw new Error('n8n_automation_run_identity_mismatch')
    }
    if (isFinalAutomationRunStatus(record.run.status)) {
      throw new Error('n8n_automation_run_closed')
    }
    return record
  }

  private async prepareTask(request: N8nAgentTaskSubmission) {
    const { automation, run } = this.current(request)
    return prepareAutomationNativeSession(
      this.deps,
      automation,
      run,
      request.managedAgentId,
      () => {
        this.current(request)
      }
    )
  }
}
