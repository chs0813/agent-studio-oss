import { translate } from '@/i18n/i18n'
import type { ShellOpenLocalPathFailureReason } from '../../../../shared/shell-open-types'
import type { WorkflowReviewAcceptedArtifactRead } from '../../../../shared/agent-studio/workflow-review-accepted-artifact-read'
import type { WorkflowEvidenceAvailability } from './workflow-run-evidence'

/** Shortens a ref id or hash for display without hiding which identity it is. */
export function shortIdentity(value: string | undefined): string {
  if (!value) {
    return '—'
  }
  return value.length <= 20 ? value : `${value.slice(0, 10)}…${value.slice(-8)}`
}

/** The human label for why an evidence reference is or is not openable. */
export function availabilityLabelFor(availability: WorkflowEvidenceAvailability): string {
  const labels: Record<WorkflowEvidenceAvailability, string> = {
    available: translate('agentStudio.workflow.evidenceAvailable', 'Locatable'),
    missing_agent: translate(
      'agentStudio.workflow.evidenceAgentMissing',
      'Responsible Agent deleted'
    ),
    identity_mismatch: translate(
      'agentStudio.workflow.evidenceIdentityMismatch',
      'Identity mismatch'
    ),
    scope_mismatch: translate('agentStudio.workflow.evidenceScopeMismatch', 'Task scope mismatch'),
    not_consumed: translate(
      'agentStudio.workflow.evidenceNotConsumed',
      'Workflow did not consume this reference'
    ),
    unsupported: translate(
      'agentStudio.workflow.evidenceUnsupported',
      'Unsupported by the current entry point'
    ),
    outside_workspace: translate(
      'agentStudio.workflow.evidenceOutsideWorkspace',
      'Outside trusted workspace'
    )
  }
  return labels[availability]
}

/**
 * Maps a failed in-app navigation (focusing a session or workspace) to the reason a viewer sees.
 *
 * These reasons come from the navigation helpers, not from the shell, and each points at a different
 * thing to check: a deleted workspace, an archived or exited session, or a session whose identity no
 * longer matches the recorded one.
 */
export function navigationFailure(reason: string): string {
  switch (reason) {
    case 'workspace_unavailable':
      return translate(
        'agentStudio.workflow.workspaceUnreachable',
        'Target workspace was deleted or is currently unreachable'
      )
    case 'session_not_open':
    case 'session_not_live':
      return translate(
        'agentStudio.workflow.sessionUnreachable',
        'Target session is archived, exited, or currently unreachable'
      )
    case 'session_changed':
      return translate(
        'agentStudio.workflow.sessionChanged',
        'Target session no longer matches the recorded identity'
      )
    case 'session_identity_mismatch':
      return translate(
        'agentStudio.workflow.sessionIdentityMismatch',
        'Target session identity no longer matches this run'
      )
    default:
      return translate(
        'agentStudio.workflow.navigationFailed',
        'Unable to open target; fallback navigation not performed'
      )
  }
}

/**
 * Maps a failed reveal-through-the-shell to the reason a viewer sees.
 *
 * Why this is separate from navigationFailure: the shell reports its own four reasons, and they do
 * not overlap the in-app navigation reasons. A remote runtime in particular must not read as a
 * failed local locate — collapsing the two vocabularies would tell the viewer to fix the wrong
 * thing.
 */
export function revealFailure(reason: ShellOpenLocalPathFailureReason): string {
  switch (reason) {
    case 'not-absolute':
      return translate(
        'agentStudio.workflow.pathNotAbsolute',
        'Recorded artifact path is not absolute; it cannot be located'
      )
    case 'not-found':
      return translate(
        'agentStudio.workflow.artifactMissing',
        'Artifact was deleted or is currently unreachable'
      )
    case 'remote-runtime-unsupported':
      return translate(
        'agentStudio.workflow.remoteRuntimeUnsupported',
        'This artifact lives on a remote runtime and cannot be opened from this machine'
      )
    case 'launch-failed':
      return translate(
        'agentStudio.workflow.navigationFailed',
        'Unable to open target; fallback navigation not performed'
      )
  }
}

/** The message shown when a reveal succeeds, kept beside the failure maps for one vocabulary. */
export function revealResultMessage(outcome: 'opened'): string {
  return outcome === 'opened'
    ? translate('agentStudio.workflow.artifactRevealed', 'Artifact shown in file manager')
    : ''
}

/**
 * The message shown for a refused accepted-artifact content read.
 *
 * Why each reason is distinct: they tell the viewer different things to check — the delivery never
 * happened, the accepted ref resolved to no file, the file is gone, its bytes no longer match what
 * was accepted, or it is not a readable text file. Collapsing them would hide which one applies.
 */
export function acceptedArtifactReadFailure(
  reason: Extract<WorkflowReviewAcceptedArtifactRead, { ok: false }>['reason']
): string {
  switch (reason) {
    case 'not_delivered':
      return translate(
        'agentStudio.workflow.acceptedReadNotDelivered',
        'This review contract has no delivered version to view'
      )
    case 'no_accepted_artifact':
      return translate(
        'agentStudio.workflow.acceptedReadNoArtifact',
        'The accepted version has no file artifact to view'
      )
    case 'artifact_missing':
      return translate(
        'agentStudio.workflow.acceptedReadMissing',
        'The accepted file is missing or no longer reachable'
      )
    case 'artifact_drifted':
      return translate(
        'agentStudio.workflow.acceptedReadDrifted',
        'The file no longer matches the accepted version; content withheld'
      )
    case 'artifact_unsupported':
      return translate(
        'agentStudio.workflow.acceptedReadUnsupported',
        'The accepted artifact is not a supported readable file'
      )
    case 'artifact_host_untrusted':
      return translate(
        'agentStudio.workflow.acceptedReadHostUntrusted',
        'The accepted file was produced on a host this device cannot read'
      )
    case 'artifact_outside_approved_root':
      return translate(
        'agentStudio.workflow.acceptedReadOutsideRoot',
        'The file is outside the directory the accepted version was produced in'
      )
    case 'read_failed':
      return translate(
        'agentStudio.workflow.acceptedReadFailed',
        'The accepted version could not be read'
      )
  }
}
