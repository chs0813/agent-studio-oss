import { afterEach, expect, it, vi } from 'vitest'
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  truncate,
  utimes,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'
import { createRuntimeFileCommands } from '../runtime/orca-runtime-files-test-harness'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselOutputFileReaders } from './easel-output-directory'
import { parseEaselAssetNativeRequest } from './easel-assets-native-tool'

let workspace = ''
afterEach(async () => {
  if (workspace) {
    await rm(workspace, { recursive: true, force: true })
  }
})

async function prepare() {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-output-directory-')))
  const { commands, store } = createRuntimeFileCommands({ path: workspace })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: workspace })
  })
  const readDirectory = vi.fn((selector: string, path: string) =>
    commands.readFileExplorerDir(selector, path)
  )
  const readChunk = vi.fn((selector: string, path: string, offset: number, length: number) =>
    commands.readFileExplorerChunk(selector, path, offset, length)
  )
  const { readOutputDirectory, readOutputPreview, readOutputMedia, readOutputViewer } =
    createEaselOutputFileReaders({
      readFileExplorerDir: readDirectory,
      readFileExplorerChunk: readChunk,
      readFileExplorerPreview: (selector, path) => commands.readFileExplorerPreview(selector, path),
      statRuntimeFile: (selector, path) => commands.statRuntimeFile(selector, path),
      deleteFileExplorerPath: (...args) => commands.deleteFileExplorerPath(...args)
    })
  const context = { path: workspace, executionHostId: 'local' as const, worktreeId: 'wt-1' }
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => context,
    chooseFiles: async () => [],
    readOutputDirectory,
    readOutputPreview,
    readOutputMedia,
    readOutputViewer
  })
  return { content, context, readDirectory, readOutputDirectory, readChunk }
}

it.each([
  ['clip.MP4', 'video'],
  ['clip.webm', 'video'],
  ['clip.mov', 'video'],
  ['clip.m4v', 'video'],
  ['sound.mp3', 'audio'],
  ['sound.wav', 'audio'],
  ['sound.m4a', 'audio'],
  ['sound.ogg', 'audio'],
  ['sound.flac', 'audio'],
  ['sound.aac', 'audio']
])('resolves %s above the chunk-preview cap without buffering the media', async (name, format) => {
  const { content, readChunk } = await prepare()
  await mkdir(join(workspace, 'outputs/media'), { recursive: true })
  const path = `outputs/media/${name}`
  await writeFile(join(workspace, path), 'owned fixture')
  await truncate(join(workspace, path), 65 * 1024 * 1024)
  const result = await content.execute(parseEaselAssetNativeRequest({ action: 'viewer', path }))
  expect(result.value).toEqual({
    kind: 'output_viewer',
    path,
    format,
    worktreeId: 'wt-1',
    workspacePath: workspace,
    filePath: join(workspace, path)
  })
  expect(readChunk).toHaveBeenCalledExactlyOnceWith('id:wt-1', path, 0, 1)
  await expect(content.execute({ operation: 'outputs.media', path, offset: 0 })).rejects.toThrow(
    '64 MiB'
  )
  await truncate(join(workspace, path), 13)
  const chunk = (await content.execute({ operation: 'outputs.media', path, offset: 0 })).value
  expect(chunk).toMatchObject({ kind: 'output_media', totalBytes: 13, bytesRead: 13, eof: true })
  if (chunk.kind !== 'output_media') {
    throw new Error('Bounded media read expected')
  }
  expect(chunk.mimeType.startsWith(`${format}/`)).toBe(true)
})

it('browses unregistered and empty projects through the existing file owner without creating an index', async () => {
  const { content, readDirectory } = await prepare()
  for (const name of ['legacy', 'empty', '_publish', '.hidden', 'analytics']) {
    await mkdir(join(workspace, 'outputs', name), { recursive: true })
  }
  await writeFile(join(workspace, 'outputs/loose.md'), 'root loose file')
  await writeFile(
    join(workspace, 'outputs/legacy/.easel.json'),
    JSON.stringify({ title: '旧项目' })
  )
  await writeFile(join(workspace, 'outputs/legacy/_base.mp4'), 'media fixture')
  const root = await content.execute(parseEaselAssetNativeRequest({ action: 'browse' }))
  expect(root.value).toMatchObject({ kind: 'output_directory', path: 'outputs', project: null })
  if (root.value.kind !== 'output_directory') {
    throw new Error('output directory expected')
  }
  expect(root.value.entries.map((entry) => entry.name).sort()).toEqual(['empty', 'legacy'])
  const project = await content.execute({ operation: 'outputs.browse', path: 'outputs/legacy' })
  expect(project.value).toMatchObject({
    project: { title: '旧项目', path: 'outputs/legacy' },
    entries: [{ name: '_base.mp4', isDirectory: false, isSymlink: false }]
  })
  expect(readDirectory).toHaveBeenCalledWith('id:wt-1', 'outputs/legacy')
  expect(
    (await content.execute({ operation: 'outputs.browse', path: 'outputs/empty' })).value
  ).toMatchObject({ entries: [] })
  const fs = await import('node:fs/promises')
  await expect(fs.stat(join(workspace, '.easel-studio'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('preserves recursive counts, original file fields and newest descendant ordering without indexing', async () => {
  const { content } = await prepare()
  for (const path of ['older/nested', 'newer', 'empty']) {
    await mkdir(join(workspace, 'outputs', path), { recursive: true })
  }
  const files = [
    ['older/nested/_base.mp4', 'video', 200],
    ['older/draft.md', 'draft', 100],
    ['older/.hidden', 'hidden', 1000],
    ['newer/result.png', 'image', 300]
  ] as const
  for (const [path, bytes, mtime] of files) {
    await writeFile(join(workspace, 'outputs', path), bytes)
    await utimes(join(workspace, 'outputs', path), mtime, mtime)
  }
  await utimes(join(workspace, 'outputs/empty'), 50, 50)
  const root = (await content.execute({ operation: 'outputs.browse', path: 'outputs' })).value
  if (root.kind !== 'output_directory') {
    throw new Error('Expected directory')
  }
  expect(root.entries.map((entry) => entry.name)).toEqual(['newer', 'older', 'empty'])
  expect(root.entries).toMatchObject([
    { path: 'outputs/newer', type: 'dir', mtime: 300, fileCount: 1 },
    {
      path: 'outputs/older',
      type: 'dir',
      mtime: 200,
      fileCount: 2,
      children: [
        { name: 'draft.md', type: 'file', kind: 'text', size: 5, mtime: 100 },
        {
          name: 'nested',
          fileCount: 1,
          mtime: 200,
          children: [{ path: 'outputs/older/nested/_base.mp4', kind: 'video', size: 5, mtime: 200 }]
        }
      ]
    },
    { path: 'outputs/empty', fileCount: 0, mtime: 50, children: [] }
  ])
})

it('keeps an absent output root empty and never substitutes local data for an SSH owner', async () => {
  const { content, context, readOutputDirectory, readDirectory } = await prepare()
  expect(
    (await content.execute({ operation: 'outputs.browse', path: 'outputs' })).value
  ).toMatchObject({ entries: [] })
  await expect(
    readOutputDirectory({ ...context, executionHostId: 'ssh:fixture' }, 'outputs')
  ).rejects.toThrow('selected local file owner')
  expect(readDirectory).not.toHaveBeenCalled()
})

it.runIf(process.platform !== 'win32')(
  'does not follow directory cycles or expose statistics from escaped file links',
  async () => {
    const { content } = await prepare()
    await mkdir(join(workspace, 'outputs/project'), { recursive: true })
    await writeFile(join(workspace, 'outputs/project/article.md'), 'article')
    await symlink(join(workspace, 'outputs/project'), join(workspace, 'outputs/project/loop'))
    const result = (await content.execute({ operation: 'outputs.browse', path: 'outputs' })).value
    expect(result).toMatchObject({
      entries: [{ name: 'project', fileCount: 1, children: [{ name: 'article.md', size: 7 }] }]
    })
    await writeFile(join(workspace, 'private.txt'), 'private')
    await symlink(join(workspace, 'private.txt'), join(workspace, 'outputs/project/escape.txt'))
    await expect(content.execute({ operation: 'outputs.browse', path: 'outputs' })).rejects.toThrow(
      'outside outputs'
    )
  }
)

it.runIf(process.platform !== 'win32')(
  'rejects a directory symlink outside outputs before listing it',
  async () => {
    const { context, readOutputDirectory, readDirectory } = await prepare()
    await mkdir(join(workspace, 'outputs'))
    await mkdir(join(workspace, 'private'))
    await symlink(join(workspace, 'private'), join(workspace, 'outputs/escape'))
    await expect(readOutputDirectory(context, 'outputs/escape')).rejects.toThrow('outside outputs')
    expect(readDirectory).not.toHaveBeenCalled()
  }
)

it('previews unregistered output bytes through the same file owner', async () => {
  const { content } = await prepare()
  await mkdir(join(workspace, 'outputs/project'), { recursive: true })
  await writeFile(join(workspace, 'outputs/project/article.md'), '原稿正文')
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
    'base64'
  )
  await writeFile(join(workspace, 'outputs/project/image.png'), image)
  expect(
    (await content.execute({ operation: 'outputs.preview', path: 'outputs/project/article.md' }))
      .value
  ).toMatchObject({ kind: 'output_preview', content: '原稿正文', isBinary: false })
  const result = await content.execute(
    parseEaselAssetNativeRequest({ action: 'preview', path: 'outputs/project/image.png' })
  )
  if (result.value.kind !== 'output_preview') {
    throw new Error('output preview expected')
  }
  expect(result.value.mimeType).toBe('image/png')
  expect(Buffer.from(result.value.content, 'base64')).toEqual(image)
})

it('rejects unsafe paths and does not use the local file owner for SSH', async () => {
  const { content } = await prepare()
  for (const path of ['inputs/private', 'outputs/../private', 'outputs/a/../../private']) {
    expect(() => parseEaselAssetNativeRequest({ action: 'browse', path })).toThrow()
  }
  await expect(
    content.execute({ operation: 'outputs.browse', path: 'outputs/missing' })
  ).rejects.toThrow()
  const read = vi.fn()
  const remote = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    resolveContext: async () => ({ path: workspace, executionHostId: 'ssh:fixture' }),
    chooseFiles: async () => [],
    readOutputDirectory: read
  })
  await expect(remote.execute({ operation: 'outputs.browse', path: 'outputs' })).rejects.toThrow(
    'no local fallback'
  )
  expect(read).not.toHaveBeenCalled()
})

it('reads bounded media chunks through the native owner and refuses changed files and escapes', async () => {
  const { content } = await prepare()
  await mkdir(join(workspace, 'outputs/media'), { recursive: true })
  const bytes = Buffer.alloc(140_000, 42)
  const path = 'outputs/media/clip.mp4'
  await writeFile(join(workspace, path), bytes)
  const first = (await content.execute(parseEaselAssetNativeRequest({ action: 'media', path })))
    .value
  expect(first.kind).toBe('output_media')
  if (first.kind !== 'output_media') {
    throw new Error('Expected media')
  }
  expect(first).toMatchObject({
    mimeType: 'video/mp4',
    totalBytes: bytes.length,
    bytesRead: 131_072,
    eof: false
  })
  const last = (
    await content.execute({
      operation: 'outputs.media',
      path,
      offset: first.bytesRead,
      version: first.version
    })
  ).value
  if (last.kind !== 'output_media') {
    throw new Error('Expected media')
  }
  expect(last.eof).toBe(true)
  expect(
    Buffer.concat([
      Buffer.from(first.contentBase64, 'base64'),
      Buffer.from(last.contentBase64, 'base64')
    ])
  ).toEqual(bytes)
  await writeFile(join(workspace, path), Buffer.alloc(140_000, 43))
  await expect(
    content.execute({
      operation: 'outputs.media',
      path,
      offset: first.bytesRead,
      version: first.version
    })
  ).rejects.toThrow('changed')
  await expect(content.execute({ operation: 'outputs.media', path, offset: 1 })).rejects.toThrow(
    'version'
  )
  await expect(
    content.execute({ operation: 'outputs.media', path: 'outputs/../outside.mp4', offset: 0 })
  ).rejects.toThrow()
  await writeFile(join(workspace, 'outside.mp4'), bytes)
  await symlink(join(workspace, 'outside.mp4'), join(workspace, 'outputs/media/escape.mp4'))
  await expect(
    content.execute({ operation: 'outputs.media', path: 'outputs/media/escape.mp4', offset: 0 })
  ).rejects.toThrow('outside')
})

it('rejects media over the preview cap and serves an empty media file exactly', async () => {
  const { content } = await prepare()
  await mkdir(join(workspace, 'outputs/media'), { recursive: true })
  const path = 'outputs/media/sound.mp3'
  await writeFile(join(workspace, path), '')
  expect(
    (await content.execute({ operation: 'outputs.media', path, offset: 0 })).value
  ).toMatchObject({
    kind: 'output_media',
    totalBytes: 0,
    contentBase64: '',
    bytesRead: 0,
    eof: true,
    mimeType: 'audio/mpeg'
  })
  await truncate(join(workspace, path), 64 * 1024 * 1024 + 1)
  await expect(content.execute({ operation: 'outputs.media', path, offset: 0 })).rejects.toThrow(
    '64 MiB'
  )
  await expect(
    content.execute({ operation: 'outputs.media', path: 'outputs/media/a.txt', offset: 0 })
  ).rejects.toThrow('Unsupported')
})

it('resolves HTML and PDF viewer targets through the selected native file owner', async () => {
  const { content } = await prepare()
  await mkdir(join(workspace, 'outputs/docs'), { recursive: true })
  for (const [name, format] of [
    ['report.html', 'html'],
    ['report.pdf', 'pdf']
  ]) {
    const path = `outputs/docs/${name}`
    await writeFile(join(workspace, path), name.endsWith('.html') ? '<h1>Preview</h1>' : '%PDF-1.7')
    const result = await content.execute(parseEaselAssetNativeRequest({ action: 'viewer', path }))
    expect(result.value).toEqual({
      kind: 'output_viewer',
      path,
      format,
      worktreeId: 'wt-1',
      workspacePath: workspace,
      filePath: join(workspace, path)
    })
  }
  await writeFile(join(workspace, 'outside.html'), '<h1>Outside</h1>')
  await symlink(join(workspace, 'outside.html'), join(workspace, 'outputs/docs/escape.html'))
  await expect(
    content.execute({ operation: 'outputs.viewer', path: 'outputs/docs/escape.html' })
  ).rejects.toThrow('outside')
  await expect(
    content.execute({ operation: 'outputs.viewer', path: 'outputs/docs/note.txt' })
  ).rejects.toThrow('Unsupported output viewer type')
})
