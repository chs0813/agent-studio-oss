import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { scanSessionUsageMeasurements } from './scan-session-usage-measurements'

it('reads only linked sessions, keeps range boundaries, and reuses Codex token-count delta semantics', async () => {
  const root = await mkdtemp(join(tmpdir(), 'usage-measurements-'))
  try {
    const projects = join(root, 'projects')
    const codex = join(root, 'codex')
    await mkdir(join(projects, 'p'), { recursive: true })
    await mkdir(codex)
    const claude = (id: string, timestamp: string) =>
      JSON.stringify({
        type: 'assistant',
        timestamp,
        message: {
          id,
          content: 'secret',
          usage: { cache_read_input_tokens: 5, cache_creation_input_tokens: 21000 }
        }
      })
    await writeFile(
      join(projects, 'p', 's.jsonl'),
      [claude('a', '2026-11-07T12:00:00Z'), claude('b', '2026-11-08T12:00:00Z')].join('\n')
    )
    const token = JSON.stringify({
      privateBody: 'PRIVATE_CODEX_BODY',
      type: 'event_msg',
      timestamp: '2026-11-08T12:00:00Z',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: {
            input_tokens: 100,
            cached_input_tokens: 60,
            output_tokens: 10,
            total_tokens: 110
          },
          last_token_usage: {
            input_tokens: 100,
            cached_input_tokens: 60,
            output_tokens: 10,
            total_tokens: 110
          }
        }
      }
    })
    await writeFile(join(codex, 'rollout-c.jsonl'), `${token}\n${token}`)
    const parse = vi.spyOn(JSON, 'parse')
    const result = await scanSessionUsageMeasurements({
      targets: [
        { system: 'claude', sessionId: 's' },
        { system: 'claude', sessionId: 's' },
        { system: 'codex', sessionId: 'c' },
        { system: 'grok', sessionId: 'g' },
        { system: 'claude', sessionId: 'missing' }
      ],
      claudeProjects: projects,
      codexRoots: [codex],
      now: Date.parse('2026-11-08T15:00:00Z')
    })
    const readsBody = parse.mock.calls.some(
      ([source]) => source.includes('secret') || source.includes('PRIVATE_CODEX_BODY')
    )
    parse.mockRestore()
    expect(readsBody).toBe(false)
    expect(result.failed).toBe(false)
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]).toMatchObject({ today: { calls: 1 }, week: { calls: 2 } })
    expect(result.rows[1]).toMatchObject({
      today: {
        calls: 1,
        averageContext: 100,
        cacheRead: 60,
        cacheWrite: null,
        weightedCost: null,
        misses: null
      }
    })
    expect(JSON.stringify(result)).not.toContain('secret')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
