import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { createEaselContentOperations } from './easel-content-operations'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('Original公众号 through the public content execution owner', () => {
  it('validates, previews and rereads actual files without modifying the original body', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'easel-gzh-content-'))
    directories.push(workspace)
    const source = join(workspace, 'body.html')
    const body = '<section><p><span leaf="">使用真实资料，保留原文。</span></p></section>'
    writeFileSync(source, body)
    const service = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python: process.env.ORCA_MEDIA_PYTHON ?? 'python3',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' })
    })
    const fields = { operation: 'gzh.run', mode: 'preview', inputPath: 'body.html' }
    const result = await service.execute(
      easelContentWriteSchema.parse({ ...fields, outputPath: 'outputs/body-preview.html' })
    )
    expect(result.value.kind).toBe('gzh')
    if (result.value.kind !== 'gzh') {
      throw new Error('Expected the original公众号 result contract')
    }
    expect(result.value.valid).toBe(true)
    expect(result.value.errors).toEqual([])
    expect(result.value.warnings).toEqual([])
    const file = result.value.files[0]
    const bytes = readFileSync(join(workspace, file.path))
    expect(file.sha256).toBe(`sha256:${createHash('sha256').update(bytes).digest('hex')}`)
    expect(file.byteLength).toBe(bytes.length)
    expect(bytes.toString()).toContain('复制到公众号')
    expect(readFileSync(source, 'utf8')).toBe(body)
    await expect(
      service.execute(
        easelContentWriteSchema.parse({ ...fields, outputPath: 'outputs/body-preview.html' })
      )
    ).rejects.toThrow('already exists')
    const checked = await service.execute(
      easelContentWriteSchema.parse({
        operation: 'gzh.run',
        mode: 'validate',
        inputPath: 'body.html'
      })
    )
    expect(checked.value).toMatchObject({ kind: 'gzh', mode: 'validate', valid: true, files: [] })
    expect(readFileSync(join(workspace, file.path))).toEqual(bytes)
  })

  it('rejects incomplete preview requests and foreign routing fields before execution', () => {
    for (const fields of [{}, { outputPath: '' }, { outputPath: 'out.html', agentId: 'other' }]) {
      expect(
        easelContentWriteSchema.safeParse({
          operation: 'gzh.run',
          mode: 'preview',
          inputPath: 'body.html',
          ...fields
        }).success
      ).toBe(false)
    }
  })
})
