import { useEffect, useState } from 'react'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { WorkflowDefinitionV2Record } from '../../../../shared/agent-studio/workflow-v2-types'
import { StudioWorkflowCreateTicketSchema } from '../../../../shared/agent-studio/studio-workflow-execution'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { Label } from '../ui/label'
import { Button } from '../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useWorkflowTicketLaunch } from './use-workflow-ticket-launch'
import { WorkflowTicketLaunchStatus } from './WorkflowTicketLaunchStatus'
import { WorkflowTicketInputFields } from './WorkflowTicketInputFields'
import { parseWorkflowTicketInput } from './workflow-ticket-input'

export type WorkflowTemplateSelection = { workflowId: string; version: number }
type Props = {
  template: WorkflowTemplateSelection | null
  directory: ManagedAgentDirectorySnapshot | null
  directoryError: string | null
  onClose: () => void
  onViewRun: (id: string) => void
}

export function WorkflowTemplateTicketDialog(props: Props): React.JSX.Element | null {
  return props.template ? (
    <WorkflowTemplateTicketForm
      key={`${props.template.workflowId}:${props.template.version}`}
      {...props}
      template={props.template}
    />
  ) : null
}

function WorkflowTemplateTicketForm({
  template,
  directory,
  directoryError,
  onClose,
  onViewRun
}: Props & { template: WorkflowTemplateSelection }): React.JSX.Element {
  const flow = useWorkflowTicketLaunch()
  const [record, setRecord] = useState<WorkflowDefinitionV2Record | null>(null)
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [unitId, setUnitId] = useState('')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const units = directory?.organizationUnits?.filter((unit) => unit.kind === 'department') ?? []
  const attempts = flow.drafts.filter(
    (draft) =>
      draft.request.workflowId === template.workflowId && draft.request.version === template.version
  )
  useEffect(() => {
    let active = true
    void window.api.workflow
      .getV2(template)
      .then((value) => {
        if (!active) {
          return
        }
        if (
          !value ||
          value.definition.lifecycle !== 'published' ||
          value.definition.workflowId !== template.workflowId ||
          value.definition.version !== template.version
        ) {
          throw new Error('published_workflow_template_unavailable')
        }
        setRecord(value)
        setTitle(value.definition.title)
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
    return () => {
      active = false
    }
  }, [template])
  function submit(): void {
    if (!record || !directory) {
      return
    }
    try {
      const request = StudioWorkflowCreateTicketSchema.omit({ requestId: true }).parse({
        ...template,
        unitId,
        projectId,
        title,
        goal,
        acceptance,
        input: parseWorkflowTicketInput(record.definition.inputSchema, values)
      })
      setError(null)
      flow.createNew(request)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const validDirectory =
    units.some((unit) => unit.id === unitId) &&
    (projectId === null || directory?.projects.some((project) => project.id === projectId))
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto scrollbar-sleek">
        <DialogHeader>
          <DialogTitle>
            {translate('agentStudio.workflowLaunch.title', 'Open a work order from this template')}
          </DialogTitle>
          <DialogDescription>
            {translate(
              'agentStudio.workflowLaunch.stages',
              'Create the original department ticket, wait for its workspace, preview dispatch, then confirm execution.'
            )}
          </DialogDescription>
        </DialogHeader>
        {flow.draft ? (
          <>
            <WorkflowTicketLaunchStatus
              flow={flow}
              onViewRun={(id) => {
                if (flow.draft && flow.run) {
                  useAppStore
                    .getState()
                    .forgetWorkflowTicketLaunchDraft(flow.draft.request.requestId)
                }
                onViewRun(id)
              }}
            />
            <Button variant="ghost" disabled={flow.busy} onClick={flow.showForm}>
              {translate('agentStudio.workflowLaunch.another', 'Configure another work order')}
            </Button>
          </>
        ) : (
          <div className="space-y-4">
            {attempts.length ? (
              <section className="space-y-2 rounded border p-3">
                <h3 className="text-sm font-medium">
                  {translate('agentStudio.workflowLaunch.existing', 'Continue an existing attempt')}
                </h3>
                {attempts.map((attempt) => (
                  <Button
                    key={attempt.request.requestId}
                    variant="outline"
                    className="h-auto w-full justify-start whitespace-normal text-left"
                    onClick={() => flow.select(attempt)}
                  >
                    {attempt.request.title} · {attempt.request.unitId} ·{' '}
                    {attempt.request.projectId ?? '—'} · {attempt.request.requestId}
                  </Button>
                ))}
              </section>
            ) : null}
            {error || directoryError ? (
              <p role="alert" className="text-sm text-destructive">
                {error ?? directoryError}
              </p>
            ) : null}
            <div className="space-y-1">
              <Label htmlFor="workflow-ticket-title">
                {translate('agentStudio.workflowLaunch.name', 'Work order title')}
              </Label>
              <Input
                id="workflow-ticket-title"
                value={title}
                maxLength={200}
                onChange={(event) => setTitle(event.currentTarget.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>
                  {translate('agentStudio.workflowLaunch.department', 'Receiving department')}
                </Label>
                <Select
                  value={unitId}
                  onValueChange={(value) => {
                    setUnitId(value)
                    setProjectId(units.find((unit) => unit.id === value)?.projectId ?? null)
                  }}
                >
                  <SelectTrigger
                    aria-label={translate(
                      'agentStudio.workflowLaunch.department',
                      'Receiving department'
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {units.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {unit.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>{translate('agentStudio.workflowLaunch.project', 'Project')}</Label>
                <Select
                  value={projectId ? `project:${projectId}` : 'none'}
                  onValueChange={(value) =>
                    setProjectId(value === 'none' ? null : value.slice('project:'.length))
                  }
                >
                  <SelectTrigger
                    aria-label={translate('agentStudio.workflowLaunch.project', 'Project')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {translate('agentStudio.workflowLaunch.noProject', 'Shared / no project')}
                    </SelectItem>
                    {directory?.projects.map((project) => (
                      <SelectItem key={project.id} value={`project:${project.id}`}>
                        {project.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="workflow-ticket-goal">
                {translate('agentStudio.workflowLaunch.goal', 'Goal')}
              </Label>
              <Textarea
                id="workflow-ticket-goal"
                value={goal}
                maxLength={4000}
                onChange={(event) => setGoal(event.currentTarget.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="workflow-ticket-acceptance">
                {translate('agentStudio.workflowLaunch.acceptance', 'Acceptance criteria')}
              </Label>
              <Textarea
                id="workflow-ticket-acceptance"
                value={acceptance}
                maxLength={4000}
                onChange={(event) => setAcceptance(event.currentTarget.value)}
              />
            </div>
            {record ? (
              <WorkflowTicketInputFields
                schema={record.definition.inputSchema}
                values={values}
                onChange={setValues}
              />
            ) : null}
            <Button
              disabled={
                flow.busy ||
                !record ||
                !directory ||
                !validDirectory ||
                !title.trim() ||
                !goal.trim() ||
                !acceptance.trim()
              }
              onClick={submit}
            >
              {translate('agentStudio.workflowLaunch.create', 'Create work order')}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
