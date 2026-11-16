import { afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'
import {
  easelContentReadSchema,
  easelContentWriteSchema
} from '../../shared/media/easel-content-requests'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RuntimeFileCommands } from '../runtime/orca-runtime-files'
import { createRuntimeFileCommands } from '../runtime/orca-runtime-files-test-harness'
import { createEaselOutputFileReaders } from './easel-output-directory'
import { createEaselContentOperations } from './easel-content-operations'
import { retainedEaselAssetPaths } from './easel-asset-reference-lookup'
import { NativeChatMessageQueueStore } from '../native-chat/native-chat-message-queue-store'
import { readNativeQueueArtifactUris } from '../native-chat/native-chat-queue-artifact-lookup'
import { ArtifactRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { parseEaselAssetNativeRequest } from './easel-assets-native-tool'
import type { EaselExecutionContext } from './easel-module-execution'

let workspace = ''
let repository: CollaborationKernelRepository | null = null
afterEach(async () => {
  repository?.close()
  repository = null
  if (workspace) {
    await rm(workspace, { recursive: true, force: true })
  }
})

async function prepare() {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-output-delete-')))
  await mkdir(join(workspace, 'outputs/project'), { recursive: true })
  const repo = new CollaborationKernelRepository(join(workspace, 'kernel.sqlite'))
  repository = repo
  const { commands, store } = createRuntimeFileCommands({ path: workspace })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: workspace })
  })
  const deletePath = vi.fn((...args: Parameters<RuntimeFileCommands['deleteFileExplorerPath']>) =>
    commands.deleteFileExplorerPath(...args)
  )
  const context = { path: workspace, executionHostId: 'local' as const, worktreeId: 'wt-1' }
  const retainedPaths = vi.fn((selected: EaselExecutionContext, paths: readonly string[]) =>
    retainedEaselAssetPaths(selected, paths, {
      repository: repo,
      queueDatabasePath: join(workspace, 'absent-queue.sqlite'),
      store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
    })
  )
  const input = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    resolveContext: async () => context,
    chooseFiles: async () => [],
    retainedAssetPaths: retainedPaths,
    ...createEaselOutputFileReaders({
      readFileExplorerDir: (selector, path) => commands.readFileExplorerDir(selector, path),
      readFileExplorerPreview: (selector, path) => commands.readFileExplorerPreview(selector, path),
      statRuntimeFile: (selector, path) => commands.statRuntimeFile(selector, path),
      deleteFileExplorerPath: deletePath
    })
  }
  return {
    input,
    content: createEaselContentOperations(input),
    deletePath,
    retainedPaths,
    repo,
    context
  }
}

const deletion = (path: string) =>
  parseEaselAssetNativeRequest({ action: 'delete', path, expectedWorktreeId: 'wt-1' })

it('deletes a file and an unregistered project through the existing local file owner', async () => {
  const { content, deletePath, retainedPaths } = await prepare()
  const path = 'outputs/project/article.md'
  await writeFile(join(workspace, path), 'original')
  expect((await content.execute(deletion(path))).value).toMatchObject({
    kind: 'output_deleted',
    ok: true,
    deleted: path,
    type: 'file'
  })
  await expect(stat(join(workspace, path))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(deletePath).toHaveBeenCalledWith('id:wt-1', path, false, undefined, undefined, 'local')
  await mkdir(join(workspace, 'outputs/project/nested'))
  await writeFile(join(workspace, 'outputs/project/nested/.hidden'), 'hidden')
  expect((await content.execute(deletion('outputs/project'))).value).toMatchObject({
    deleted: 'outputs/project',
    type: 'dir'
  })
  expect(retainedPaths.mock.calls.at(-1)?.[1]).toEqual(['outputs/project'])
  await expect(stat(join(workspace, 'outputs/project'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('protects a retained hidden descendant using the actual original artifact registry reader', async () => {
  const { content, repo, deletePath } = await prepare()
  const path = 'outputs/project/.report.json'
  const file = join(workspace, path)
  await writeFile(file, 'retained')
  repo.putArtifactMetadata({
    schemaVersion: 1,
    artifactId: 'retained',
    scope: { kind: 'workflow', id: 'source' },
    uri: pathToFileURL(file).href,
    mediaType: 'application/json',
    sha256: createHash('sha256').update('retained').digest('hex'),
    createdAt: '2026-10-14T00:00:00.000Z'
  })
  await expect(content.execute(deletion('outputs/project'))).rejects.toThrow('retained')
  expect(await readFile(file, 'utf8')).toBe('retained')
  expect(deletePath).not.toHaveBeenCalled()
})

it('protects queued descendant receipts with a scoped, read-only prefix query', async () => {
  const { input, repo, context, deletePath } = await prepare()
  const file = join(workspace, 'outputs/project/.report.json')
  await writeFile(file, 'queued')
  const uri = pathToFileURL(file).href
  const queuePath = join(workspace, 'queue.sqlite')
  const queue = new NativeChatMessageQueueStore(queuePath)
  queue.insert('fixture-scope', {
    id: 'fixture-item',
    hostKey: 'local',
    binding: { agent: 'codex', sessionId: 'fixture-session', cwd: workspace },
    idempotencyKey: 'fixture-intent',
    text: '',
    status: 'completed',
    createdAt: 'now',
    updatedAt: 'now',
    artifactRefs: [
      ArtifactRefSchema.parse({
        schemaVersion: 1,
        refId: 'fixture-artifact',
        kind: 'studio_file',
        scope: { kind: 'task', id: 'fixture-task' },
        uri,
        mediaType: 'application/json',
        sha256: `sha256:${createHash('sha256').update('queued').digest('hex')}`
      })
    ]
  })
  queue.close()
  const before = createHash('sha256')
    .update(await readFile(queuePath))
    .digest('hex')
  expect(
    readNativeQueueArtifactUris(
      queuePath,
      [],
      [`${pathToFileURL(join(workspace, 'outputs/project')).href}/`]
    )
  ).toEqual([uri])
  const content = createEaselContentOperations({
    ...input,
    retainedAssetPaths: (_selected, paths) =>
      retainedEaselAssetPaths(context, paths, {
        repository: repo,
        queueDatabasePath: queuePath,
        store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
      })
  })
  await expect(content.execute(deletion('outputs/project'))).rejects.toThrow('retained')
  expect(
    createHash('sha256')
      .update(await readFile(queuePath))
      .digest('hex')
  ).toBe(before)
  expect(await readFile(file, 'utf8')).toBe('queued')
  expect(deletePath).not.toHaveBeenCalled()
})

it('treats prefix characters literally and never protects a similarly named sibling directory', async () => {
  const { content, repo } = await prepare()
  await mkdir(join(workspace, 'outputs/project%_'))
  await mkdir(join(workspace, 'outputs/project%_-sibling'))
  const file = join(workspace, 'outputs/project%_-sibling/report.json')
  await writeFile(file, 'neighbor')
  const uri = pathToFileURL(file).href
  repo.putArtifactMetadata({
    schemaVersion: 1,
    artifactId: 'neighbor',
    scope: { kind: 'workflow', id: 'source' },
    uri,
    mediaType: 'application/json',
    sha256: createHash('sha256').update('neighbor').digest('hex'),
    createdAt: '2026-10-14T00:00:00.000Z'
  })
  expect(
    repo.getReferencedArtifactUris(
      [],
      [`${pathToFileURL(join(workspace, 'outputs/project%_')).href}/`]
    )
  ).toEqual([])
  expect(repo.getReferencedArtifactUris([uri])).toEqual([uri])
  await content.execute(deletion('outputs/project%_'))
  expect(await readFile(file, 'utf8')).toBe('neighbor')
})

it('keeps deletion out of the read-only contract and protects system output paths', async () => {
  await prepare()
  const request = {
    operation: 'outputs.delete',
    path: 'outputs/project/file.md',
    expectedWorktreeId: 'wt-1'
  }
  expect(easelContentReadSchema.safeParse(request).success).toBe(false)
  expect(easelContentWriteSchema.safeParse(request).success).toBe(true)
  for (const path of [
    'outputs',
    'outputs/_login/key.json',
    'outputs/.state',
    'outputs/analytics/data.json',
    'outputs/WeChat/data.json',
    'outputs/../private',
    'private'
  ]) {
    expect(() => deletion(path)).toThrow()
  }
})

it('refuses stale workspace expectations and an SSH owner without invoking deletion', async () => {
  const { input, context, deletePath } = await prepare()
  const path = 'outputs/project/file.md'
  await writeFile(join(workspace, path), 'keep')
  const changed = createEaselContentOperations({
    ...input,
    resolveContext: async () => ({ ...context, worktreeId: 'wt-2' })
  })
  await expect(changed.execute(deletion(path))).rejects.toThrow('Output owner changed')
  const remote = createEaselContentOperations({
    ...input,
    resolveContext: async () => ({ ...context, executionHostId: 'ssh:fixture' })
  })
  await expect(remote.execute(deletion(path))).rejects.toThrow('no local fallback')
  expect(await readFile(join(workspace, path), 'utf8')).toBe('keep')
  expect(deletePath).not.toHaveBeenCalled()
})

it('refuses unavailable reference readers, missing targets and missing envelope sources before deleting', async () => {
  const { input, deletePath } = await prepare()
  const path = 'outputs/project/file.md'
  await writeFile(join(workspace, path), 'keep')
  const unavailable = createEaselContentOperations({ ...input, retainedAssetPaths: undefined })
  await expect(unavailable.execute(deletion(path))).rejects.toThrow('retained artifact readers')
  const missingBundle = createEaselContentOperations({
    ...input,
    bundleRoot: join(workspace, 'missing-bundle')
  })
  await expect(missingBundle.execute(deletion(path))).rejects.toThrow()
  await expect(
    createEaselContentOperations(input).execute(deletion('outputs/project/missing'))
  ).rejects.toThrow()
  expect(await readFile(join(workspace, path), 'utf8')).toBe('keep')
  expect(deletePath).not.toHaveBeenCalled()
})

it.runIf(process.platform !== 'win32')(
  'deletes a project containing outside and dangling links without touching their targets',
  async () => {
    const { content } = await prepare()
    const file = join(workspace, 'private.txt')
    await writeFile(file, 'keep outside')
    await symlink(file, join(workspace, 'outputs/project/outside.txt'))
    await symlink(join(workspace, 'missing'), join(workspace, 'outputs/project/dangling'))
    await content.execute(deletion('outputs/project'))
    expect(await readFile(file, 'utf8')).toBe('keep outside')
    await expect(stat(join(workspace, 'outputs/project'))).rejects.toMatchObject({ code: 'ENOENT' })
  }
)

it.runIf(process.platform !== 'win32')(
  'protects retained descendants reached through a directory alias',
  async () => {
    const { content, repo, deletePath } = await prepare()
    await mkdir(join(workspace, 'outputs/original'))
    await writeFile(join(workspace, 'outputs/original/report.json'), 'retained')
    await symlink(join(workspace, 'outputs/original'), join(workspace, 'outputs/project/alias'))
    const uri = pathToFileURL(join(workspace, 'outputs/project/alias/report.json')).href
    repo.putArtifactMetadata({
      schemaVersion: 1,
      artifactId: 'alias-retained',
      scope: { kind: 'workflow', id: 'source' },
      uri,
      mediaType: 'application/json',
      sha256: createHash('sha256').update('retained').digest('hex'),
      createdAt: '2026-10-14T00:00:00.000Z'
    })
    await expect(content.execute(deletion('outputs/project/alias'))).rejects.toThrow('retained')
    expect(await readFile(join(workspace, 'outputs/project/alias/report.json'), 'utf8')).toBe(
      'retained'
    )
    expect(deletePath).not.toHaveBeenCalled()
  }
)

it.runIf(process.platform !== 'win32')(
  'protects canonical system aliases and outside links, and unlinks a valid file alias',
  async () => {
    const { content, deletePath } = await prepare()
    await mkdir(join(workspace, 'outputs/_login'))
    await writeFile(join(workspace, 'outputs/_login/key.json'), 'system')
    await symlink(
      join(workspace, 'outputs/_login/key.json'),
      join(workspace, 'outputs/project/key.json')
    )
    await expect(content.execute(deletion('outputs/project/key.json'))).rejects.toThrow('protected')
    await writeFile(join(workspace, 'private.txt'), 'private')
    await symlink(join(workspace, 'private.txt'), join(workspace, 'outputs/project/outside.txt'))
    await expect(content.execute(deletion('outputs/project/outside.txt'))).rejects.toThrow(
      'outside outputs'
    )
    expect(deletePath).not.toHaveBeenCalled()
    await writeFile(join(workspace, 'outputs/project/original.md'), 'keep target')
    await symlink(
      join(workspace, 'outputs/project/original.md'),
      join(workspace, 'outputs/project/alias.md')
    )
    await content.execute(deletion('outputs/project/alias.md'))
    expect(await readFile(join(workspace, 'outputs/project/original.md'), 'utf8')).toBe(
      'keep target'
    )
    await expect(realpath(join(workspace, 'outputs/project/alias.md'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
  }
)
