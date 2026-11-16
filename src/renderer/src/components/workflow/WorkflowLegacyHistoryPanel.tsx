import type { StudioWorkflowNodeHistoryInput } from '../../../../shared/studio-workflow-node-history'
import { WorkflowNodeHistorySheet } from '../studio-ops/WorkflowNodeHistorySheet'
import { WorkflowRunSourceLinks } from './WorkflowRunSourceLinks'
import { useWorkflowTicketBinding } from './use-workflow-ticket-binding'
import { openWorkflowApprovalQueue } from './workflow-approval-navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, GitFork, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import WorkflowTopologyView from './WorkflowTopologyView'
import { WorkflowRunTimeline } from './WorkflowRunTimeline'
import { WorkflowContextDetails } from './WorkflowContextDetails'
import { WorkflowRunList } from './WorkflowRunList'
import { EMPTY_TASK_BUS, type WorkflowPanelState } from './workflow-panel-state'
import { useWorkflowExecutionDetail } from './use-workflow-execution-detail'
import { useWorkflowCancellation } from './use-workflow-cancellation'
import { BusinessDetailsButton } from '@/app-shell/business-details-slot'
import { WorkflowRetainedDefinition } from './WorkflowRetainedDefinition'
import { useAppStore } from '@/store'

/** Retained runs use their original owner; no create, publish or start path. */
export function WorkflowLegacyHistoryPanel({
  presentation = 'graph'
}: { presentation?: 'graph' | 'timeline' } = {}): React.JSX.Element {
  const pendingWorkflowRunId = useAppStore((state) => state.pendingWorkflowRunId)
  const [nodeHistory, setNodeHistory] = useState<StudioWorkflowNodeHistoryInput | null>(null)
  const pendingWorkflowNodeId = useAppStore((state) => state.pendingWorkflowNodeId)
  const [focusTarget, setFocusTarget] = useState<{ runId: string; nodeId: string } | null>(null)
  const clearPendingWorkflowRunId = useAppStore((state) => state.clearPendingWorkflowRunId)
  const [panel, setPanel] = useState<WorkflowPanelState>({ status: 'loading' })
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [linkedRunMissing, setLinkedRunMissing] = useState(false)
  const selectedRunIdRef = useRef<string | null>(null)
  /** Which workflow the left pane has selected, or null for "all of them". */
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null)

  /**
   * The runs the right pane shows: all of them, or only the selected workflow's.
   *
   * Why the selection lives here rather than in the list: the run that the detail and the canvas
   * follow has to be one of the visible runs, or selecting a workflow would leave the right pane
   * describing a run the reader can no longer see.
   */
  const visibleRuns = useMemo(() => {
    if (panel.status !== 'ready') {
      return []
    }
    if (selectedWorkflowId === null) {
      return panel.runs
    }
    return panel.runs.filter((run) => run.definition.workflowId === selectedWorkflowId)
  }, [panel, selectedWorkflowId])

  // Why the selected run is re-derived from the visible set: switching workflow must move the
  // detail and the canvas onto one of that workflow's runs, and a run that has since disappeared
  // must fall forward rather than leave the pane describing nothing.
  useEffect(() => {
    if (panel.status !== 'ready') {
      return
    }
    if (pendingWorkflowRunId) {
      const target = panel.runs.find((run) => run.workflowRunId === pendingWorkflowRunId)
      if (target) {
        setFocusTarget(
          pendingWorkflowNodeId &&
            target.definition.nodes.some((node) => node.id === pendingWorkflowNodeId)
            ? { runId: target.workflowRunId, nodeId: pendingWorkflowNodeId }
            : null
        )
        setLinkedRunMissing(false)
        selectedRunIdRef.current = target.workflowRunId
        setSelectedWorkflowId(target.definition.workflowId)
        setSelectedRunId(target.workflowRunId)
      } else {
        setFocusTarget(null)
        setLinkedRunMissing(true)
      }
      clearPendingWorkflowRunId()
      return
    }
    const current = selectedRunIdRef.current
    const next = visibleRuns.some((run) => run.workflowRunId === current)
      ? current
      : (visibleRuns[0]?.workflowRunId ?? null)
    selectedRunIdRef.current = next
    setSelectedRunId(next)
  }, [clearPendingWorkflowRunId, panel, pendingWorkflowRunId, pendingWorkflowNodeId, visibleRuns])

  const load = useCallback(async () => {
    const taskBusApi = window.api?.taskBus
    const workflowApi = window.api?.workflow
    const managedAgentsApi = window.api?.managedAgents
    if (!taskBusApi?.list || !workflowApi?.list || !managedAgentsApi?.list) {
      setPanel({
        status: 'error',
        message: translate('agentStudio.workflow.unavailable', 'Studio Workflow is unavailable')
      })
      return
    }

    setPanel((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    try {
      const [taskBus, agents, runs, definitions] = await Promise.all([
        taskBusApi.list(),
        managedAgentsApi.list(),
        workflowApi.list(),
        workflowApi.listV2()
      ])
      const orderedRuns = [...runs].sort(
        (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
      )
      setPanel({ status: 'ready', taskBus, agents, runs: orderedRuns, definitions })
    } catch (error) {
      setPanel({
        status: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }, [])

  useEffect(() => void load(), [load])

  const selectedRun = visibleRuns.find((run) => run.workflowRunId === selectedRunId) ?? null
  const approval = useWorkflowTicketBinding(selectedRun)
  const approvalRoomId = approval.kind === 'ticket' ? approval.ticket?.dispatch?.roomId : undefined
  const openApproval = approvalRoomId ? () => openWorkflowApprovalQueue(approvalRoomId) : undefined
  const historyTicket = approval.kind === 'ticket' ? approval.ticket : null
  const readNodeHistory = (nodeId: string): void => {
    if (historyTicket && selectedRun) {
      setNodeHistory({ ticketId: historyTicket.ticketId, runId: selectedRun.workflowRunId, nodeId })
    }
  }
  const RunView =
    presentation === 'timeline' ||
    approval.kind === 'ticket' ||
    focusTarget?.runId === selectedRunId
      ? WorkflowRunTimeline
      : WorkflowTopologyView
  const executionDetail = useWorkflowExecutionDetail(selectedRunId, selectedRun?.updatedAt)
  const runIsAdvancing = selectedRun?.status === 'queued' || selectedRun?.status === 'running'
  useEffect(() => {
    if (!runIsAdvancing) {
      return
    }
    let active = true
    let timer = window.setTimeout(async function refreshRun() {
      await load()
      if (active) {
        timer = window.setTimeout(refreshRun, 2_000)
      }
    }, 2_000)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [load, runIsAdvancing])
  const taskByRunId = useMemo(() => {
    const entries = panel.status === 'ready' ? panel.taskBus.tasks : EMPTY_TASK_BUS.tasks
    return new Map(entries.map((task) => [task.runId, task] as const))
  }, [panel])
  const { cancelRun, cancellationPending } = useWorkflowCancellation({
    selectedRun: selectedRun ?? null,
    load
  })

  return (
    <main
      className="scrollbar-sleek flex h-full min-h-0 flex-col overflow-y-auto lg:overflow-hidden"
      data-testid="workflow-legacy-history"
    >
      <section
        className="mx-4 my-3 rounded-lg border bg-card text-card-foreground lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"
        data-workflow-panel
        aria-busy={panel.status === 'loading'}
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <GitFork className="size-4" />
              <h2 className="text-sm font-semibold">
                {translate('agentStudio.navigation.methods', '方法库')}
              </h2>
            </div>
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.workflow.nativeHistoryNotice',
                'Run records retain their original execution state. Decisions use the original work order approval queue.'
              )}
            </p>
          </div>
          <BusinessDetailsButton>
            {translate('agentStudio.workflow.details', 'Run details')}
          </BusinessDetailsButton>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void load()}
            aria-label={translate('agentStudio.workflow.refresh', 'Refresh Workflow')}
          >
            <RefreshCw className={cn('size-4', panel.status === 'loading' && 'animate-spin')} />
          </Button>
        </header>
        {actionError ? (
          <p role="alert" className="px-4 py-2 text-xs text-destructive">
            {actionError}
          </p>
        ) : null}
        {linkedRunMissing ? (
          <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
            {translate(
              'agentStudio.workflow.linkedRunUnavailable',
              '关联的工作流运行未找到，请刷新列表。'
            )}
          </p>
        ) : null}

        {panel.status === 'loading' ? (
          <div className="space-y-2 p-4" data-workflow-loading role="status" aria-live="polite">
            <div className="h-8 animate-pulse rounded bg-muted" />
            <div className="h-24 animate-pulse rounded bg-muted" />
          </div>
        ) : panel.status === 'error' ? (
          <div
            className="flex items-center gap-2 p-4 text-sm text-destructive"
            role="alert"
            aria-live="assertive"
          >
            <CircleAlert className="size-4" />
            {translate('agentStudio.workflow.loadError', 'Failed to load Workflow:')}
            {panel.message}
          </div>
        ) : (
          <div className="grid min-h-0 grid-cols-1 lg:flex-1 lg:overflow-hidden lg:grid-cols-[minmax(220px,0.8fr)_minmax(320px,1.2fr)]">
            <div className="flex min-h-0 flex-col lg:overflow-hidden">
              <div className="space-y-2 p-3">
                <Button variant="ghost" onClick={() => setSelectedWorkflowId(null)}>
                  {translate('agentStudio.n8nWorkflow.all', 'All workflows')}
                </Button>
                {panel.definitions.map((definition) => (
                  <button
                    type="button"
                    className="block w-full rounded-md border p-2 text-left text-sm hover:bg-accent"
                    key={definition.workflowId}
                    aria-pressed={selectedWorkflowId === definition.workflowId}
                    onClick={() => setSelectedWorkflowId(definition.workflowId)}
                  >
                    {definition.title}
                  </button>
                ))}
              </div>

              <div className="scrollbar-sleek min-h-0 shrink-0 border-t lg:max-h-[40%] lg:overflow-y-auto">
                <WorkflowRunList
                  runs={visibleRuns}
                  selectedRunId={selectedRunId}
                  onSelect={(runId) => {
                    setLinkedRunMissing(false)
                    setFocusTarget(null)
                    selectedRunIdRef.current = runId
                    setSelectedRunId(runId)
                  }}
                />
              </div>
            </div>

            <div className="scrollbar-sleek min-h-0 min-w-0 space-y-5 p-4 lg:overflow-y-auto">
              <WorkflowRetainedDefinition
                key={selectedWorkflowId ?? 'none'}
                workflowId={selectedWorkflowId}
                publishedVersions={
                  panel.definitions.find(
                    (definition) => definition.workflowId === selectedWorkflowId
                  )?.publishedVersions ?? []
                }
              />
              {selectedRun &&
              approval.kind !== 'legacy' &&
              selectedRun.nodes.some((node) => node.status === 'waiting_approval') ? (
                <div className="space-y-2 border-b p-3">
                  <p role="status" className="text-sm text-muted-foreground">
                    {approval.kind === 'ticket'
                      ? translate(
                          'agentStudio.workflowLaunch.approvalOwner',
                          'This work order is approved by WP16 in its original Room. Timeline controls do not approve it.'
                        )
                      : translate(
                          'agentStudio.workflowLaunch.approvalUnverified',
                          'The approval source is not confirmed. Raw timeline decisions are disabled.'
                        )}
                  </p>
                  {openApproval ? (
                    <Button variant="outline" size="sm" onClick={openApproval}>
                      {translate(
                        'agentStudio.workflowLaunch.approvalQueue',
                        'Open the original approval queue'
                      )}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {selectedRun ? (
                <>
                  {historyTicket ? <WorkflowRunSourceLinks ticket={historyTicket} /> : null}
                  <RunView
                    onReadNodeHistory={historyTicket ? readNodeHistory : undefined}
                    focusTarget={
                      focusTarget && focusTarget.runId === selectedRun?.workflowRunId
                        ? focusTarget
                        : undefined
                    }
                    definition={selectedRun.definition}
                    nodes={selectedRun.nodes}
                    agentName={(agentId) =>
                      panel.status === 'ready'
                        ? panel.agents.find((agent) => agent.id === agentId)?.displayName
                        : undefined
                    }

                    onOpenApproval={openApproval}
                  />
                </>
              ) : null}

              <WorkflowContextDetails
                run={selectedRun ?? null}
                executionDetail={executionDetail}
                taskByRunId={taskByRunId}
                agents={panel.agents}

                cancellationPending={cancellationPending}

                onOpenApproval={openApproval}

                onCancel={() => {
                  setActionError(null)
                  void cancelRun().then(setActionError)
                }}
              />
            </div>
          </div>
        )}
      </section>
      <WorkflowNodeHistorySheet request={nodeHistory} onClose={() => setNodeHistory(null)} />
    </main>
  )
}
