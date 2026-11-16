import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import type {
  StudioWorkflowNodeHistoryInput,
  StudioWorkflowNodeHistoryResponse
} from '../../../../shared/studio-workflow-node-history'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../ui/sheet'
import { Button } from '../ui/button'
import { MessageRow } from '../native-chat/NativeChatMessageRow'
import { DashboardOperationTargetButton } from './DashboardOperationTargetButton'
import { workflowNodeHistoryReason } from './workflow-node-history-copy'
type Props = { request: StudioWorkflowNodeHistoryInput | null; onClose: () => void }
export function WorkflowNodeHistorySheet(props: Props): React.JSX.Element | null {
  return props.request ? (
    <WorkflowNodeHistoryContent
      key={JSON.stringify(props.request)}
      {...props}
      request={props.request}
    />
  ) : null
}
function WorkflowNodeHistoryContent({
  request,
  onClose
}: Props & { request: StudioWorkflowNodeHistoryInput }): React.JSX.Element {
  const [result, setResult] = useState<StudioWorkflowNodeHistoryResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const load = useCallback(async (): Promise<void> => {
    const read = ++generation.current
    setBusy(true)
    setError(null)
    try {
      const get = window.api?.studioDashboard?.getWorkflowNodeHistory
      if (!get) {
        throw new Error(
          translate(
            'agentStudio.cockpitOperations.historyUnsupported',
            'This provider has no supported passive history reader.'
          )
        )
      }
      const next = await get(request)
      if (read !== generation.current) {
        return
      }
      if (
        next.available &&
        (next.ticketId !== request.ticketId ||
          next.runId !== request.runId ||
          next.nodeId !== request.nodeId)
      ) {
        throw new Error(
          translate(
            'agentStudio.cockpitOperations.historySourceChanged',
            'The original session history source changed.'
          )
        )
      }
      setResult(next)
    } catch (cause) {
      if (read === generation.current) {
        setResult(null)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (read === generation.current) {
        setBusy(false)
      }
    }
  }, [request])
  useEffect(() => {
    void load()
    return () => {
      generation.current += 1
    }
  }, [load])
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent className="scrollbar-sleek w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>
            {translate('agentStudio.cockpitOperations.historyTitle', 'Original session history')}
          </SheetTitle>
          <SheetDescription>
            {translate(
              'agentStudio.cockpitOperations.historyReadOnly',
              'Original transcript, read-only.'
            )}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 p-4">
          <p className="break-all font-mono text-xs">
            {request.ticketId} · {request.runId} · {request.nodeId}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              void load()
            }}
          >
            {translate(
              'agentStudio.cockpitOperations.refreshHistory',
              'Read original history again'
            )}
          </Button>
          {busy ? (
            <p role="status">
              {translate('agentStudio.cockpitOperations.loading', 'Reading original owner…')}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {result && !result.available ? (
            <p role="status" className="text-sm text-muted-foreground">
              {workflowNodeHistoryReason(result.reason)}
            </p>
          ) : null}
          {result?.available ? (
            <>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-all font-mono text-xs">
                <dt>provider</dt>
                <dd>{result.source.binding.agent}</dd>
                <dt>sessionId</dt>
                <dd>{result.source.binding.sessionId}</dd>
                <dt>sourceSessionId</dt>
                <dd>{result.source.binding.sourceSessionId ?? '—'}</dd>
                <dt>agentInstanceId</dt>
                <dd>{result.source.binding.agentInstanceId ?? '—'}</dd>
                <dt>workspaceId</dt>
                <dd>{result.source.workspaceId}</dd>
                <dt>executionHostId</dt>
                <dd>{result.source.executionHostId}</dd>
              </dl>
              <div className="flex flex-wrap gap-2">
                <DashboardOperationTargetButton
                  target={{
                    kind: 'workflow_run',
                    ticketId: result.ticketId,
                    runId: result.runId,
                    nodeId: result.nodeId,
                    roomId: null
                  }}
                  title={result.runId}
                  onNavigated={onClose}
                >
                  {translate('agentStudio.cockpitOperations.openRun', 'Open original run')}
                </DashboardOperationTargetButton>
                <DashboardOperationTargetButton
                  target={{ kind: 'ticket', ticketId: result.ticketId, roomId: null }}
                  title={result.ticketId}
                  onNavigated={onClose}
                >
                  {translate(
                    'agentStudio.cockpitOperations.openTicket',
                    'Open original work order'
                  )}
                </DashboardOperationTargetButton>
              </div>
              <div className="space-y-4">
                {result.messages.map((message) => (
                  <MessageRow
                    key={message.id}
                    message={message}
                    expandSignal={false}
                    onScrollMessageToTop={(element) => element.scrollIntoView({ block: 'start' })}
                  />
                ))}
              </div>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}
