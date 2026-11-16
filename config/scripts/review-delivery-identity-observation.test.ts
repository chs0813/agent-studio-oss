import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { reviewDeliveryIdentityObservation } from './review-delivery-identity-observation'

const sha = createHash('sha256').update('{}').digest('hex')
const base = {
  expectedArtifactSha256: sha,
  roomArtifactControl: true,
  workflowArtifactControl: true,
  roomSha256: `sha256:${sha}`,
  workflowSha256: `sha256:${sha}`,
  diskSha256: `sha256:${sha}`
}
const contentRead = { state: 'content' as const, text: '{}', content: '{}', accepted: true }

describe('review delivery identity observation', () => {
  it('never upgrades matching displayed hashes into an actual-open claim', () => {
    expect(reviewDeliveryIdentityObservation(base)).toMatchObject({
      sameVersionIdentityMatched: true,
      sameVersionOpened: false
    })
  })

  it('claims sameVersionOpened only when BOTH surfaces read accepted content', () => {
    expect(
      reviewDeliveryIdentityObservation({
        ...base,
        roomRead: contentRead,
        workflowRead: contentRead
      })
    ).toMatchObject({ sameVersionOpened: true, openVerification: 'in-app-content-read' })
  })

  it('does not claim open when only one surface read content', () => {
    expect(
      reviewDeliveryIdentityObservation({ ...base, roomRead: contentRead }).sameVersionOpened
    ).toBe(false)
  })

  it('does not claim open when a surface refused the read', () => {
    expect(
      reviewDeliveryIdentityObservation({
        ...base,
        roomRead: contentRead,
        workflowRead: { state: 'refused', text: 'drifted' }
      }).sameVersionOpened
    ).toBe(false)
  })

  it('does not claim open when the read content was not accepted', () => {
    expect(
      reviewDeliveryIdentityObservation({
        ...base,
        roomRead: { state: 'content', text: 'x', accepted: false },
        workflowRead: contentRead
      }).sameVersionOpened
    ).toBe(false)
  })

  it.each(['roomSha256', 'workflowSha256', 'diskSha256'] as const)(
    'refuses identity agreement if %s differs',
    (key) => {
      expect(
        reviewDeliveryIdentityObservation({ ...base, [key]: `sha256:${'b'.repeat(64)}` })
          .sameVersionIdentityMatched
      ).toBe(false)
    }
  )
})
