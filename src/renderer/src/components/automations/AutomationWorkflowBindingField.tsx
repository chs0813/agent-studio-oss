import React from 'react'
import { translate } from '@/i18n/i18n'
import type { AutomationDraft } from './AutomationEditorDialog'
import { useN8nAutomationBinding } from './use-n8n-automation-binding'
import { n8nTemplateMigrationCopy } from '@/i18n/n8n-template-migration-copy'
import { Button } from '@/components/ui/button'

type Props = {
  draft: AutomationDraft
  onDraftChange: (updater: (current: AutomationDraft) => AutomationDraft) => void
}
const fieldClassName =
  'h-8 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

/** New workflow bindings use original n8n; saved legacy references remain readable and editable. */
export function AutomationWorkflowBindingField({ draft, onDraftChange }: Props): React.JSX.Element {
  const isWorkflow = draft.executionKind === 'workflow'
  const workflowId = draft.workflowId
  const legacy =
    isWorkflow && Boolean(draft.workflowId) && draft.workflowExecutionAuthority !== 'n8n'
  const binding = useN8nAutomationBinding(isWorkflow, onDraftChange)
  return (
    <fieldset className="mb-5 rounded-lg border border-border/70 bg-muted/20 p-3">
      <legend className="px-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
        {translate(
          'auto.components.automations.AutomationEditorPromptSection.executionSource',
          'Execution source'
        )}
      </legend>
      <div className="grid grid-cols-2 gap-1 rounded-md bg-muted p-0.5" role="group">
        <button
          type="button"
          aria-pressed={!isWorkflow}
          className="h-7 rounded-sm px-2 text-xs font-medium text-foreground aria-pressed:bg-card"
          onClick={() => onDraftChange((current) => ({ ...current, executionKind: 'prompt' }))}
        >
          {translate(
            'auto.components.automations.AutomationEditorPromptSection.agentPrompt',
            'Agent prompt'
          )}
        </button>
        <button
          type="button"
          aria-pressed={isWorkflow}
          className="h-7 rounded-sm px-2 text-xs font-medium text-foreground aria-pressed:bg-card"
          onClick={() => onDraftChange((current) => ({ ...current, executionKind: 'workflow' }))}
        >
          {translate(
            'auto.components.automations.AutomationEditorPromptSection.workflowTemplate',
            'Workflow template'
          )}
        </button>
      </div>
      {isWorkflow && (
        <div className="mt-3 flex flex-col gap-3">
          {legacy && (
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.n8nAutomation.legacy',
                'Saved legacy binding is preserved. Select a published n8n workflow to replace it.'
              )}
              <span className="ml-1">
                {draft.workflowId} · {draft.workflowVersion}
              </span>
            </p>
          )}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {translate(
              'auto.components.automations.AutomationEditorPromptSection.workflowTemplateLabel',
              'Published Workflow template'
            )}
            <select
              className={fieldClassName}
              value={legacy ? 'legacy' : (draft.workflowId ?? '')}
              disabled={binding.loading}
              onChange={(event) => {
                void binding.select(event.target.value)
              }}
            >
              {legacy && (
                <option value="legacy">
                  {draft.workflowId} · {draft.workflowVersion}
                </option>
              )}
              <option value="">
                {translate('agentStudio.n8nAutomation.select', 'Select a published n8n workflow')}
              </option>
              {binding.workflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  {workflow.name}
                </option>
              ))}
            </select>
          </label>
          {!legacy && draft.workflowVersion && (
            <p className="break-all text-xs text-muted-foreground">
              {translate(
                'auto.components.automations.AutomationEditorPromptSection.workflowVersionLabel',
                'Published version'
              )}
              : {draft.workflowVersion}
            </p>
          )}
          {!legacy && draft.workflowId ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={binding.loading}
              onClick={() => {
                if (workflowId) {
                  void binding.select(workflowId)
                }
              }}
            >
              {n8nTemplateMigrationCopy('verifyBindingVersion')}
            </Button>
          ) : null}
          {binding.failed && (
            <p role="alert" className="text-xs text-destructive">
              {n8nTemplateMigrationCopy('bindingUnavailable')}
            </p>
          )}
          {binding.loading && (
            <p role="status" className="text-xs text-muted-foreground">
              {translate(
                'auto.components.automations.AutomationEditorPromptSection.workflowLoading',
                'Loading published templates…'
              )}
            </p>
          )}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {translate(
              'auto.components.automations.AutomationEditorPromptSection.workflowInputLabel',
              'Workflow input (JSON, optional)'
            )}
            <textarea
              className="min-h-20 rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
              value={draft.workflowInput ?? ''}
              onChange={(event) =>
                onDraftChange((current) => ({ ...current, workflowInput: event.target.value }))
              }
            />
          </label>
        </div>
      )}
    </fieldset>
  )
}
