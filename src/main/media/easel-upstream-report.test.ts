import { access } from 'node:fs/promises'
import { dirname } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ProcessSpec } from '../../shared/child-process/process-spec'
import { checkEaselUpstream } from './easel-upstream-report'

it('clones only the official source, runs the same read-only report and removes the clone', async () => {
  const report = {
    from: 'a'.repeat(40),
    to: 'b'.repeat(40),
    behind: 1,
    conflicts: [],
    unresolvedImports: []
  }
  const calls: ProcessSpec[] = []
  const run = vi.fn(async (spec: ProcessSpec) => {
    calls.push(spec)
    return {
      code: calls.length === 1 ? 0 : 1,
      signal: null,
      stdout: calls.length === 1 ? '' : JSON.stringify(report),
      stderr: '',
      timedOut: false
    }
  })
  expect(await checkEaselUpstream({ bundleRoot: '/bundle', python: 'python3', run })).toEqual(
    report
  )
  expect(calls[0]?.args).toContain('https://github.com/ZJU-REAL/Easel.git')
  expect(calls[1]?.args).toContain('--bundle-root')
  expect(calls[1]?.args).not.toContain('--write')
  const source = calls[0]?.args?.at(-1)
  if (!source) {
    throw new Error('Missing clone directory')
  }
  await expect(access(dirname(source))).rejects.toThrow()
})
