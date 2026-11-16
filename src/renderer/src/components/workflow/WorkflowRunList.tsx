import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import {
  formatWorkflowStatus,
  formatWorkflowUpdatedAt,
  workflowStatusVariant
} from './workflow-ui-utils'

export function WorkflowRunList({
  runs,
  selectedRunId,
  onSelect
}: {
  runs: readonly WorkflowRunRecord[]
  selectedRunId: string | null
  onSelect: (runId: string) => void
}): React.JSX.Element {
  return (
    <aside
      className="border-b p-3 lg:border-r lg:border-b-0"
      aria-label={translate('agentStudio.workflow.runList', 'Workflow run list')}
    >
      <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
        {translate('agentStudio.workflow.runs', 'Run history')}
      </h3>
      {runs.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
          {translate('agentStudio.workflow.emptyRuns', 'No Workflow runs yet')}
        </p>
      ) : (
        <div className="space-y-1">
          {runs.map((run) => {
            const selected = run.workflowRunId === selectedRunId
            return (
              <button
                key={run.workflowRunId}
                type="button"
                data-workflow-run-id={run.workflowRunId}
                onClick={() => onSelect(run.workflowRunId)}
                className={cn(
                  'w-full rounded-md border px-3 py-2 text-left transition-colors hover:bg-accent',
                  selected && 'border-ring bg-accent'
                )}
                aria-pressed={selected}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">
                    {run.definition.title}
                  </span>
                  <Badge variant={workflowStatusVariant(run.status)}>
                    {formatWorkflowStatus(run.status)}
                  </Badge>
                </div>
                <p className="mt-1 truncate text-[11px] text-muted-foreground">
                  {formatWorkflowUpdatedAt(run.updatedAt)}
                </p>
              </button>
            )
          })}
        </div>
      )}
    </aside>
  )
}
