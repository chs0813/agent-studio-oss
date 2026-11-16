import { useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { WorkflowDefinitionV2Summary } from '../../../../shared/agent-studio/workflow-v2-types'
import type {
  StudioAutomationAction,
  StudioAutomationTrigger
} from '../../../../shared/studio-automation'
import { useManagedAgentDirectoryGovernance } from '../sessions/use-managed-agent-directory-governance'
import type { AutomationDraft } from './AutomationEditorDialog'

const fieldClass = 'h-8 w-full rounded-md border border-input bg-background px-2 text-xs'
type Props = {
  draft: AutomationDraft
  onDraftChange: (update: (draft: AutomationDraft) => AutomationDraft) => void
}

/** Business actions use the same editor and original automation write transaction. */
export function StudioAutomationFields({ draft, onDraftChange }: Props): React.JSX.Element {
  const action = draft.action
  const business = action && action.type !== 'prompt_agent' ? action : null
  const directory = useManagedAgentDirectoryGovernance({ enabled: !!business })
  const [workflows, setWorkflows] = useState<WorkflowDefinitionV2Summary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (action?.type !== 'run_workflow') {
      return
    }
    let active = true
    void window.api.workflow
      .listV2()
      .then((values) => {
        if (active) {
          setWorkflows(values)
        }
      })
      .catch(() => {
        if (active) {
          setError(
            translate('agentStudio.automationFields.workflowsUnavailable', '方法模板暂时不可用')
          )
        }
      })
    return () => {
      active = false
    }
  }, [action?.type])
  const updateAction = (next: StudioAutomationAction) =>
    onDraftChange((current) => ({ ...current, action: next, executionKind: 'prompt' }))
  const changeType = (type: string) => {
    const common = {
      target: { kind: 'department' as const, unitId: '' },
      title: draft.name || '工单',
      goal: draft.prompt || '工作目标',
      acceptance: '汇报本次完成的工作和原始结果。'
    }
    if (type === 'open_ticket') {
      updateAction({ type, ...common })
    } else if (type === 'run_workflow') {
      updateAction({ type, ...common, workflowId: '', version: 1 })
    } else {
      updateAction({ type: 'prompt_agent' })
    }
  }
  const trigger = draft.trigger ?? { type: 'schedule' as const }
  const updateTrigger = (next: StudioAutomationTrigger) =>
    onDraftChange((current) => ({ ...current, trigger: next }))
  return (
    <fieldset className="mb-4 grid gap-2 rounded-lg border border-border p-3 text-xs">
      <legend className="px-1 font-medium">
        {translate('agentStudio.automationFields.actionAndTrigger', '自动化动作与触发')}
      </legend>
      <label className="grid gap-1">
        {translate('agentStudio.automationFields.action', '动作')}
        <select
          className={fieldClass}
          aria-label={translate('agentStudio.automationFields.actionLabel', '自动化动作')}
          value={action?.type ?? 'prompt_agent'}
          onChange={(event) => changeType(event.target.value)}
        >
          <option value="prompt_agent">
            {translate('agentStudio.automationFields.actionPrompt', 'Agent 提示（不进工单）')}
          </option>
          <option value="open_ticket">
            {translate('agentStudio.automationFields.actionTicket', '开工单')}
          </option>
          <option value="run_workflow">
            {translate('agentStudio.automationFields.actionWorkflow', '运行方法模板并开工单')}
          </option>
        </select>
      </label>
      {business ? (
        <>
          <label className="grid gap-1">
            {translate('agentStudio.automationFields.target', '交给部门或岗位')}
            <select
              className={fieldClass}
              aria-label={translate('agentStudio.automationFields.targetLabel', '工单接收方')}
              value={
                business.target.kind === 'department'
                  ? `department:${business.target.unitId}`
                  : `role:${business.target.roleId}`
              }
              onChange={(event) => {
                const value = event.target.value
                updateAction({
                  ...business,
                  target: value.startsWith('role:')
                    ? { kind: 'role', roleId: value.slice(5) }
                    : { kind: 'department', unitId: value.slice(11) }
                })
              }}
            >
              <option value="department:">
                {translate('agentStudio.automationFields.targetPlaceholder', '选择接收方')}
              </option>
              {(directory.snapshot?.organizationUnits ?? [])
                .filter((unit) => unit.kind !== 'group')
                .map((unit) => (
                  <option key={unit.id} value={`department:${unit.id}`}>
                    {unit.name}
                  </option>
                ))}
              {(directory.snapshot?.roles ?? [])
                .filter((role) => role.organizationUnitId)
                .map((role) => (
                  <option key={role.id} value={`role:${role.id}`}>
                    {translate('agentStudio.automationFields.rolePrefix', '岗位 ·')} {role.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="grid gap-1">
            {translate('agentStudio.automationFields.acceptance', '验收要求')}
            <Textarea
              aria-label={translate(
                'agentStudio.automationFields.acceptanceLabel',
                '自动化验收要求'
              )}
              value={business.acceptance}
              onChange={(event) => updateAction({ ...business, acceptance: event.target.value })}
            />
          </label>
          {business.type === 'run_workflow' ? (
            <label className="grid gap-1">
              {translate('agentStudio.automationFields.workflow', '已发布方法')}
              <select
                className={fieldClass}
                aria-label={translate(
                  'agentStudio.automationFields.workflowLabel',
                  '自动化方法模板'
                )}
                value={`${business.workflowId}:${business.version}`}
                onChange={(event) => {
                  const selected = workflows.find(
                    (workflow) =>
                      `${workflow.workflowId}:${workflow.latestPublishedVersion}` ===
                      event.target.value
                  )
                  if (selected?.latestPublishedVersion) {
                    updateAction({
                      ...business,
                      workflowId: selected.workflowId,
                      version: selected.latestPublishedVersion
                    })
                  }
                }}
              >
                <option value={`${business.workflowId}:${business.version}`}>
                  {business.workflowId
                    ? translate(
                        'agentStudio.automationFields.workflowVersion',
                        '{{name}} · v{{version}}',
                        { name: business.workflowId, version: business.version }
                      )
                    : translate(
                        'agentStudio.automationFields.workflowPlaceholder',
                        '选择已发布方法'
                      )}
                </option>
                {workflows
                  .filter((workflow) => workflow.latestPublishedVersion)
                  .map((workflow) => (
                    <option
                      key={workflow.workflowId}
                      value={`${workflow.workflowId}:${workflow.latestPublishedVersion}`}
                    >
                      {translate(
                        'agentStudio.automationFields.workflowVersion',
                        '{{name}} · v{{version}}',
                        { name: workflow.title, version: workflow.latestPublishedVersion }
                      )}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
          {directory.error || error ? <p role="alert">{directory.error || error}</p> : null}
        </>
      ) : null}
      <label className="grid gap-1">
        {translate('agentStudio.automationFields.trigger', '触发')}
        <select
          className={fieldClass}
          aria-label={translate('agentStudio.automationFields.triggerLabel', '自动化触发')}
          value={trigger.type}
          onChange={(event) => {
            const type = event.target.value
            if (type === 'webhook') {
              updateTrigger({ type, key: '' })
            } else if (type === 'external_issue') {
              updateTrigger({ type, sourceId: '', event: 'updated' })
            } else if (type === 'ticket') {
              updateTrigger({ type, event: 'accepted' })
            } else {
              updateTrigger({ type: 'schedule' })
            }
          }}
        >
          <option value="schedule">
            {translate('agentStudio.automationFields.triggerSchedule', '定时')}
          </option>
          <option value="webhook">
            {translate('agentStudio.automationFields.triggerWebhook', 'Webhook')}
          </option>
          <option value="external_issue">
            {translate('agentStudio.automationFields.triggerExternal', '外部任务事件')}
          </option>
          <option value="ticket">
            {translate('agentStudio.automationFields.triggerTicket', '工单事件')}
          </option>
        </select>
      </label>
      {trigger.type === 'webhook' ? (
        <>
          <Input
            aria-label={translate('agentStudio.automationFields.webhookKey', 'Webhook 接收标识')}
            placeholder={translate('agentStudio.automationFields.webhookKey', 'Webhook 接收标识')}
            value={trigger.key}
            onChange={(event) => updateTrigger({ ...trigger, key: event.target.value })}
          />
          <p className="text-muted-foreground">
            {translate(
              'agentStudio.automationFields.webhookHint',
              '配置本机或 tailnet 接收端后才会接收事件。'
            )}
          </p>
        </>
      ) : null}
      {trigger.type === 'external_issue' ? (
        <>
          <Input
            aria-label={translate('agentStudio.automationFields.externalSource', '外部任务来源')}
            placeholder={translate('agentStudio.automationFields.externalSource', '外部任务来源')}
            value={trigger.sourceId}
            onChange={(event) => updateTrigger({ ...trigger, sourceId: event.target.value })}
          />
          <Input
            aria-label={translate('agentStudio.automationFields.externalEvent', '外部事件')}
            placeholder={translate('agentStudio.automationFields.externalEventPlaceholder', '事件')}
            value={trigger.event}
            onChange={(event) => updateTrigger({ ...trigger, event: event.target.value })}
          />
          <Input
            aria-label={translate('agentStudio.automationFields.externalLabel', '外部任务标签')}
            placeholder={translate(
              'agentStudio.automationFields.externalLabelPlaceholder',
              '标签（可选）'
            )}
            value={trigger.label ?? ''}
            onChange={(event) =>
              updateTrigger({ ...trigger, label: event.target.value || undefined })
            }
          />
        </>
      ) : null}
      {trigger.type === 'ticket' ? (
        <select
          className={fieldClass}
          aria-label={translate('agentStudio.automationFields.ticketEventLabel', '工单触发事件')}
          value={trigger.event}
          onChange={(event) =>
            updateTrigger({
              ...trigger,
              event: event.target.value === 'delivered' ? 'delivered' : 'accepted'
            })
          }
        >
          <option value="accepted">
            {translate('agentStudio.automationFields.ticketAccepted', '验收后')}
          </option>
          <option value="delivered">
            {translate('agentStudio.automationFields.ticketDelivered', '交付后')}
          </option>
        </select>
      ) : null}
    </fieldset>
  )
}
