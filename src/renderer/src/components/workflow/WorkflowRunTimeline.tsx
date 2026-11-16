import { useEffect, useRef } from 'react'
import { focusPendingElement } from '../studio-ops/studio-pending-room-focus'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type { WorkflowTopologyViewProps } from './WorkflowTopologyView'
import { toTopologyModel } from './workflow-topology-model'
import { formatWorkflowStatus } from './workflow-ui-utils'

/** A step projection of the original run, never a second execution or event store. */
export function WorkflowRunTimeline({
  definition,
  nodes,
  agentName,
  onOpenApproval,
  onReadNodeHistory,
  focusTarget
}: WorkflowTopologyViewProps): React.JSX.Element {
  const nodeElements = useRef(new Map<string, HTMLLIElement>())
  useEffect(() => {
    if (focusTarget) {
      focusPendingElement(nodeElements.current.get(focusTarget.nodeId) ?? null)
    }
  }, [focusTarget])
  const model = toTopologyModel(definition, nodes, agentName)
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  return (
    <ol className="space-y-0 px-4 py-3" aria-label={definition.title}>
      {model.nodes.map((node, index) => {
        const record = byId.get(node.id)
        return (
          <li
            key={node.id}
            ref={(element) => {
              if (element) {
                nodeElements.current.set(node.id, element)
              } else {
                nodeElements.current.delete(node.id)
              }
            }}
            tabIndex={focusTarget?.nodeId === node.id ? -1 : undefined}
            data-workflow-node-id={node.id}
            className={cn(
              'relative flex gap-4 pb-6 last:pb-0',
              focusTarget?.nodeId === node.id && 'rounded ring-1 ring-ring'
            )}
          >
            <div className="flex w-6 shrink-0 flex-col items-center" aria-hidden="true">
              <span
                className={cn(
                  'z-10 flex size-6 items-center justify-center rounded-full border bg-background text-xs',
                  node.status === 'completed' && 'bg-primary text-primary-foreground',
                  node.status === 'waiting_approval' && 'border-primary ring-2 ring-primary/20'
                )}
              >
                {index + 1}
              </span>
              {index < model.nodes.length - 1 ? (
                <span className="absolute top-6 bottom-0 w-px bg-border" />
              ) : null}
            </div>
            <div className="min-w-0 flex-1 space-y-2 rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm font-medium">{node.title}</strong>
                {onReadNodeHistory ? (
                  <Button size="sm" variant="ghost" onClick={() => onReadNodeHistory(node.id)}>
                    {translate(
                      'agentStudio.cockpitOperations.readHistory',
                      'Read original session history'
                    )}
                  </Button>
                ) : null}
                <Badge variant="secondary">
                  {record
                    ? formatWorkflowStatus(node.status)
                    : translate('agentStudio.workflowTimeline.notStarted', 'Not started')}
                </Badge>
              </div>
              {node.agentName ? (
                <p className="text-xs text-muted-foreground">{node.agentName}</p>
              ) : null}
              {record ? (
                <time className="block text-xs text-muted-foreground" dateTime={record.updatedAt}>
                  {new Date(record.updatedAt).toLocaleString()}
                </time>
              ) : null}
              {node.failureReason ? (
                <p role="status" className="text-sm text-destructive">
                  {node.failureReason}
                </p>
              ) : null}
              {node.status === 'waiting_approval' && node.approvalId ? (
                <div className="space-y-2">
                  <p className="text-sm">{node.approvalPrompt}</p>
                  {onOpenApproval ? (
                    <Button size="sm" variant="outline" onClick={onOpenApproval}>
                      {translate(
                        'agentStudio.workflowLaunch.approvalQueue',
                        'Open the original approval queue'
                      )}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
