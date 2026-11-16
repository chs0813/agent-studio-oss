import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import { WorkspaceCombobox } from '../automations/WorkspaceCombobox'
import type { ManagedAgentWorkspaceMode } from './managed-agent-registry'
import type { ManagedAgentWorkspaceOption } from './managed-agent-workspace-catalog'

export function ManagedAgentWorkspaceField({
  mode,
  onModeChange,
  workspaces,
  workspaceId,
  onWorkspaceChange,
  workspacePath,
  canCreateIndependentWorktree,
  canUseDepartmentDefault = false,
  disabled
}: {
  mode: ManagedAgentWorkspaceMode
  onModeChange: (mode: ManagedAgentWorkspaceMode) => void
  workspaces?: readonly ManagedAgentWorkspaceOption[]
  workspaceId: string
  onWorkspaceChange: (id: string) => void
  workspacePath: string | null
  canCreateIndependentWorktree: boolean
  canUseDepartmentDefault?: boolean
  disabled: boolean
}) {
  return (
    <div className="grid gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      <div className="font-medium text-foreground">
        {translate('agentStudio.createAgent.workspaceBinding', 'Workspace binding')}
      </div>
      {workspaces && (
        <WorkspaceCombobox
          worktrees={workspaces}
          value={workspaceId}
          ariaLabel={translate('agentStudio.createAgent.defaultWorkspace', 'Default workspace')}
          onValueChange={onWorkspaceChange}
          disabled={disabled}
        />
      )}
      <Select
        value={mode}
        disabled={disabled}
        onValueChange={(value) => {
          if (value === 'current' || value === 'worktree' || value === 'department') {
            onModeChange(value)
          }
        }}
      >
        <SelectTrigger
          data-create-agent-workspace-mode
          aria-label={translate('agentStudio.createAgent.workspaceMode', 'Workspace mode')}
          className="h-8 w-full text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {canUseDepartmentDefault && (
            <SelectItem value="department">
              {translate(
                'agentStudio.createAgent.departmentWorkspace',
                'Use department default directory'
              )}
            </SelectItem>
          )}
          <SelectItem value="current">
            {translate('agentStudio.createAgent.useSelectedWorkspace', 'Use selected workspace')}
          </SelectItem>
          <SelectItem value="worktree" disabled={!canCreateIndependentWorktree}>
            {translate(
              'agentStudio.createAgent.independentWorktree',
              'Create independent worktree (isolated code)'
            )}
          </SelectItem>
        </SelectContent>
      </Select>
      <div className="truncate" title={workspacePath ?? undefined}>
        {workspacePath ??
          translate(
            'agentStudio.createAgent.floatingWorkspace',
            'Floating workspace (no project currently selected)'
          )}
      </div>
      <p>
        {translate(
          'agentStudio.createAgent.defaultWorkspaceHelp',
          'This workspace is used when opening the Agent.'
        )}
      </p>
    </div>
  )
}
