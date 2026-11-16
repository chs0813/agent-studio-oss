import { Bot, FileSearch, FolderOpen, Loader2, MessageSquareText } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ArtifactPublishButton } from '@/components/artifacts/ArtifactPublishButton'
import { translate } from '@/i18n/i18n'
import CommentMarkdown from '@/components/sidebar/CommentMarkdown'
import type { TaskBusReadModel } from '../../../../shared/agent-studio/task-bus-types'
import type { ResultRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowNodeRun } from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import {
  focusExistingWorkflowAgent,
  focusExistingWorkflowWorkspace
} from './workflow-evidence-navigation'
import { resolveWorkflowRunEvidence } from './workflow-run-evidence'
import {
  canReadWorkflowProviderResult,
  readWorkflowProviderResult
} from './workflow-provider-result-read'
import { canShareWorkflowArtifact, createWorkflowArtifactRequest } from './workflow-artifact-share'
import {
  availabilityLabelFor as availabilityLabel,
  navigationFailure,
  revealFailure,
  shortIdentity
} from './workflow-artifact-presentation'

type WorkflowExecutionEvidenceProps = {
  node: WorkflowNodeRun
  receipt: TaskBusReadModel
  agents: readonly ManagedAgentInstance[]
}

function providerResultFailure(reason: string): string {
  if (reason === 'identity_changed') {
    return translate(
      'agentStudio.workflow.providerResultIdentityChanged',
      'The Agent was rebound; old session content was not displayed'
    )
  }
  if (reason === 'message_not_found') {
    return translate(
      'agentStudio.workflow.providerResultNotFound',
      'The original message was not found in the 1,000 most recent persisted records'
    )
  }
  return translate('agentStudio.workflow.providerResultReadFailed', 'Unable to read raw result')
}

function WorkflowProviderResultButton({
  reference,
  agent
}: {
  reference: Extract<ResultRef, { kind: 'provider_message' }>
  agent: ManagedAgentInstance
}): React.JSX.Element {
  const [loading, setLoading] = useState(false)
  const [resultText, setResultText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  return (
    <div className="basis-full space-y-1">
      <Button
        size="sm"
        variant="outline"
        disabled={loading}
        onClick={() => {
          if (resultText !== null) {
            setResultText(null)
            return
          }
          setLoading(true)
          setError(null)
          void readWorkflowProviderResult(reference, agent).then((result) => {
            setLoading(false)
            if (result.ok) {
              setResultText(result.text)
            } else {
              setError(providerResultFailure(result.reason))
            }
          })
        }}
      >
        {loading ? <Loader2 className="animate-spin" /> : <MessageSquareText />}
        {resultText !== null
          ? translate('agentStudio.workflow.hideProviderResult', 'Collapse raw result')
          : translate('agentStudio.workflow.viewProviderResult', 'View raw result')}
      </Button>
      {resultText !== null ? (
        <div className="rounded-md border bg-background px-3 py-2">
          {resultText ? (
            <CommentMarkdown content={resultText} />
          ) : (
            <p className="text-muted-foreground">
              {translate(
                'agentStudio.workflow.providerResultNoText',
                'The original message exists, but it has no text content safe to preview'
              )}
            </p>
          )}
        </div>
      ) : null}
      {error ? (
        <p className="text-muted-foreground" role="status">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function WorkflowExecutionEvidence({
  node,
  receipt,
  agents
}: WorkflowExecutionEvidenceProps): React.JSX.Element {
  const [navigationMessage, setNavigationMessage] = useState<string | null>(null)
  const evidence = useMemo(
    () => resolveWorkflowRunEvidence({ node, receipt, agents }),
    [agents, node, receipt]
  )

  return (
    <div className="mt-3 space-y-2 rounded-md bg-muted/30 p-2" data-workflow-evidence>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-medium">
          {translate('agentStudio.workflow.executionEvidence', 'Execution evidence')}
        </span>
        <span>
          {translate('agentStudio.workflow.agent', 'Agent')}：
          {evidence.agent?.displayName ?? receipt.targetAgentId}
        </span>
        <span>
          {translate('agentStudio.workflow.workspace', 'Workspace')}：{receipt.workspaceId}
        </span>
        <span>
          {translate('agentStudio.workflow.sessionReference', 'Session')}：
          {shortIdentity(receipt.execution?.nativeSessionRef)}
        </span>
        <span>
          {translate('agentStudio.workflow.turnReference', 'Turn')}：
          {shortIdentity(receipt.execution?.nativeTurnRef)}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {evidence.agent &&
        evidence.agentAvailability === 'available' &&
        evidence.executionSession ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void focusExistingWorkflowAgent(evidence.agent!, evidence.executionSession!).then(
                (result) => {
                  setNavigationMessage(
                    result.ok
                      ? translate(
                          'agentStudio.workflow.agentFocused',
                          'Located the existing Agent session'
                        )
                      : navigationFailure(result.reason)
                  )
                }
              )
            }}
          >
            <Bot />
            {translate(
              'agentStudio.workflow.openExecutionSession',
              'Locate this execution session'
            )}
          </Button>
        ) : (
          <span className="text-muted-foreground">
            {evidence.agentAvailability === 'available'
              ? translate(
                  'agentStudio.workflow.executionSessionUnverified',
                  'A verifiable mapping for this execution session is missing'
                )
              : availabilityLabel(evidence.agentAvailability)}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const result = focusExistingWorkflowWorkspace(receipt.workspaceId)
            setNavigationMessage(
              result.ok
                ? translate('agentStudio.workflow.workspaceFocused', 'Returned to target workspace')
                : navigationFailure(result.reason)
            )
          }}
        >
          <FolderOpen />
          {translate('agentStudio.workflow.openWorkspace', 'Return to workspace')}
        </Button>
      </div>
      {evidence.results.length ? (
        <div className="space-y-1 text-[11px]">
          {evidence.results.map(({ reference, availability }) => (
            <div key={reference.refId} className="flex flex-wrap items-center gap-2">
              <span>
                {translate('agentStudio.workflow.resultReference', 'Result')} · {reference.kind}
              </span>
              <code>{shortIdentity(reference.refId)}</code>
              <span>{availabilityLabel(availability)}</span>
              {availability === 'available' &&
              reference.kind === 'provider_message' &&
              evidence.agent &&
              canReadWorkflowProviderResult(reference) ? (
                <WorkflowProviderResultButton
                  key={`${reference.refId}:${reference.ownerAgentId}:${reference.provider}:${reference.sessionId}:${reference.messageId}`}
                  reference={reference}
                  agent={evidence.agent}
                />
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {translate(
            'agentStudio.workflow.noResultRef',
            'No ResultRef; only the execution terminal state can be confirmed.'
          )}
        </p>
      )}
      {evidence.artifacts.length ? (
        <div className="space-y-1 text-[11px]">
          {evidence.artifacts.map(({ reference, availability, localPath }) => (
            <div key={reference.refId} className="flex flex-wrap items-center gap-2">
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
                      void window.api.shell.openInFileManager(localPath).then((result) => {
                        setNavigationMessage(
                          result.ok
                            ? translate(
                                'agentStudio.workflow.artifactRevealed',
                                'Artifact shown in file manager'
                              )
                            : revealFailure(result.reason)
                        )
                      })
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
                <span className="text-muted-foreground">{availabilityLabel(availability)}</span>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {navigationMessage ? (
        <p className="text-[11px] text-muted-foreground" role="status">
          {navigationMessage}
        </p>
      ) : null}
    </div>
  )
}
