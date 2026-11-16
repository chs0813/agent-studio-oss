/**
 * The result of reading the accepted version's file content in-app.
 *
 * Why the refusal is a closed union and not a thrown error: the viewer must show a specific,
 * non-successful reason for every way the accepted version cannot be proven (missing, drifted,
 * outside the trusted root, unreadable), and a generic failure would collapse those into one
 * unhelpful message. A refusal is never a successful read.
 */
export type WorkflowReviewAcceptedArtifactRead =
  | {
      ok: true
      /** The file's text content, bounded and non-executable. */
      content: string
      /** The accepted reference identity the content was proven against. */
      refId: string
      uri: string
      sha256: string
      mediaType: string
      byteLength: number
    }
  | {
      ok: false
      reason:
        | 'not_delivered'
        | 'no_accepted_artifact'
        | 'artifact_missing'
        | 'artifact_drifted'
        | 'artifact_unsupported'
        | 'artifact_host_untrusted'
        | 'artifact_outside_approved_root'
        | 'read_failed'
    }
