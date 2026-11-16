import type { Automation } from './automations-types'
import type { NativeSessionBinding } from './native-session-adapter-types'
import type { NativeSessionPreparation } from './native-session-preparation'

/** Preparation metadata only; provider turns stay in the original native queue. */
export type AutomationNativePreparation = {
  selection: Pick<
    Automation,
    | 'projectId'
    | 'workspaceMode'
    | 'workspaceId'
    | 'baseBranch'
    | 'setupDecision'
    | 'executionTargetType'
    | 'executionTargetId'
    | 'executionTargetGeneration'
    | 'schedulerOwner'
  >
  workspace?: NonNullable<NativeSessionPreparation['executionWorkspace']>
  tasks: {
    managedAgentId: string
    binding: NativeSessionBinding
    creation: NativeSessionPreparation
  }[]
}
