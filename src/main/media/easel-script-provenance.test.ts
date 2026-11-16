import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelScriptCheckSchema } from '../../shared/media/easel-production-script-result'
import { createEaselContentOperations } from './easel-content-operations'

it('retains actual narration-file provenance and reads legacy script checks', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-script-provenance-')))
  try {
    await mkdir(join(root, 'outputs'))
    await writeFile(
      join(root, 'outputs/script.md'),
      `# 好奇缺口、模式打断、身份触发\n[0-30s]\n口播：${'甲'.repeat(400)}\nCTA：查看说明。`
    )
    const narration = '乙'.repeat(125)
    await writeFile(join(root, 'outputs/narration.txt'), narration)
    const operations = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: root, executionHostId: 'local' })
    })
    const result = await operations.execute(
      easelContentWriteSchema.parse({
        operation: 'script.run',
        mode: 'validate',
        targetSeconds: 30,
        scriptPath: 'outputs/script.md',
        narrationPath: 'outputs/narration.txt'
      })
    )
    expect(result.value).toMatchObject({
      kind: 'script_check',
      status: 'passed',
      narration: {
        origin: 'narration-file',
        path: 'outputs/narration.txt',
        sha256: `sha256:${createHash('sha256').update(narration).digest('hex')}`
      }
    })
    if (result.value.kind !== 'script_check') {
      throw new Error('Script check missing')
    }
    const { path: sourcePath, sha256: sourceSha, ...legacy } = result.value.narration
    expect(sourcePath).toBe('outputs/narration.txt')
    expect(sourceSha).toBeDefined()
    expect(easelScriptCheckSchema.safeParse({ ...result.value, narration: legacy }).success).toBe(
      true
    )
    for (const source of [
      { ...legacy, path: sourcePath },
      { ...legacy, sha256: sourceSha },
      { ...result.value.narration, origin: 'script-markers' }
    ]) {
      expect(easelScriptCheckSchema.safeParse({ ...result.value, narration: source }).success).toBe(
        false
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
