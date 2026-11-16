// Vitest resolves the probe's TypeScript imports; an import completing is not acceptance evidence.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { rmSync } from 'node:fs'
import { createReviewDeliveryUiFixture } from './review-delivery-ui-fixture'

let ownedDirectory: string | null = null
const realUi =
  process.env.ORCA_REAL_WORKFLOW_REVIEW_UI === '1' ||
  Boolean(process.env.ORCA_REVIEW_CANARY_DIRECTORY)
beforeAll(async () => {
  if (!realUi) {
    return
  }
  if (process.env.ORCA_REVIEW_CANARY_DIRECTORY) {
    return
  }
  const fixture = await createReviewDeliveryUiFixture()
  ownedDirectory = fixture.directory
  process.env.ORCA_REVIEW_CANARY_DIRECTORY = fixture.directory
  process.env.ORCA_REVIEW_EXPECTED_SHA256 = fixture.sha256
})
afterAll(() => {
  if (ownedDirectory) {
    rmSync(ownedDirectory, { recursive: true, force: true })
    delete process.env.ORCA_REVIEW_CANARY_DIRECTORY
    delete process.env.ORCA_REVIEW_EXPECTED_SHA256
  }
})

describe.skipIf(!realUi)('review delivery UI probe (hidden CDP acceptance)', () => {
  it('runs the probe against the canary directory', async () => {
    expect(process.env.ORCA_BACKGROUND_LAUNCH).toBe('1')
    expect(process.env.ORCA_REVIEW_CANARY_DIRECTORY).toBeTruthy()
    const { observations } = await import('./agent-studio-review-delivery-ui-probe.mjs')
    expect(
      observations.error,
      JSON.stringify({
        rendererText: observations.rendererText,
        startupErrors: observations.startupErrors
      })
    ).toBeUndefined()
    expect(observations.contractStatus).toBe('delivered')
    const expected = process.env.ORCA_REVIEW_EXPECT_VIEWER_RESULT ?? 'opened'
    expect(['opened', 'refused']).toContain(expected)
    expect(observations.sameVersionOpened).toBe(expected === 'opened')
    expect(observations.roomRead?.state).toBe(expected === 'opened' ? 'content' : 'refused')
    expect(observations.workflowRead?.state).toBe(expected === 'opened' ? 'content' : 'refused')
    const { workflowDetail: _detail, ...summary } = observations
    process.stdout.write(`${JSON.stringify({ status: 'observed', ...summary })}\n`)
  }, 240_000)
})
