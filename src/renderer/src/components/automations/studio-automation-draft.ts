import {
  StudioAutomationActionSchema,
  StudioAutomationTriggerSchema
} from '../../../../shared/studio-automation'
import type { AutomationDraft } from './AutomationEditorDialog'

export function buildStudioAutomationFields(draft: AutomationDraft) {
  const action =
    draft.action && draft.action.type !== 'prompt_agent'
      ? StudioAutomationActionSchema.parse({
          ...draft.action,
          title: draft.name,
          goal: draft.prompt
        })
      : draft.action
  return {
    action,
    trigger: draft.trigger ? StudioAutomationTriggerSchema.parse(draft.trigger) : undefined
  }
}
