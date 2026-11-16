import { useEffect, useRef, useState } from 'react'
import { FileSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { ArtifactPublishButton } from '@/components/artifacts/ArtifactPublishButton'
import type {
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import type { ArtifactRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import { canShareWorkflowArtifact, createWorkflowArtifactRequest } from './workflow-artifact-share'
import { resolveNodeArtifactEvidence } from './workflow-node-artifact-evidence'
import {
  availabilityLabelFor,
  revealFailure,
  revealResultMessage,
  shortIdentity
} from './workflow-artifact-presentation'

type WorkflowNodeArtifactsProps = {
  run: WorkflowRunRecord
  node: WorkflowNodeRun
  agents: readonly ManagedAgentInstance[]
}

type RevealOutcomes = ReadonlyMap<string, string>

function revealIdentity(runId: string, nodeId: string, reference: ArtifactRef): string {
  return JSON.stringify([
    runId,
    nodeId,
    reference.refId,
    reference.kind,
    reference.scope.kind,
    reference.scope.id,
    reference.uri,
    reference.mediaType,
    reference.sha256 ?? null,
    reference.byteLength ?? null
  ])
}

/**
 * Opens the artifacts a node carries itself, when no Task Bus receipt is projected for the run.
 *
 * Why this is separate from WorkflowExecutionEvidence: that surface corroborates a receipt, and a
 * native run whose receipt is not projected here otherwise showed an accepted artifact as nothing
 * at all. This renders only the node's own refs, so it appears exactly when the receipt surface has
 * nothing to show and never duplicates it.
 *
 * Why results are stored per artifact rather than as one component-wide message: locating artifact B
 * must not erase the feedback the viewer just got for artifact A, and the two can legitimately be in
 * flight at once. Each ref owns its own entry, so results accumulate independently.
 *
 * Why each artifact also carries a request sequence, on top of the node epoch: the epoch only
 * changes when the node changes, so two clicks on the SAME artifact share an epoch and whichever
 * resolves last would win — even when it was the request that started first. The sequence makes the
 * latest-issued request the only one allowed to write, so a slow earlier reply cannot overwrite a
 * newer result. It is per artifact, so a request for B never cancels a concurrent request for A.
 *
 * Why the node epoch is still needed: when the node identity changes, no reply from the previous
 * node may be restored, even if the viewer navigates back to a node with the same refId.
 */
export function WorkflowNodeArtifacts({
  run,
  node,
  agents
}: WorkflowNodeArtifactsProps): React.JSX.Element | null {
  const [outcomes, setOutcomes] = useState<RevealOutcomes>(() => new Map())
  const artifacts = resolveNodeArtifactEvidence({ node, run, agents })
  const artifactKeys = artifacts.map(({ reference }) =>
    revealIdentity(run.workflowRunId, node.nodeId, reference)
  )

  const nodeKey = JSON.stringify([run.workflowRunId, node.nodeId, node.updatedAt])
  const epoch = useRef(0)
  const requestSequence = useRef(new Map<string, number>())
  const activeKeys = useRef(new Set<string>())
  useEffect(() => {
    epoch.current += 1
    requestSequence.current = new Map()
    setOutcomes(new Map())
    return () => {
      epoch.current += 1
    }
  }, [nodeKey])
  useEffect(() => {
    const nextKeys = new Set(artifactKeys)
    const removed = [...activeKeys.current].filter((key) => !nextKeys.has(key))
    activeKeys.current = nextKeys
    if (!removed.length) {
      return
    }
    // Keep counters monotonic so removing and restoring a reference cannot revive an old request.
    for (const key of removed) {
      requestSequence.current.set(key, (requestSequence.current.get(key) ?? 0) + 1)
    }
    setOutcomes((current) => new Map([...current].filter(([key]) => nextKeys.has(key))))
  }, [artifactKeys])

  if (!artifacts.length) {
    return null
  }

  const reveal = async (reference: ArtifactRef, localPath: string): Promise<void> => {
    const key = revealIdentity(run.workflowRunId, node.nodeId, reference)
    const startedEpoch = epoch.current
    const sequence = (requestSequence.current.get(key) ?? 0) + 1
    requestSequence.current.set(key, sequence)
    let message: string
    try {
      const result = await window.api.shell.openInFileManager(localPath)
      message = result.ok ? revealResultMessage('opened') : revealFailure(result.reason)
    } catch {
      // The IPC may reject outright (handler threw, channel torn down). A rejected promise is a
      // failure to locate just as much as { ok: false } is, and must not leave the viewer with no
      // feedback at all.
      message = revealFailure('launch-failed')
    }
    // Drop the reply if the node changed, or if a later request for this same artifact superseded
    // it. Both are checked at write time, not only at render time.
    if (epoch.current !== startedEpoch) {
      return
    }
    if (!activeKeys.current.has(key) || requestSequence.current.get(key) !== sequence) {
      return
    }
    setOutcomes((current) => new Map(current).set(key, message))
  }

  return (
    <div className="mt-3 space-y-1 text-[11px]" data-workflow-node-artifacts>
      {artifacts.map(({ reference, availability, localPath }) => {
        const key = revealIdentity(run.workflowRunId, node.nodeId, reference)
        const message = outcomes.get(key)
        return (
          <div key={key} className="flex flex-wrap items-center gap-2">
            <span>{translate('agentStudio.workflow.artifactReference', 'Artifact')}</span>
            <code>{shortIdentity(reference.refId)}</code>
            <span>
              {translate('agentStudio.workflow.sha256', 'SHA-256')}{' '}
              {shortIdentity(reference.sha256)}
            </span>
            {availability === 'available' && localPath ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void reveal(reference, localPath)
                  }}
                >
                  <FileSearch />
                  {translate('agentStudio.workflow.revealArtifact', 'Show artifact')}
                </Button>
                {canShareWorkflowArtifact(reference) ? (
                  <ArtifactPublishButton
                    sourceKey={reference.refId}
                    className="size-8"
                    createRequest={() => createWorkflowArtifactRequest(reference, localPath)}
                  />
                ) : null}
              </>
            ) : (
              <span className="text-muted-foreground">{availabilityLabelFor(availability)}</span>
            )}
            {message ? <span className="text-muted-foreground">{message}</span> : null}
          </div>
        )
      })}
    </div>
  )
}
