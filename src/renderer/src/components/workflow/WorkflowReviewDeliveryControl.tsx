import { useEffect, useRef, useState } from 'react'
import { Eye, FileCheck2, FileSearch, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { fileUriToFilesystemPath } from '../../../../shared/file-uri-path'
import type { WorkflowReviewDeliveryView } from '../../../../shared/agent-studio/workflow-review-delivery-view'
import type { WorkflowReviewAcceptedArtifactRead } from '../../../../shared/agent-studio/workflow-review-accepted-artifact-read'
import {
  acceptedArtifactReadFailure,
  revealFailure,
  revealResultMessage,
  shortIdentity
} from './workflow-artifact-presentation'

type WorkflowReviewDeliveryControlProps = {
  /** The Room whose delivered review contract to surface, when rendering inside a Room. */
  roomId?: string
  /** The run whose delivered review contract to surface, when rendering inside Workflow detail. */
  workflowRunId?: string
}

/**
 * Read-only surface for the *accepted* version of a delivered review contract.
 *
 * Why this reads the delivery projection and not the node's artifactRefs: the node surface shows the
 * artifacts a node carries, which is not the same claim as "this is the version that was accepted and
 * delivered". Only main knows which ref a delivery bound, so the version shown here is the one main
 * resolved, and its sha256 is the accepted draft's own hash — never re-derived in the renderer.
 *
 * Why it resolves through listReviewDeliveries rather than a per-surface channel: Room and Workflow
 * both ask the same question ("what did this Room/run deliver?") and must show the same version, so
 * they share one projection channel; a per-surface lookup would let the two disagree.
 *
 * Why there is no button when the view carries no artifact: a delivered contract whose accepted ref
 * did not resolve to a file has no version to open, and offering a control that can only fail would
 * imply a locatable artifact exists. The absence is stated instead of a dead button.
 */
export function WorkflowReviewDeliveryControl({
  roomId,
  workflowRunId
}: WorkflowReviewDeliveryControlProps): React.JSX.Element | null {
  const [view, setView] = useState<WorkflowReviewDeliveryView | null>(null)
  const [resolved, setResolved] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [content, setContent] = useState<WorkflowReviewAcceptedArtifactRead | null>(null)
  const [contentPending, setContentPending] = useState(false)
  const epoch = useRef(0)
  const contentRequest = useRef(0)
  const revealRequest = useRef(0)
  const key = JSON.stringify([roomId ?? null, workflowRunId ?? null])

  useEffect(() => {
    epoch.current += 1
    const started = epoch.current
    setView(null)
    setResolved(false)
    setMessage(null)
    setContent(null)
    const api = window.api?.workflow
    if (!api?.listReviewDeliveries) {
      setResolved(true)
      return
    }
    void api
      .listReviewDeliveries()
      .then((views) => {
        if (epoch.current !== started) {
          return
        }
        const match = views.find((candidate) =>
          roomId !== undefined
            ? candidate.roomId === roomId
            : candidate.workflowRunId === workflowRunId
        )
        setView(match ?? null)
        setResolved(true)
      })
      .catch(() => {
        if (epoch.current !== started) {
          return
        }
        setResolved(true)
      })
    return () => {
      epoch.current += 1
    }
  }, [key, roomId, workflowRunId])

  if (!resolved || !view) {
    return null
  }

  const artifact = view.acceptedArtifact
  const rejectedView = WorkflowReviewDeliveryStatus(view)

  const viewContent = async (): Promise<void> => {
    if (!view) {
      return
    }
    const started = epoch.current
    const request = ++contentRequest.current
    const current = () => epoch.current === started && contentRequest.current === request
    setContent(null)
    setContentPending(true)
    try {
      const result = await window.api.workflow.readReviewDeliveryArtifact({
        contractId: view.contractId
      })
      if (current()) {
        const matches =
          !result.ok ||
          (artifact?.kind === 'studio_file' &&
            result.refId === artifact.refId &&
            result.uri === artifact.uri &&
            result.sha256 === artifact.sha256)
        setContent(matches ? result : { ok: false, reason: 'artifact_drifted' })
      }
    } catch {
      if (current()) {
        setContent({ ok: false, reason: 'read_failed' })
      }
    } finally {
      if (current()) {
        setContentPending(false)
      }
    }
  }

  const reveal = async (uri: string): Promise<void> => {
    const started = epoch.current
    const request = ++revealRequest.current
    const current = () => epoch.current === started && revealRequest.current === request
    const path = localPathForUri(uri)
    if (!path) {
      setMessage(revealFailure('not-absolute'))
      return
    }
    try {
      const result = await window.api.shell.openInFileManager(path)
      if (current()) {
        setMessage(result.ok ? revealResultMessage('opened') : revealFailure(result.reason))
      }
    } catch {
      if (current()) {
        setMessage(revealFailure('launch-failed'))
      }
    }
  }

  return (
    <div
      className="mt-3 space-y-1 text-[11px]"
      data-review-delivery-control
      data-review-delivery-status={view.status}
    >
      <div className="flex items-center gap-1.5 font-medium">
        <FileCheck2 className="size-3.5" />
        {translate('agentStudio.workflow.deliveredVersion', 'Accepted delivered version')}
      </div>
      {rejectedView}
      <div className="flex flex-wrap items-center gap-2">
        <span>{translate('agentStudio.workflow.sha256', 'SHA-256')}</span>
        <code
          data-review-delivery-sha256
          data-review-delivery-sha256-value={artifact?.sha256 ?? ''}
        >
          {shortIdentity(artifact?.sha256)}
        </code>
        <span className="text-muted-foreground">{shortIdentity(view.deliveryRefId)}</span>
        {artifact && artifact.kind === 'studio_file' && artifact.sha256 ? (
          <>
            <Button size="sm" variant="outline" onClick={() => void reveal(artifact.uri)}>
              <FileSearch />
              {translate('agentStudio.workflow.revealArtifact', 'Show artifact')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void viewContent()}
              disabled={contentPending}
              data-review-delivery-view
            >
              {contentPending ? <Loader2 className="animate-spin" /> : <Eye />}
              {translate('agentStudio.workflow.viewArtifact', 'View content')}
            </Button>
          </>
        ) : (
          <span className="text-muted-foreground">
            {translate(
              'agentStudio.workflow.deliveredNoArtifact',
              'No file artifact was recorded for the accepted version'
            )}
          </span>
        )}
        {message ? <span className="text-muted-foreground">{message}</span> : null}
      </div>
      {content ? (
        content.ok ? (
          <div data-review-delivery-content className="mt-1 rounded-md border bg-muted/20 p-2">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-muted-foreground">
              <span>
                {translate('agentStudio.workflow.viewedVersion', 'Viewing accepted version')}
              </span>
              <code>{shortIdentity(content.sha256)}</code>
              <span>{content.mediaType}</span>
              <span>{content.byteLength} B</span>
            </div>
            <pre
              data-review-delivery-content-body
              className="scrollbar-sleek max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-[11px]"
            >
              {content.content}
            </pre>
          </div>
        ) : (
          <p
            data-review-delivery-content-refused
            data-review-delivery-refusal-reason={content.reason}
            className="mt-1 text-muted-foreground"
          >
            {acceptedArtifactReadFailure(content.reason)}
          </p>
        )
      ) : null}
    </div>
  )
}

function WorkflowReviewDeliveryStatus(view: WorkflowReviewDeliveryView): React.JSX.Element | null {
  if (view.status === 'delivered' && view.deliveryRefId) {
    return null
  }
  return (
    <p className="text-muted-foreground">
      {view.status === 'accepted'
        ? translate('agentStudio.workflow.deliveredPending', 'Accepted, delivery not yet recorded')
        : translate(
            'agentStudio.workflow.deliveryIncomplete',
            'Delivery record is incomplete; no version can be certified'
          )}
    </p>
  )
}

/** Converts a recorded file: URI to a local path without inventing one it cannot read. */
function localPathForUri(uri: string): string | null {
  try {
    return fileUriToFilesystemPath(new URL(uri))
  } catch {
    return null
  }
}
