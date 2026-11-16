import { describe, expect, it, vi } from 'vitest'
import { fetchAntigravityCliQuota } from './antigravity-cli-quota'

// Shape of `agy -p=/quota --output-format json` (agy 1.5.8), trimmed to the fields read.
const quotaOutput = JSON.stringify({
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { window: 'weekly', remaining_fraction: 1, reset_time: '2026-11-22T06:19:57Z' },
            { window: '5h', remaining_fraction: 0.9, reset_time: '2026-11-15T11:19:57Z' }
          ]
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-11-17T08:08:45Z' },
            { window: '5h', remaining_fraction: 1, reset_time: '2026-11-15T11:19:57Z' }
          ]
        }
      ]
    }
  }
})

const deps = (run: () => Promise<string>, cli: string | null = '/bin/agy') => ({
  cliPath: () => cli,
  run: vi.fn(run)
})

describe('fetchAntigravityCliQuota', () => {
  it('headlines the Gemini group and lists partner model groups by name', async () => {
    const d = deps(async () => `log line\n${quotaOutput}\n`)
    const result = await fetchAntigravityCliQuota(d)
    expect(result?.provider).toBe('antigravity')
    expect(result?.session).toMatchObject({ usedPercent: 10, windowMinutes: 300 })
    expect(result?.weekly).toMatchObject({ usedPercent: 0, windowMinutes: 10080 })
    expect(result?.buckets?.map((bucket) => [bucket.name, bucket.usedPercent])).toEqual([
      ['Claude/GPT 5h', 0],
      ['Claude/GPT wk', 50]
    ])
    expect(result?.buckets?.[1]?.resetsAt).toBe(Date.parse('2026-11-17T08:08:45Z'))
    expect(d.run).toHaveBeenCalledWith('/bin/agy', ['-p=/quota', '--output-format', 'json'])
  })

  it('returns null when the CLI is not installed', async () => {
    const d = deps(async () => quotaOutput, null)
    await expect(fetchAntigravityCliQuota(d)).resolves.toBeNull()
    expect(d.run).not.toHaveBeenCalled()
  })

  it('returns null when the CLI fails or is not signed in', async () => {
    await expect(
      fetchAntigravityCliQuota(
        deps(async () => {
          throw new Error('exit 1')
        })
      )
    ).resolves.toBeNull()
    await expect(
      fetchAntigravityCliQuota(deps(async () => JSON.stringify({ status: 'ERROR', error: 'x' })))
    ).resolves.toBeNull()
    await expect(fetchAntigravityCliQuota(deps(async () => 'not json'))).resolves.toBeNull()
  })
})
