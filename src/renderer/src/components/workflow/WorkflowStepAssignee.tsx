import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { StudioWorkflowAgentTarget } from '../../../../shared/agent-studio/studio-workflow-execution'
import type { WorkflowNodeDefinitionV2 } from '../../../../shared/agent-studio/workflow-v2-types'

function targetFor(mode: StudioWorkflowAgentTarget['mode'], id: string): StudioWorkflowAgentTarget {
  return mode === 'role'
    ? { mode, roleId: id }
    : mode === 'department'
      ? { mode, unitId: id }
      : { mode, agentId: id }
}
export function WorkflowStepAssignee({
  node,
  agents,
  directory,
  disabled,
  onChange
}: {
  node: WorkflowNodeDefinitionV2
  agents: readonly ManagedAgentInstance[]
  directory: Pick<ManagedAgentDirectorySnapshot, 'roles' | 'organizationUnits'> | null
  disabled: boolean
  onChange: (config: WorkflowNodeDefinitionV2['config']) => void
}): React.JSX.Element {
  const value = node.config.target
  const target = value && typeof value === 'object' && !Array.isArray(value) ? value : null
  const mode =
    target?.mode === 'role' ? 'role' : target?.mode === 'department' ? 'department' : 'fixed_agent'
  const idKey = mode === 'role' ? 'roleId' : mode === 'department' ? 'unitId' : 'agentId'
  const rawId = target?.[idKey]
  const id = typeof rawId === 'string' ? rawId : ''
  const choices =
    mode === 'role'
      ? (directory?.roles ?? [])
      : mode === 'department'
        ? (directory?.organizationUnits ?? []).filter((unit) => unit.kind === 'department')
        : agents.map((agent) => ({ id: agent.id, name: agent.displayName }))
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2">
        <Label>{translate('agentStudio.methodLibrary.assignmentType', 'Assign by')}</Label>
        <Select
          value={mode}
          disabled={disabled}
          onValueChange={(next) => {
            if (next === 'role' || next === 'department' || next === 'fixed_agent') {
              onChange({ ...node.config, target: targetFor(next, '') })
            }
          }}
        >
          <SelectTrigger
            aria-label={translate('agentStudio.methodLibrary.assignmentType', 'Assign by')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="role">
              {translate('agentStudio.methodLibrary.role', 'Role')}
            </SelectItem>
            <SelectItem value="department">
              {translate('agentStudio.methodLibrary.department', 'Department')}
            </SelectItem>
            <SelectItem value="fixed_agent">
              {translate('agentStudio.methodLibrary.agent', 'Specific agent')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label>{translate('agentStudio.methodLibrary.assignee', 'Assigned to')}</Label>
        <Select
          value={id || undefined}
          disabled={disabled}
          onValueChange={(next) => onChange({ ...node.config, target: targetFor(mode, next) })}
        >
          <SelectTrigger
            aria-label={translate('agentStudio.methodLibrary.assignee', 'Assigned to')}
          >
            <SelectValue
              placeholder={translate(
                'agentStudio.methodLibrary.chooseAssignee',
                'Choose an assignee'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            {id && !choices.some((choice) => choice.id === id) ? (
              <SelectItem value={id}>{id}</SelectItem>
            ) : null}
            {choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
