import { useState } from 'react'
import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/project-host-setup-selector'
import { translate } from '@/i18n/i18n'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { StudioExternalTaskImport } from '../../../../shared/studio-external-task-ticket'
import AutomationProjectCombobox from '../automations/AutomationProjectCombobox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { Label } from '../ui/label'
import { Button } from '../ui/button'
import type { ExternalTaskSelection } from './use-external-task-ticket-import'
export function ExternalTaskTicketFields({
  selection,
  directory,
  onSubmit
}: {
  selection: ExternalTaskSelection
  directory: ManagedAgentDirectorySnapshot | null
  onSubmit: (request: StudioExternalTaskImport) => void
}): React.JSX.Element {
  const catalog = useAppStore(getProjectHostSetupProjectionFromState)
  const repos = useAppStore((state) => state.repos)
  const [department, setDepartment] = useState('')
  const [roleId, setRoleId] = useState('')
  const [projectId, setProjectId] = useState(selection.sourceContext.projectId)
  const [repoId, setRepoId] = useState(selection.sourceContext.repoId ?? '')
  const [baseRef, setBaseRef] = useState('')
  const [workspaceMode, setWorkspaceMode] = useState<'reuse' | 'isolated_worktree' | undefined>()
  const [goal, setGoal] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const units = directory?.organizationUnits?.filter((unit) => unit.kind === 'department') ?? []
  const allowedIds = new Set(
    catalog.setups
      .filter((setup) => setup.projectId === projectId && setup.setupState === 'ready')
      .map((setup) => setup.repoId)
  )
  const targets = repos.filter((repo) => allowedIds.has(repo.id))
  const valid =
    units.some((unit) => unit.name === department) &&
    catalog.projects.some((project) => project.id === projectId) &&
    targets.some((repo) => repo.id === repoId)
  function submit(): void {
    if (!valid) {
      return
    }
    onSubmit({
      ...selection,
      department,
      projectRef: {
        projectId,
        repoId,
        ...(baseRef.trim() ? { baseRef: baseRef.trim() } : {}),
        ...(workspaceMode ? { workspaceMode } : {})
      },
      ...(roleId ? { assignee: { kind: 'role', roleId } } : {}),
      ...(goal.trim() ? { goal: goal.trim() } : {}),
      ...(acceptance.trim() ? { acceptance: acceptance.trim() } : {})
    })
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {translate(
          'agentStudio.externalTasks.scope',
          'The source stays unchanged. Select the registered execution Project and receiving department separately.'
        )}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>{translate('agentStudio.externalTasks.department', 'Receiving department')}</Label>
          <Select value={department} onValueChange={setDepartment}>
            <SelectTrigger
              aria-label={translate('agentStudio.externalTasks.department', 'Receiving department')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {units.map((unit) => (
                <SelectItem key={unit.id} value={unit.name}>
                  {unit.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>{translate('agentStudio.externalTasks.role', 'Responsible role')}</Label>
          <Select
            value={roleId || 'none'}
            onValueChange={(value) => setRoleId(value === 'none' ? '' : value)}
          >
            <SelectTrigger
              aria-label={translate('agentStudio.externalTasks.role', 'Responsible role')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">—</SelectItem>
              {directory?.roles.map((role) => (
                <SelectItem key={role.id} value={role.id}>
                  {role.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>{translate('agentStudio.externalTasks.project', 'Execution Project')}</Label>
          <Select
            value={projectId}
            onValueChange={(value) => {
              setProjectId(value)
              setRepoId('')
            }}
          >
            <SelectTrigger
              aria-label={translate('agentStudio.externalTasks.project', 'Execution Project')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {catalog.projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>{translate('agentStudio.externalTasks.repository', 'Repository / host')}</Label>
          <AutomationProjectCombobox
            repos={targets}
            value={repoId}
            onValueChange={setRepoId}
            allowAddProject={false}
            placeholder={translate(
              'agentStudio.externalTasks.chooseRepo',
              'Choose repository / host'
            )}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="external-ticket-base">
          {translate('agentStudio.externalTasks.baseRef', 'Base ref (optional)')}
        </Label>
        <Input
          id="external-ticket-base"
          value={baseRef}
          maxLength={1000}
          onChange={(event) => setBaseRef(event.currentTarget.value)}
        />
      </div>
      <div className="space-y-1">
        <Label>{translate('agentStudio.externalTasks.workspace', 'Workspace policy')}</Label>
        <Select
          value={workspaceMode ?? 'project'}
          onValueChange={(value) =>
            setWorkspaceMode(
              value === 'reuse'
                ? 'reuse'
                : value === 'isolated_worktree'
                  ? 'isolated_worktree'
                  : undefined
            )
          }
        >
          <SelectTrigger
            aria-label={translate('agentStudio.externalTasks.workspace', 'Workspace policy')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="project">
              {translate('agentStudio.externalTasks.projectPolicy', 'Follow Project policy')}
            </SelectItem>
            <SelectItem value="reuse">
              {translate('agentStudio.externalTasks.reuse', 'Reuse approved workspace')}
            </SelectItem>
            <SelectItem value="isolated_worktree">
              {translate('agentStudio.externalTasks.worktree', 'Isolated worktree')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="external-ticket-goal">
          {translate('agentStudio.externalTasks.goal', 'Goal (optional)')}
        </Label>
        <Textarea
          id="external-ticket-goal"
          value={goal}
          maxLength={4000}
          onChange={(event) => setGoal(event.currentTarget.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="external-ticket-acceptance">
          {translate('agentStudio.externalTasks.acceptance', 'Acceptance criteria (optional)')}
        </Label>
        <Textarea
          id="external-ticket-acceptance"
          value={acceptance}
          maxLength={4000}
          onChange={(event) => setAcceptance(event.currentTarget.value)}
        />
      </div>
      <Button disabled={!valid} onClick={submit}>
        {translate('agentStudio.externalTasks.convert', 'Convert to work order')}
      </Button>
    </div>
  )
}
