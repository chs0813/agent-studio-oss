import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { retireEaselLiveArtifacts } from './easel-live-artifact-retirement.mjs'

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'easel-retirement-'))
  const directory = join(home, 'auto-fixture')
  const receiptPath = join(home, 'receipt.json')
  await mkdir(directory)
  const live = {
    status: 'passed',
    model: 'agent-gateway-auto',
    systems: ['claude', 'hermes', 'grok'].map((system) => ({
      system,
      managedAgentId: system,
      status: 'completed',
      sends: 1
    })),
    artifact: { sha256: 'a'.repeat(64) }
  }
  await writeFile(join(directory, 'result.json'), JSON.stringify(live))
  await writeFile(join(directory, 'parent-result.json'), JSON.stringify({ code: 0 }))
  await writeFile(
    join(directory, 'cold-result.json'),
    JSON.stringify({
      status: 'passed',
      nativeResults: 3,
      actualFileSha256: live.artifact.sha256,
      additionalModelTurns: 0,
      additionalEngineExecutions: 0
    })
  )
  return { home, directory, receiptPath, live }
}

it('retires only completed and cold-verified test data, preserving a compact receipt and symlink targets', async () => {
  const f = await fixture()
  try {
    const userFile = join(f.home, 'user-material.txt')
    await writeFile(userFile, 'Original user material')
    await symlink(userFile, join(f.directory, 'linked-material'))
    await writeFile(join(f.directory, 'private-key.txt'), 'PRIVATE_TEST_KEY')
    await retireEaselLiveArtifacts(f.directory, f.receiptPath, { 'source.ts': 'b'.repeat(64) })
    await expect(stat(f.directory)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(userFile, 'utf8')).toBe('Original user material')
    const text = await readFile(f.receiptPath, 'utf8')
    expect(text).not.toContain('PRIVATE_TEST_KEY')
    expect(JSON.parse(text)).toMatchObject({
      status: 'passed',
      coldVerified: true,
      sourceHashes: { 'source.ts': 'b'.repeat(64) }
    })
  } finally {
    await rm(f.home, { recursive: true, force: true })
  }
})

it.each(['unfinished', 'missing-cold', 'inside-receipt'] as const)(
  'preserves data when retirement is unsafe: %s',
  async (kind) => {
    const f = await fixture()
    try {
      if (kind === 'unfinished') {
        f.live.systems[0].status = 'unknown'
        await writeFile(join(f.directory, 'result.json'), JSON.stringify(f.live))
      }
      if (kind === 'missing-cold') {
        await rm(join(f.directory, 'cold-result.json'))
      }
      const target = kind === 'inside-receipt' ? join(f.directory, 'receipt.json') : f.receiptPath
      await expect(retireEaselLiveArtifacts(f.directory, target, {})).rejects.toThrow()
      expect((await stat(f.directory)).isDirectory()).toBe(true)
    } finally {
      await rm(f.home, { recursive: true, force: true })
    }
  }
)
