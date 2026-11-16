import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { translate } from '@/i18n/i18n'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { WorkflowNodeDefinitionV2 } from '../../../../shared/agent-studio/workflow-v2-types'
import { WorkflowStepAssignee } from './WorkflowStepAssignee'

export function WorkflowStepEditor({
  nodes,
  agents,
  directory,
  disabled,
  onChange
}: {
  nodes: WorkflowNodeDefinitionV2[]
  agents: readonly ManagedAgentInstance[]
  directory: ManagedAgentDirectorySnapshot | null
  disabled: boolean
  onChange: (nodes: WorkflowNodeDefinitionV2[]) => void
}): React.JSX.Element {
  const update = (node: WorkflowNodeDefinitionV2, next: Partial<WorkflowNodeDefinitionV2>) =>
    onChange(nodes.map((value) => (value.id === node.id ? { ...node, ...next } : value)))
  return (
    <ol className="space-y-3">
      {nodes
        .filter((node) => node.type !== 'start' && node.type !== 'end')
        .map((node, index) => {
          const promptKey =
            node.type === 'agent_task'
              ? 'promptTemplate'
              : node.type === 'approval'
                ? 'prompt'
                : null
          const prompt =
            promptKey && typeof node.config[promptKey] === 'string' ? node.config[promptKey] : ''
          return (
            <li key={node.id} className="space-y-3 rounded-lg border bg-card p-4">
              <div className="flex items-center gap-3">
                <span className="text-sm text-muted-foreground">{index + 1}</span>
                <Badge variant="outline">
                  {node.type === 'agent_task'
                    ? translate('agentStudio.methodLibrary.agentStep', 'Agent step')
                    : node.type === 'approval'
                      ? translate('agentStudio.methodLibrary.approvalStep', 'Approval')
                      : node.type}
                </Badge>
              </div>
              <Label htmlFor={`step-${node.id}`}>
                {translate('agentStudio.methodLibrary.stepName', 'Step name')}
              </Label>
              <Input
                id={`step-${node.id}`}
                value={node.title}
                disabled={disabled}
                onChange={(event) => update(node, { title: event.target.value })}
              />
              {node.type === 'agent_task' ? (
                <WorkflowStepAssignee
                  node={node}
                  agents={agents}
                  directory={directory}
                  disabled={disabled}
                  onChange={(config) => update(node, { config })}
                />
              ) : null}
              {promptKey ? (
                <div className="space-y-2">
                  <Label htmlFor={`prompt-${node.id}`}>
                    {translate('agentStudio.methodLibrary.instructions', 'Instructions')}
                  </Label>
                  <Textarea
                    id={`prompt-${node.id}`}
                    value={typeof prompt === 'string' ? prompt : ''}
                    disabled={disabled}
                    onChange={(event) =>
                      update(node, { config: { ...node.config, [promptKey]: event.target.value } })
                    }
                  />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {translate(
                    'agentStudio.methodLibrary.preservedStep',
                    'This step keeps its existing configuration and connections.'
                  )}
                </p>
              )}
            </li>
          )
        })}
    </ol>
  )
}
