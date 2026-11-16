import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { easelContentReadSchema } from '../../shared/media/easel-content-requests'
import { createEaselContentOperations } from './easel-content-operations'

const workspace = process.env.EASEL_SKILL_RESOURCE_CASE_DIR
describe.runIf(workspace)('original Clipify task through the real shared host facade', () => {
  it('prepares all frozen resources including the binary preview without executing the workflow', async () => {
    if (!workspace) {
      throw new Error('Provide an isolated resource preparation workspace')
    }
    const bundleRoot = resolve('resources/plugins/launch/agent-studio.easel')
    const operations = createEaselContentOperations({
      bundleRoot,
      python: process.env.ORCA_MEDIA_PYTHON,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => []
    })
    const read = await operations.execute(
      easelContentReadSchema.parse({ operation: 'skills.get', name: 'clipify' })
    )
    expect(read.value).toMatchObject({ kind: 'skill', entry: { taskReady: true } })
    const prepared = await operations.execute(
      easelContentReadSchema.parse({
        operation: 'skills.prepare',
        name: 'clipify',
        input: '仅准备原始任务与参考图，不执行、不发布、不创建 Agent。'
      })
    )
    const value = prepared.value
    if (value.kind !== 'skill_task') {
      throw new Error('The shared skill task owner did not return a prepared task')
    }
    expect(value.references).toHaveLength(6)
    const originalRoot = join(bundleRoot, 'modules/vendor/skills/clipify')
    const originalSkill = await readFile(join(originalRoot, 'SKILL.md'))
    expect(value.skillSha256).toBe(
      `sha256:${createHash('sha256').update(originalSkill).digest('hex')}`
    )
    expect(value.prompt).toContain(originalSkill.toString('utf8'))
    expect(value.prompt).toContain('wordTimestamps=true')
    expect(value.prompt).toContain('完整渲染业务仍待接线验收')
    for (const reference of value.references) {
      const path = join(originalRoot, reference.filename)
      const bytes = await readFile(path)
      expect(reference.sha256).toBe(`sha256:${createHash('sha256').update(bytes).digest('hex')}`)
      if (reference.filename.endsWith('.png')) {
        expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        expect(value.prompt).toContain(path)
      } else {
        expect(value.prompt).toContain(bytes.toString('utf8'))
      }
    }
  })
})
