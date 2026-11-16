import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { createEaselContentOperations } from './easel-content-operations'
import {
  easelContentReadSchema,
  easelContentWriteSchema
} from '../../shared/media/easel-content-requests'

it('freezes the selected creator profile into the publication source without changing the original', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'easel-publication-profile-'))
  try {
    const owner = createEaselContentOperations({
      bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
      python: process.env.ORCA_MEDIA_PYTHON,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => []
    })
    const schema = z.union([easelContentReadSchema, easelContentWriteSchema])
    const call = (request: unknown) => owner.execute(schema.parse(request))
    await call({ operation: 'profiles.create', name: 'publication-fixture' })
    await call({
      operation: 'profiles.writeFile',
      name: 'publication-fixture',
      filename: 'PROFILE.md',
      content: 'Fixture persona before preparation'
    })
    await call({ operation: 'profiles.select', name: 'publication-fixture' })
    const task = (
      await call({
        operation: 'publication.prepare',
        mode: 'publish',
        draft: {
          title: '',
          body: 'Fixture content',
          tags: '',
          platforms: ['zhihu'],
          overrides: {},
          media: []
        }
      })
    ).value
    expect(task.kind).toBe('workflow_task')
    if (task.kind !== 'workflow_task') {
      throw new Error('Missing frozen publication source')
    }
    await call({
      operation: 'profiles.writeFile',
      name: 'publication-fixture',
      filename: 'PROFILE.md',
      content: 'Fixture persona after preparation'
    })
    expect(task.prompt).toContain('Fixture persona before preparation')
    expect(task.prompt).not.toContain('Fixture persona after preparation')
    expect(task.profile).toBe('publication-fixture')
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})
