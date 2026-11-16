import { WorkspaceCombobox } from '@/components/automations/WorkspaceCombobox'
import { managedAgentWorkspaceOptions } from '@/components/sessions/managed-agent-workspace-catalog'
import { useAppStore } from '@/store'
import { n8nReviewTaskCopy as copy } from '@/i18n/n8n-review-task-copy'
import { n8nReviewTaskFailure } from '@/i18n/n8n-review-task-copy'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { N8nReviewTaskSelect } from './N8nReviewTaskSelect'
import { parseWorkspaceKey } from '../../../../shared/workspace-scope'
import {
  StudioTaskWorkspacePolicySchema,
  type StudioTaskWorkspacePolicy
} from '../../../../shared/studio-task-workspace-policy'

export function N8nReviewTaskWorkspaces({
  executor,
  reviewer,
  projectId,
  projectPolicy,
  mode,
  onModeChange,
  baseBranch,
  onBaseBranchChange,
  onExecutorChange,
  onReviewerChange
}: {
  executor: string
  reviewer: string
  projectId: string
  projectPolicy?: StudioTaskWorkspacePolicy
  mode: string
  onModeChange(value: string): void
  baseBranch: string
  onBaseBranchChange(value: string): void
  onExecutorChange(value: string): void
  onReviewerChange(value: string): void
}) {
  const worktreesByRepo = useAppStore((state) => state.worktreesByRepo)
  const folderWorkspaces = useAppStore((state) => state.folderWorkspaces)
  const repos = useAppStore((state) => state.repos)
  const projectGroups = useAppStore((state) => state.projectGroups)
  const projects = useAppStore((state) => state.projects)
  const updateProject = useAppStore((state) => state.updateProject)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const currentProject = projects?.find((project) => project.id === projectId)
  const policy = currentProject ? currentProject.taskWorkspacePolicy : projectPolicy
  const gitWorkspace =
    parseWorkspaceKey(executor || policy?.executorWorkspaceId || '')?.type !== 'folder'
  const choices = [
    { id: '', displayName: copy(policy ? 'projectWorkspaceDefault' : 'defaultWorkspace') },
    ...managedAgentWorkspaceOptions({
      ...useAppStore.getState(),
      worktreesByRepo,
      folderWorkspaces,
      repos,
      projectGroups
    }).filter((workspace) => workspace.executionHostId === 'local')
  ]
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1 text-sm">
          <span>{copy('executorWorkspace')}</span>
          <WorkspaceCombobox
            worktrees={choices}
            value={executor}
            ariaLabel={copy('executorWorkspace')}
            onValueChange={(value) => {
              onExecutorChange(value)
              if (parseWorkspaceKey(value)?.type === 'folder' && mode === 'isolated_worktree') {
                onModeChange('reuse')
              }
            }}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{copy('reviewerWorkspace')}</span>
          <WorkspaceCombobox
            worktrees={choices}
            value={reviewer}
            ariaLabel={copy('reviewerWorkspace')}
            onValueChange={onReviewerChange}
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <N8nReviewTaskSelect
          label={copy('workspaceMode')}
          value={mode}
          onChange={onModeChange}
          options={[
            { id: 'auto', name: copy('automaticWorkspace') },
            { id: 'reuse', name: copy('reuseWorkspace') },
            ...(gitWorkspace ? [{ id: 'isolated_worktree', name: copy('isolatedWorktree') }] : [])
          ]}
        />
        <label className="block space-y-1 text-sm">
          <span>{copy('baseBranch')}</span>
          <Input
            aria-label={copy('baseBranch')}
            value={baseBranch}
            disabled={mode === 'reuse'}
            onChange={(event) => onBaseBranchChange(event.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{copy('workspacePolicyHelp')}</p>
      <div className="flex gap-2">
        {[false, true].map((clear) => (
          <Button
            key={String(clear)}
            type="button"
            size="sm"
            variant="outline"
            disabled={!projectId || busy}
            onClick={async () => {
              setBusy(true)
              setError(null)
              try {
                const value = clear
                  ? null
                  : StudioTaskWorkspacePolicySchema.parse({
                      ...(executor || policy?.executorWorkspaceId
                        ? { executorWorkspaceId: executor || policy?.executorWorkspaceId }
                        : {}),
                      ...(reviewer || policy?.reviewerWorkspaceId
                        ? { reviewerWorkspaceId: reviewer || policy?.reviewerWorkspaceId }
                        : {}),
                      mode: mode === 'auto' ? (policy?.mode ?? 'reuse') : mode,
                      ...(baseBranch.trim() || policy?.baseBranch
                        ? { baseBranch: baseBranch.trim() || policy?.baseBranch }
                        : {})
                    })
                if (!(await updateProject(projectId, { taskWorkspacePolicy: value }))) {
                  throw new Error('project_update_failed')
                }
              } catch (cause) {
                setError(n8nReviewTaskFailure(cause))
              } finally {
                setBusy(false)
              }
            }}
          >
            {copy(clear ? 'clearWorkspacePolicy' : 'saveWorkspacePolicy')}
          </Button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
