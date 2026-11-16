import { describe, expect, it } from 'vitest'
import { reviewDeliveryIdentityObservation } from './review-delivery-identity-observation'

describe('actual viewer content proof', () => {
  it('does not certify unrelated displayed content just because accepted flags and disk hashes match', () => {
    const sha = 'a'.repeat(64)
    const read = { state: 'content' as const, accepted: true, text: 'UNRELATED CONTENT' }
    expect(
      reviewDeliveryIdentityObservation({
        expectedArtifactSha256: sha,
        roomArtifactControl: true,
        workflowArtifactControl: true,
        roomSha256: `sha256:${sha}`,
        workflowSha256: `sha256:${sha}`,
        diskSha256: `sha256:${sha}`,
        roomRead: read,
        workflowRead: read
      }).sameVersionOpened
    ).toBe(false)
  })

  it('hashes actual body text instead of trusting an accepted flag', () => {
    const sha = 'a'.repeat(64)
    const read = {
      state: 'content' as const,
      accepted: true,
      text: 'accepted',
      content: 'wrong bytes'
    }
    expect(
      reviewDeliveryIdentityObservation({
        expectedArtifactSha256: sha,
        roomArtifactControl: true,
        workflowArtifactControl: true,
        roomSha256: `sha256:${sha}`,
        workflowSha256: `sha256:${sha}`,
        diskSha256: `sha256:${sha}`,
        roomRead: read,
        workflowRead: read
      }).sameVersionOpened
    ).toBe(false)
  })
})
