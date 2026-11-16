import { expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelVideoGatesInputSchema } from './easel-video-gates'

const input = {
  outputPath: 'outputs/checks.json',
  frameRecordId: 'a'.repeat(32),
  frameChecksPath: 'checks.json'
}
it('binds original frame checks to a real record and preserves finite CLI threshold values', () => {
  expect(easelContentWriteSchema.parse({ operation: 'videogates.run', ...input })).toMatchObject(
    input
  )
  for (const threshold of [0, -0.1, 1.1, 0.06]) {
    expect(
      easelVideoGatesInputSchema.parse({
        outputPath: 'outputs/qa.json',
        transitionPairs: [['outputs/a.png', 'outputs/b.png']],
        transitionThreshold: threshold
      }).transitionThreshold
    ).toBe(threshold)
  }
})
it.each([
  { frameRecordId: undefined },
  { frameChecksPath: undefined },
  { frameRecordId: 'fake' },
  { transitionThreshold: 0.06 },
  { transitionThreshold: true },
  { transitionThreshold: Infinity }
])('rejects incomplete provenance or unusable thresholds: %j', (fields) => {
  expect(easelVideoGatesInputSchema.safeParse({ ...input, ...fields }).success).toBe(false)
})
