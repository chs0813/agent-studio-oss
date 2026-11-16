import { mkdtemp, mkdir, rm, writeFile, symlink, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EvolveResponse } from '../studio-knowledge/evolve-command-client'
import { forwardEaselConclusion } from './easel-conclusion-forwarding'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})
async function fixture(skillId = 'skill-news-intelligence') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-conclusion-test-')))
  roots.push(root)
  await mkdir(join(root, 'outputs'))
  await writeFile(join(root, 'outputs', 'report.md'), '# Conclusion\nPreserve the measured result.')
  const sent: { verb: string; input: unknown }[] = []
  const reply: EvolveResponse = {
    schema_version: 'evolve-api.v1',
    ok: true,
    result: { accepted: true }
  }
  const client = {
    ingest: async (input: unknown) => {
      sent.push({ verb: 'ingest', input })
      return reply
    },
    recordConclusion: async (input: unknown) => {
      sent.push({ verb: 'record', input })
      return reply
    }
  }
  const events: unknown[] = []
  const owner = {
    skillId,
    events: {
      append: (event: unknown) => {
        events.push(event)
        return null
      }
    },
    ticketId: 'ticket-1',
    agentId: 'managed-agent-1',
    scope: 'dept:media',
    context: { path: root, executionHostId: 'local' as const, worktreeId: 'folder-1' }
  }
  return { root, owner, client, sent, events }
}
describe('Easel conclusion allowlist', () => {
  it.each(['skill-news-intelligence', 'competitor-analysis', 'cross-platform-diff'])(
    'forwards only an explicit %s report to Evolve ingest',
    async (skillId) => {
      const f = await fixture(skillId)
      expect(
        (await forwardEaselConclusion(f.owner, { skillId, path: 'outputs/report.md' }, f.client)).ok
      ).toBe(true)
      expect(f.sent[0]).toMatchObject({
        verb: 'ingest',
        input: {
          path: join(f.root, 'outputs', 'report.md'),
          source_system: 'studio',
          source_agent: 'managed-agent-1',
          scope: 'dept:media'
        }
      })
      expect(JSON.stringify(f.sent[0])).toContain('ticket-1')
    }
  )
  it('adds policy/platform topics and a tunable review date while preserving the original source path', async () => {
    const f = await fixture('skill-algorithm-updates')
    await forwardEaselConclusion(
      f.owner,
      { skillId: 'skill-algorithm-updates', path: 'outputs/report.md', platform: '小红书' },
      f.client,
      { reviewDays: 90 },
      () => Date.parse('2026-11-01T00:00:00Z')
    )
    expect(f.sent[0]).toMatchObject({
      input: { topics: ['平台政策', '小红书'], review_after: '2027-01-30' }
    })
  })
  it('records postmortem conclusions as candidates with original ticket provenance', async () => {
    const f = await fixture('skill-content-postmortem')
    await forwardEaselConclusion(
      f.owner,
      { skillId: 'skill-content-postmortem', path: 'outputs/report.md', kind: 'lesson' },
      f.client
    )
    expect(f.sent[0]).toMatchObject({
      verb: 'record',
      input: { kind: 'lesson', task_id: 'ticket-1' }
    })
    expect(JSON.stringify(f.sent)).toContain('Preserve the measured result')
    expect(JSON.stringify(f.sent)).not.toContain('set_status')
  })
  it('rejects non-allowlisted outputs, absent ticket/platform and remote owners before invoking Evolve', async () => {
    const f = await fixture()
    await expect(
      forwardEaselConclusion(
        f.owner,
        { skillId: 'publish-log', path: 'outputs/report.md' },
        f.client
      )
    ).rejects.toThrow()
    await expect(
      forwardEaselConclusion(
        { ...f.owner, ticketId: '' },
        { skillId: 'news-intelligence', path: 'outputs/report.md' },
        f.client
      )
    ).rejects.toThrow()
    await expect(
      forwardEaselConclusion(
        { ...f.owner, skillId: 'skill-algorithm-updates' },
        { skillId: 'algorithm-updates', path: 'outputs/report.md' },
        f.client
      )
    ).rejects.toThrow()
    await expect(
      forwardEaselConclusion(
        { ...f.owner, context: { ...f.owner.context, executionHostId: 'ssh:host' as const } },
        { skillId: 'news-intelligence', path: 'outputs/report.md' },
        f.client
      )
    ).rejects.toThrow()
    expect(f.sent).toEqual([])
  })
  it.skipIf(process.platform === 'win32')(
    'rejects output symlinks escaping the current workspace',
    async () => {
      const f = await fixture()
      await writeFile(join(f.root, 'private.md'), 'private')
      await symlink(join(f.root, 'private.md'), join(f.root, 'outputs', 'escape.md'))
      await expect(
        forwardEaselConclusion(
          f.owner,
          { skillId: 'news-intelligence', path: 'outputs/escape.md' },
          f.client
        )
      ).rejects.toThrow()
      expect(f.sent).toEqual([])
    }
  )
  it('rejects oversized conclusions on every platform', async () => {
    const f = await fixture('skill-content-postmortem')
    await expect(
      forwardEaselConclusion(
        f.owner,
        { skillId: 'content-postmortem', path: 'outputs/report.md' },
        f.client,
        { maxBytes: 1 }
      )
    ).rejects.toThrow()
    expect(f.sent).toEqual([])
  })
  it('binds the skill whitelist to trusted owner provenance and records only WP6 metadata', async () => {
    const f = await fixture()
    await expect(
      forwardEaselConclusion(
        f.owner,
        { skillId: 'competitor-analysis', path: 'outputs/report.md' },
        f.client
      )
    ).rejects.toThrow('source_mismatch')
    expect(f.sent).toHaveLength(0)
    await forwardEaselConclusion(
      f.owner,
      { skillId: 'news-intelligence', path: 'outputs/report.md' },
      f.client
    )
    expect(f.events).toHaveLength(2)
    expect(JSON.stringify(f.events)).not.toContain('Preserve the measured result')
    expect(JSON.stringify(f.events)).not.toContain(f.root)
  })
  it('records an uncertain Evolve result without silently retrying or claiming delivery', async () => {
    const f = await fixture()
    let sends = 0
    const client = {
      ...f.client,
      ingest: async () => {
        sends++
        return {
          schema_version: 'evolve-api.v1' as const,
          ok: false as const,
          error: { code: 'timeout' as const }
        }
      }
    }
    expect(
      (
        await forwardEaselConclusion(
          f.owner,
          { skillId: 'news-intelligence', path: 'outputs/report.md' },
          client
        )
      ).ok
    ).toBe(false)
    expect(sends).toBe(1)
    expect(f.events.at(-1)).toMatchObject({ state: 'unknown', reason: 'evolve_timeout' })
  })
})
