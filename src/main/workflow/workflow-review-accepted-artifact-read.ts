import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { parseExecutionHostId } from '../../shared/execution-host'
import { readWorkflowReviewDeliveryView } from './workflow-review-delivery-view-reader'
import type { WorkflowReviewAcceptedArtifactRead } from '../../shared/agent-studio/workflow-review-accepted-artifact-read'
import type { WorkflowReviewDeliveryView } from '../../shared/agent-studio/workflow-review-delivery-view'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'

const MAX_ACCEPTED_ARTIFACT_BYTES = 16 * 1024 * 1024

/**
 * Whether a canonical file path is strictly inside a canonical root.
 *
 * Why string prefix comparison is not enough: `/root` must not contain `/root-evil`, and a
 * relative path that is empty or climbs with `..` is outside. This mirrors the containment the
 * native local-file artifact producer already enforces, so a file accepted under a root cannot be
 * opened through a path that only shares a textual prefix with it.
 */
function isWithinRoot(root: string, path: string): boolean {
  const within = relative(root, path)
  return within !== '' && within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within)
}

type Deps = {
  repository: Pick<CollaborationKernelRepository, 'getWorkflowReviewContract' | 'getReference'>
  readRun: (workflowRunId: string) => WorkflowRunRecord | null
}

/**
 * Reads the accepted version's file content in-app, proven against the accepted identity.
 *
 * Why the renderer supplies only a contract id: the accepted version is decided by main, never by the
 * caller. The renderer names which contract it is viewing and nothing else — not a path, not a hash,
 * not an operator identity — so a compromised or careless renderer cannot ask this to open an
 * arbitrary file or certify a version main did not accept.
 *
 * Why the bytes are hashed and compared rather than trusted from the reference: the reference records
 * what was accepted, but the file on disk can change afterwards. Reading it and requiring its real
 * sha256 to equal the accepted hash is what makes "the content shown is the accepted version" a fact
 * rather than an assumption; a drifted file is refused, not displayed.
 *
 * Why the host and approved root are required and checked before reading: content-hash equality is
 * not read authorization. The pinned authority names the host that accepted the file and the root it
 * must live under, so a same-bytes file outside that root, or one on a host this machine may not
 * read, is refused rather than opened. realpath resolves symlinks and containment then proves the
 * REAL path is inside the pinned root; the size check bounds the read. This is what makes "the
 * content shown is the accepted version, read from where it was accepted" a fact.
 */
export function readWorkflowReviewAcceptedArtifact(
  deps: Deps,
  contractId: string
): WorkflowReviewAcceptedArtifactRead {
  const contract = deps.repository.getWorkflowReviewContract(contractId)
  if (!contract) {
    return { ok: false, reason: 'not_delivered' }
  }
  // Legacy node refs can identify a candidate, but cannot certify acceptance-time bytes.
  if (!contract.acceptedArtifact) {
    return { ok: false, reason: 'no_accepted_artifact' }
  }
  let view: WorkflowReviewDeliveryView | null = null
  try {
    view = readWorkflowReviewDeliveryView(
      { repository: deps.repository, run: deps.readRun(contract.workflowRunId) },
      contract
    )
  } catch {
    return { ok: false, reason: 'read_failed' }
  }
  const artifact = view?.acceptedArtifact
  if (!artifact) {
    return { ok: false, reason: 'no_accepted_artifact' }
  }
  if (artifact.kind !== 'studio_file' || !artifact.sha256) {
    return { ok: false, reason: 'artifact_unsupported' }
  }
  const mediaType = artifact.mediaType.split(';')[0]!.trim().toLowerCase()
  if (
    !mediaType.startsWith('text/') &&
    mediaType !== 'application/json' &&
    !/^application\/[\w.+-]+\+json$/.test(mediaType)
  ) {
    return { ok: false, reason: 'artifact_unsupported' }
  }
  let path: string
  try {
    const uri = new URL(artifact.uri)
    if (uri.protocol !== 'file:' || (uri.hostname !== '' && uri.hostname !== 'localhost')) {
      return { ok: false, reason: 'artifact_unsupported' }
    }
    path = fileURLToPath(uri)
  } catch {
    return { ok: false, reason: 'artifact_unsupported' }
  }
  // The execution host and approved root are checked BEFORE any file read: content-hash equality
  // is not read authorization, and a contract accepted without a pinned authority cannot prove that
  // the file at this path was produced on a host this machine may read, under a root it may read.
  const authority = contract.acceptedArtifactAuthority
  if (!authority) {
    return { ok: false, reason: 'no_accepted_artifact' }
  }
  const host = parseExecutionHostId(authority.executionHostId)
  if (!host || host.kind !== 'local') {
    return { ok: false, reason: 'artifact_host_untrusted' }
  }
  let approvedRoot: string
  try {
    approvedRoot = realpathSync(authority.approvedRoot)
    if (!statSync(approvedRoot).isDirectory()) {
      return { ok: false, reason: 'artifact_outside_approved_root' }
    }
  } catch {
    return { ok: false, reason: 'artifact_outside_approved_root' }
  }
  try {
    // Canonicalization resolves symlinks; containment then proves the REAL path is inside the
    // pinned root, so a symlink that escapes the reviewed location is refused rather than followed.
    const canonical = realpathSync(path)
    if (!isWithinRoot(approvedRoot, canonical)) {
      return { ok: false, reason: 'artifact_outside_approved_root' }
    }
    const stat = statSync(canonical)
    if (!stat.isFile()) {
      return { ok: false, reason: 'artifact_missing' }
    }
    if (stat.size > MAX_ACCEPTED_ARTIFACT_BYTES) {
      return { ok: false, reason: 'artifact_unsupported' }
    }
    const body = readFileSync(canonical)
    if (body.byteLength > MAX_ACCEPTED_ARTIFACT_BYTES) {
      return { ok: false, reason: 'artifact_unsupported' }
    }
    const actual = `sha256:${createHash('sha256').update(body).digest('hex')}`
    if (actual !== artifact.sha256) {
      return { ok: false, reason: 'artifact_drifted' }
    }
    let content: string
    try {
      content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body)
    } catch {
      return { ok: false, reason: 'artifact_unsupported' }
    }
    return {
      ok: true,
      content,
      refId: artifact.refId,
      uri: artifact.uri,
      sha256: artifact.sha256,
      mediaType: artifact.mediaType,
      byteLength: body.byteLength
    }
  } catch {
    return { ok: false, reason: 'artifact_missing' }
  }
}
