import { createHash } from 'node:crypto'

/**
 * The identity a viewer read back from the UI, on one surface.
 *
 * Why this is separate from a displayed hash: a hash label can be rendered without the file ever
 * being read. Only a `content` read whose text was proven against the accepted hash counts as the
 * version having been opened.
 */
export type ReviewDeliveryViewerRead =
  | { state: 'content'; text: string; content?: string; accepted: boolean }
  | { state: 'refused'; text: string; reason?: string }
  | { state: 'no-control' | 'no-viewer' | 'no-result' | 'none' }

export function reviewDeliveryIdentityObservation(input: {
  expectedArtifactSha256: string | null
  roomArtifactControl: boolean
  workflowArtifactControl: boolean
  roomSha256: string | null
  workflowSha256: string | null
  diskSha256: string | null
  roomRead?: ReviewDeliveryViewerRead
  workflowRead?: ReviewDeliveryViewerRead
}) {
  const validExpected = /^[a-f0-9]{64}$/.test(input.expectedArtifactSha256 ?? '')
  const expected = `sha256:${input.expectedArtifactSha256}`
  const sameVersionDetail = {
    roomMatchesAccepted: validExpected && input.roomSha256 === expected,
    workflowMatchesAccepted: validExpected && input.workflowSha256 === expected,
    diskMatchesAccepted: validExpected && input.diskSha256 === expected
  }
  const identityMatched =
    input.roomArtifactControl &&
    input.workflowArtifactControl &&
    Object.values(sameVersionDetail).every(Boolean)
  // Opened requires an ACTUAL in-app read of content on BOTH surfaces whose text was accepted. A
  // refused read, or a surface that showed only a label, is not an open.
  const opened = (read: ReviewDeliveryViewerRead | undefined) =>
    read?.state === 'content' &&
    read.accepted &&
    typeof read.content === 'string' &&
    createHash('sha256').update(read.content, 'utf8').digest('hex') === input.expectedArtifactSha256
  const roomOpened = opened(input.roomRead)
  const workflowOpened = opened(input.workflowRead)
  const sameVersionOpened = identityMatched && roomOpened && workflowOpened
  return {
    sameVersionDetail,
    sameVersionIdentityMatched: identityMatched,
    sameVersionOpened,
    openVerification: sameVersionOpened
      ? 'in-app-content-read'
      : input.roomRead || input.workflowRead
        ? 'attempted'
        : 'not-performed'
  }
}
