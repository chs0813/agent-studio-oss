import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { prepareN8nEaselSourceRequest } from './n8n-easel-source-request'

let workspace: string
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'easel-source-request-'))
})
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

const intro = '下列 source_request 是只读 workflows.prepare 请求：'
const request = Buffer.from(
  '{ "operation": "workflows.prepare", "input": "实际检查，保留原声。" }\n'
)
const encoded = request.toString('base64')
const text = `原业务要求保持不变。\n${intro}\nsource_request_base64=${encoded}\n原完整提示SHA保持不变。`

function prepare(value = text, outputDirectory = 'outputs/task/build/attempt-2') {
  return prepareN8nEaselSourceRequest({ workspacePath: workspace, text: value, outputDirectory })
}

describe('frozen Easel source request transport', () => {
  it('hands off the original UTF-8 JSON bytes without model transcription or serialization', async () => {
    const result = await prepare()
    const digest = createHash('sha256').update(request).digest('hex')
    const path = join(
      await realpath(workspace),
      'outputs/task/build/attempt-2',
      `source-request-${digest}.json`
    )
    expect(result.sourceRequest).toEqual({
      path,
      sha256: `sha256:${digest}`,
      sizeBytes: request.length
    })
    expect(await readFile(path)).toEqual(request)
    expect(result.text).toContain(JSON.stringify(path))
    expect(result.text).toContain(`sha256:${digest}`)
    expect(result.text).toContain('orca factory call --input <source_request_file>')
    expect(result.text).toContain('原业务要求保持不变。')
    expect(result.text).toContain('原完整提示SHA保持不变。')
    expect(result.text).not.toContain('source_request_base64=')
    expect(result.text).toContain(intro)
    const original = await lstat(path)
    expect(await prepare()).toEqual(result)
    expect((await lstat(path)).mtimeMs).toBe(original.mtimeMs)
    expect(await readdir(join(workspace, 'outputs/task/build/attempt-2'))).toEqual([
      `source-request-${digest}.json`
    ])
  })

  it('leaves other native prompts unchanged without touching the filesystem', async () => {
    expect(await prepare('ordinary native task')).toEqual({ text: 'ordinary native task' })
    expect(await readdir(workspace)).toEqual([])
  })

  it('accepts the original absolute output path when the workspace itself is a link', async () => {
    const alias = join(workspace, 'workspace-link')
    await symlink(workspace, alias, 'junction')
    const result = await prepareN8nEaselSourceRequest({
      workspacePath: alias,
      text,
      outputDirectory: join(alias, 'outputs/task/build/attempt-2')
    })
    expect(result.sourceRequest?.path).toContain(join('outputs', 'task', 'build', 'attempt-2'))
    expect(result.text).not.toContain('source_request_base64=')
  })

  it.each([
    'source_request_base64=',
    'source_request_base64=???',
    'source_request_base64=e30',
    `source_request_base64=${Buffer.from('not JSON').toString('base64')}`,
    `source_request_base64=${Buffer.from([34, 255, 34]).toString('base64')}`,
    `source_request_base64=${encoded}\nsource_request_base64=${encoded}`
  ])('refuses invalid or ambiguous source requests before writing', async (invalid) => {
    await expect(prepare(invalid)).rejects.toThrow('n8n_easel_source_request_invalid')
    expect(await readdir(workspace)).toEqual([])
  })

  it.each(['../outside', 'outputs/../../outside', '.', 'outputs'])(
    'refuses a directory outside a controlled outputs subdirectory: %s',
    async (directory) => {
      await expect(prepare(text, directory)).rejects.toThrow('n8n_easel_source_request_directory')
      expect(await readdir(workspace)).toEqual([])
    }
  )

  it('rejects a linked output directory before creating child paths', async () => {
    const outside = join(workspace, 'outside')
    await mkdir(outside)
    await symlink(outside, join(workspace, 'outputs'), 'junction')
    await expect(prepare()).rejects.toThrow('n8n_easel_source_request_directory')
    expect(await readdir(outside)).toEqual([])
  })

  it('refuses changed existing bytes without overwriting them', async () => {
    const result = await prepare()
    if (!result.sourceRequest) {
      throw new Error('Missing frozen source request')
    }
    await writeFile(result.sourceRequest.path, 'changed input')
    await expect(prepare()).rejects.toThrow('n8n_easel_source_request_changed')
    expect(await readFile(result.sourceRequest.path, 'utf8')).toBe('changed input')
  })

  it.skipIf(process.platform === 'win32')(
    'does not reuse a symlink as the frozen request file',
    async () => {
      const digest = createHash('sha256').update(request).digest('hex')
      const directory = join(workspace, 'outputs/task/build/attempt-2')
      const original = join(workspace, 'original.json')
      await mkdir(directory, { recursive: true })
      await writeFile(original, request)
      await symlink(original, join(directory, `source-request-${digest}.json`))
      await expect(prepare()).rejects.toThrow('n8n_easel_source_request_changed')
      expect(await readFile(original)).toEqual(request)
    }
  )
})
