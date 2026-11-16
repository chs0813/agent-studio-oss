import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createEaselMigrationSourceGrants } from './easel-migration-source-grants'

describe('Easel native migration source grants in existing plugin settings', () => {
  it('persists only for the matching execution context and deduplicates selected sources', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'easel-source-grants-'))
    try {
      const source = join(directory, 'source')
      await mkdir(source)
      const context = { path: '/workspace-a', executionHostId: 'local' as const }
      const first = createEaselMigrationSourceGrants(join(directory, 'plugins-data'))
      const canonical = await first.add(context, source)
      await first.add(context, source)
      const restarted = createEaselMigrationSourceGrants(join(directory, 'plugins-data'))
      expect(restarted.get(context)).toEqual([canonical])
      const renamedBranch = { ...context, branch: 'renamed' }
      expect(restarted.get(renamedBranch)).toEqual([canonical])
      expect(restarted.get({ ...context, path: '/workspace-b' })).toEqual([])
      expect(restarted.get({ ...context, executionHostId: 'ssh:server' })).toEqual([])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
