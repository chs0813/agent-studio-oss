import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { runProcess } from '../../shared/child-process/run-process'

export const easelUpstreamReportSchema = z
  .object({
    from: z.string().regex(/^[a-f0-9]{40}$/),
    to: z.string().regex(/^[a-f0-9]{40}$/),
    behind: z.number().int().nonnegative(),
    conflicts: z.array(z.unknown()),
    unresolvedImports: z.array(z.unknown())
  })
  .passthrough()
export type EaselUpstreamReport = z.infer<typeof easelUpstreamReportSchema>

/** Run only report mode against the official repository; no installed sources are written. */
export async function checkEaselUpstream(input: {
  bundleRoot: string
  python: string
  signal?: AbortSignal
  run?: typeof runProcess
}): Promise<EaselUpstreamReport> {
  const run = input.run ?? runProcess
  const temporary = await mkdtemp(join(tmpdir(), 'studio-easel-upstream-'))
  try {
    const source = join(temporary, 'source')
    const cloned = await run({
      program: 'git',
      args: ['clone', '--no-checkout', 'https://github.com/ZJU-REAL/Easel.git', source],
      timeoutMs: 180_000,
      signal: input.signal
    })
    if (cloned.code !== 0 || cloned.timedOut || cloned.outputTruncated) {
      throw new Error(`Official Easel clone failed: ${cloned.stderr.slice(-1000)}`)
    }
    const result = await run({
      program: input.python,
      args: [
        '-B',
        join(input.bundleRoot, 'modules/upstream_tools/factory-sync-upstream.py'),
        '--bundle-root',
        input.bundleRoot,
        '--source',
        source,
        '--ref',
        'origin/main'
      ],
      timeoutMs: 180_000,
      signal: input.signal,
      maxOutputBytes: 2 * 1024 * 1024
    })
    const report = easelUpstreamReportSchema.parse(JSON.parse(result.stdout))
    // Exit 1 is a valid report containing changes requiring a human review.
    if ((result.code !== 0 && result.code !== 1) || result.timedOut || result.outputTruncated) {
      throw new Error(`Easel report failed: ${result.stderr.slice(-1000)}`)
    }
    return report
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
