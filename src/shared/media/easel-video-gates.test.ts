import { expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelProductionTimeoutMs } from './easel-production-timeouts'
import { easelVideoGatesInputSchema } from './easel-video-gates'

it('validates bounded original audio sync windows and lag tolerances', () => {
  const audioSync = { referencePath: 'source.mp4', testPath: 'movie.mp4', windows: [[8, 14]] }
  const input = { outputPath: 'outputs/sync.json', audioSync }
  expect(easelVideoGatesInputSchema.parse(input)).toEqual(input)
  for (const changes of [
    { windows: [] },
    { windows: [[0, 0.5]] },
    { windows: [[0, 11]] },
    { windows: [[-1, 2]] },
    { windows: [[0, Infinity]] },
    { windows: Array.from({ length: 11 }, () => [0, 1]) },
    { maxLagMs: true },
    { maxLagMs: 501 },
    { toleranceMs: 121 },
    { maxLagMs: 10 },
    { ffmpeg: 'custom' }
  ]) {
    expect(
      easelVideoGatesInputSchema.safeParse({ ...input, audioSync: { ...audioSync, ...changes } })
        .success
    ).toBe(false)
  }
  expect(
    easelVideoGatesInputSchema.safeParse({
      ...input,
      audioSync: { ...audioSync, maxLagMs: 10, toleranceMs: 5 }
    }).success
  ).toBe(true)
})

it('requires real gate inputs and rejects unbounded or invalid assertions', () => {
  const request = { outputPath: 'outputs/check.json', audioPath: 'movie.mp4' }
  expect(easelContentWriteSchema.parse({ operation: 'videogates.run', ...request })).toEqual({
    operation: 'videogates.run',
    ...request
  })
  expect(easelProductionTimeoutMs({ operation: 'videogates.run' })).toBe(600_000)
  for (const input of [
    { outputPath: request.outputPath },
    { ...request, ffmpeg: 'custom' },
    { ...request, projectPath: 'project' },
    { ...request, frames: [] },
    { ...request, outputPath: 'input.json' }
  ]) {
    expect(easelVideoGatesInputSchema.safeParse(input).success).toBe(false)
  }
  expect(easelProductionTimeoutMs({ operation: 'videogates.run', matchPath: 'match.json' })).toBe(
    1_800_000
  )
  expect(
    easelProductionTimeoutMs({
      operation: 'videogates.run',
      matchPath: 'match.json',
      matchSheet: true
    })
  ).toBe(4_800_000)
  for (const input of [
    { outputPath: request.outputPath, timelinePath: 'scenes.json' },
    { outputPath: request.outputPath, layoutPath: 'layout.json' },
    { outputPath: request.outputPath, duplicationPath: 'scenes.json', referencePath: 'ref.json' },
    { outputPath: request.outputPath, matchPath: 'match.json', matchSheet: true },
    { outputPath: request.outputPath, transitionPairs: [['a.png', 'b.png']] }
  ]) {
    expect(easelVideoGatesInputSchema.safeParse(input).success).toBe(true)
  }
  for (const input of [
    { ...request, referencePath: 'ref.json' },
    { ...request, matchSheet: false },
    { ...request, transitionPairs: [] }
  ]) {
    expect(easelVideoGatesInputSchema.safeParse(input).success).toBe(false)
  }
  const check = { name: 'color', region: [0, 0, 20, 10], type: 'color', target: [1, 2, 3], min: 10 }
  expect(
    easelVideoGatesInputSchema.safeParse({
      ...request,
      frames: [{ imagePath: 'frame.png', checks: [check] }]
    }).success
  ).toBe(true)
  for (const invalid of [
    { ...check, max: 9 },
    { ...check, region: [20, 0, 10, 10] },
    { ...check, target: [1, 2, 256] }
  ]) {
    expect(
      easelVideoGatesInputSchema.safeParse({
        ...request,
        frames: [{ imagePath: 'frame.png', checks: [invalid] }]
      }).success
    ).toBe(false)
  }
  expect(
    easelVideoGatesInputSchema.safeParse({
      ...request,
      frames: [1, 2].map(() => ({
        imagePath: 'frame.png',
        checks: Array.from({ length: 60 }, () => check)
      }))
    }).success
  ).toBe(false)
})
