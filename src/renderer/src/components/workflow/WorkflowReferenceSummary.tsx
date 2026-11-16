import { Badge } from '@/components/ui/badge'
import { translate } from '@/i18n/i18n'
import type {
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import { buildWorkflowReferenceGraph } from '../../../../shared/agent-studio/workflow-reference-graph'

type WorkflowReferenceSummaryProps = Readonly<{
  run: Pick<WorkflowRunRecord, 'definition' | 'nodes'>
  node: WorkflowNodeRun
}>

export function WorkflowReferenceSummary({
  run,
  node
}: WorkflowReferenceSummaryProps): React.JSX.Element {
  const graph = buildWorkflowReferenceGraph(run)
  const counts = graph.countsByNodeId.get(node.nodeId) ?? { result: 0, artifact: 0, value: 0 }
  const incoming = graph.edges.filter((edge) => edge.toNodeId === node.nodeId)
  const outgoing = graph.edges.filter((edge) => edge.fromNodeId === node.nodeId)
  const hasReferences = counts.result + counts.artifact + counts.value > 0

  return (
    <section
      className="mt-3 rounded-md border bg-background/60 p-2"
      data-workflow-reference-summary
    >
      <p className="text-[11px] font-medium">
        {translate('agentStudio.workflow.referenceSummary', 'Data handoff')}
      </p>
      <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
        <Badge variant="outline">
          {translate('agentStudio.workflow.resultReferenceCount', 'Results')}: {counts.result}
        </Badge>
        <Badge variant="outline">
          {translate('agentStudio.workflow.artifactReferenceCount', 'Artifacts')}: {counts.artifact}
        </Badge>
        <Badge variant="outline">
          {translate('agentStudio.workflow.valueReferenceCount', 'Values')}: {counts.value}
        </Badge>
      </div>
      {incoming.length > 0 ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {translate('agentStudio.workflow.upstreamReferences', 'Consumes explicit outputs from')}:{' '}
          {incoming.map((edge) => `${edge.fromNodeId} (${edge.bindingPath})`).join(', ')}
        </p>
      ) : null}
      {outgoing.length > 0 ? (
        <p className="mt-1 text-[11px] text-muted-foreground">
          {translate('agentStudio.workflow.downstreamReferences', 'Feeds explicit outputs to')}:{' '}
          {outgoing.map((edge) => `${edge.toNodeId} (${edge.bindingPath})`).join(', ')}
        </p>
      ) : null}
      {!hasReferences && incoming.length === 0 && outgoing.length === 0 ? (
        <p className="mt-1 text-[11px] text-muted-foreground">
          {translate(
            'agentStudio.workflow.referenceUnknown',
            'No persisted reference edge is available; downstream use is not inferred.'
          )}
        </p>
      ) : null}
    </section>
  )
}
