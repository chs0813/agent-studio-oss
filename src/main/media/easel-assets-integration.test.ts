import { afterEach, expect, it } from 'vitest'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { NativeChatMessageQueueStore } from '../native-chat/native-chat-message-queue-store'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { ArtifactRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { retainedEaselAssetPaths } from './easel-asset-reference-lookup'
import { createEaselContentOperations } from './easel-content-operations'
import type { EaselExecutionContext } from './easel-module-execution'
import { parseEaselAssetNativeRequest } from './easel-assets-native-tool'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'
import { createRuntimeFileCommands } from '../runtime/orca-runtime-files-test-harness'
import { createEaselOutputFileReaders } from './easel-output-directory'
import { describeNativeSessionPath } from '../native-session/native-session-attachment-validation'
import {
  compileAcpPromptBlocks,
  compileClaudeStreamJsonInput,
  compileCodexInput
} from '../native-session/native-session-attachment-codec'

let workspace = ''
let repository: CollaborationKernelRepository | null = null
afterEach(() => {
  repository?.close()
  repository = null
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
function prepare(root = tmpdir()) {
  workspace = mkdtempSync(join(root, 'studio-assets-host-'))
  mkdirSync(join(workspace, 'outputs/drafts'), { recursive: true })
  repository = new CollaborationKernelRepository(join(workspace, 'kernel.sqlite'))
  return repository
}
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

it('retains imported large media for native viewing and cold-read provider input in the same owner', async () => {
  prepare()
  const owner = join(workspace, 'owner')
  mkdirSync(owner)
  const source = join(workspace, 'selected.mp4')
  writeFileSync(source, 'media target fixture')
  truncateSync(source, 65 * 1024 * 1024)
  const { commands, store } = createRuntimeFileCommands({ path: owner })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: owner })
  })
  const { readOutputViewer } = createEaselOutputFileReaders(commands)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: owner, executionHostId: 'local', worktreeId: 'wt-1' }),
    chooseFiles: async () => [source],
    readOutputViewer
  })
  const imported = await content.importFiles()
  if (imported.value.kind !== 'assets') {
    throw new Error('Imported asset expected')
  }
  const item = imported.value.items[0]
  expect(item.byteLength).toBe(65 * 1024 * 1024)
  expect(item.path).toMatch(/^outputs\/_inbox\/studio-assets\//)
  expect(item.sha256).toBe(`sha256:${sha(source)}`)
  const result = await content.execute({ operation: 'outputs.viewer', path: item.path })
  expect(result.value).toEqual({
    kind: 'output_viewer',
    path: item.path,
    format: 'video',
    worktreeId: 'wt-1',
    workspacePath: owner,
    filePath: join(owner, item.path)
  })
  expect(result.value).not.toHaveProperty('contentBase64')

  rmSync(source)
  const attachment = await describeNativeSessionPath(join(owner, item.path))
  if (attachment.kind !== 'file') {
    throw new Error('Imported video file attachment expected')
  }
  const queuePath = join(workspace, 'imported-attachment-queue.sqlite')
  const queue = new NativeChatMessageQueueStore(queuePath)
  try {
    queue.insert('imported-asset-scope', {
      id: 'imported-asset-message',
      hostKey: 'local',
      binding: { agent: 'codex', sessionId: 'fixture-session', cwd: owner },
      idempotencyKey: 'imported-asset-intent',
      text: 'Inspect the imported media.',
      attachments: [attachment],
      status: 'queued',
      createdAt: 'now',
      updatedAt: 'now'
    })
  } finally {
    queue.close()
  }
  const restartedQueue = new NativeChatMessageQueueStore(queuePath)
  try {
    const message = restartedQueue.get('imported-asset-message')
    if (!message?.attachments) {
      throw new Error('Cold-read imported attachment expected')
    }
    expect(message.attachments).toEqual([attachment])
    expect(message.binding.cwd).toBe(owner)
    const prompt = `${message.text}\n\n[Local file: ${attachment.name}] ${attachment.path}`
    expect(compileCodexInput(message.text, message.attachments)).toEqual([
      { type: 'text', text: prompt, text_elements: [] },
      { type: 'mention', name: attachment.name, path: attachment.path }
    ])
    await expect(compileAcpPromptBlocks(message.text, message.attachments)).resolves.toEqual([
      { type: 'text', text: prompt }
    ])
    const claude = await compileClaudeStreamJsonInput(message.text, message.attachments)
    expect(JSON.parse(claude)).toEqual({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: prompt }] }
    })
    expect(`sha256:${sha(attachment.path)}`).toBe(item.sha256)
  } finally {
    restartedQueue.close()
  }
})

it('imports actual native selections into the pinned owner and reads them after a process restart', async () => {
  prepare()
  const owner = join(workspace, 'owner-a')
  const other = join(workspace, 'owner-b')
  mkdirSync(owner)
  mkdirSync(other)
  const source = join(workspace, 'selected.txt')
  writeFileSync(source, 'native picker grants this source only')
  let focused = owner
  const input = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: focused, executionHostId: 'local' as const }),
    chooseFiles: async () => {
      focused = other
      return [source]
    }
  }
  const result = await createEaselContentOperations(input).importFiles()
  if (result.value.kind !== 'assets') {
    throw new Error('Imported assets expected')
  }
  const item = result.value.items[0]
  expect(item?.sha256).toBe(`sha256:${sha(source)}`)
  expect(readFileSync(join(owner, item.path), 'utf8')).toBe(readFileSync(source, 'utf8'))
  expect(() => readFileSync(join(other, '.easel-studio/assets.json'))).toThrow()
  focused = owner
  const restarted = await createEaselContentOperations(input).execute({
    operation: 'assets.list',
    archived: false,
    offset: 0
  })
  if (restarted.value.kind !== 'assets') {
    throw new Error('Cold-read assets expected')
  }
  expect(restarted.value.items).toEqual(result.value.items)
  const escaped = await createEaselContentOperations(input).execute({
    operation: 'assets.import',
    paths: [source]
  })
  if (escaped.value.kind !== 'assets') {
    throw new Error('Failed import expected')
  }
  expect(escaped.value.items).toEqual([])
  expect(escaped.value.failures).toHaveLength(1)
  expect(readFileSync(source, 'utf8')).toBe('native picker grants this source only')
})

it.runIf(process.platform === 'darwin').each(['/tmp', '/private/tmp'])(
  'protects historical public-path references with canonical context under %s',
  (root) => {
    const repo = prepare(root)
    const canonical = realpathSync.native(workspace)
    const historical = canonical.replace(/^\/private\/tmp\//, '/tmp/')
    expect(historical).not.toBe(canonical)
    expect(realpathSync.native(historical)).toBe(canonical)
    const file = join(workspace, 'outputs/drafts/retained.md')
    writeFileSync(file, '同一物理文件的历史引用')
    repo.putArtifactMetadata({
      schemaVersion: 1,
      artifactId: 'historical-aliased',
      scope: { kind: 'workflow', id: 'retained-workflow' },
      uri: pathToFileURL(join(historical, 'outputs/drafts/retained.md')).href,
      mediaType: 'text/plain',
      sha256: sha(file),
      createdAt: '2026-10-11T00:00:00.000Z'
    })
    expect(
      retainedEaselAssetPaths(
        { path: canonical, executionHostId: 'local' },
        ['outputs/drafts/retained.md'],
        {
          repository: repo,
          queueDatabasePath: join(workspace, 'absent-queue.sqlite'),
          store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
        }
      )
    ).toEqual(['outputs/drafts/retained.md'])
    expect(readFileSync(file, 'utf8')).toBe('同一物理文件的历史引用')
  }
)

it('protects original artifact URIs when the owning workspace is a directory alias', () => {
  const repo = prepare()
  const file = join(workspace, 'outputs/drafts/retained.md')
  writeFileSync(file, '保留原文件')
  const alias = join(workspace, 'workspace-alias')
  symlinkSync(workspace, alias, process.platform === 'win32' ? 'junction' : 'dir')
  repo.putArtifactMetadata({
    schemaVersion: 1,
    artifactId: 'aliased-retained',
    scope: { kind: 'workflow', id: 'retained-workflow' },
    uri: pathToFileURL(join(alias, 'outputs/drafts/retained.md')).href,
    mediaType: 'text/plain',
    sha256: sha(file),
    createdAt: '2026-10-11T00:00:00.000Z'
  })
  const deps = {
    repository: repo,
    queueDatabasePath: join(workspace, 'absent-queue.sqlite'),
    store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
  }
  expect(
    retainedEaselAssetPaths(
      { path: alias, executionHostId: 'local' },
      ['outputs/drafts/retained.md'],
      deps
    )
  ).toEqual(['outputs/drafts/retained.md'])
  const outside = mkdtempSync(join(tmpdir(), 'studio-assets-outside-'))
  try {
    writeFileSync(join(outside, 'retained.md'), '外部文件')
    symlinkSync(
      outside,
      join(workspace, 'outputs/escape'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    expect(() =>
      retainedEaselAssetPaths(
        { path: alias, executionHostId: 'local' },
        ['outputs/escape/retained.md'],
        deps
      )
    ).toThrow('outside its execution workspace')
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
  expect(readFileSync(file, 'utf8')).toBe('保留原文件')
})

// Six opaque provider identifiers exercise the original Store format, not live Agent execution.
it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  'protects retained %s queue references without changing the queue or starting a session',
  (agent) => {
    const repo = prepare()
    const file = join(workspace, 'outputs/drafts/xhs-20261011.md')
    writeFileSync(file, '原生保留文件')
    const uri = pathToFileURL(file).href
    const queuePath = join(workspace, 'queue.sqlite')
    const queue = new NativeChatMessageQueueStore(queuePath)
    queue.insert('fixture-scope', {
      id: 'fixture-item',
      hostKey: 'local',
      binding: { agent, sessionId: 'fixture-session', cwd: workspace },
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
          mediaType: 'text/plain',
          sha256: `sha256:${sha(file)}`
        })
      ]
    })
    queue.close()
    const before = sha(queuePath)
    const result = retainedEaselAssetPaths(
      { path: workspace, executionHostId: 'local' },
      ['outputs/drafts/xhs-20261011.md'],
      {
        repository: repo,
        queueDatabasePath: queuePath,
        store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
      }
    )
    expect(result).toEqual(['outputs/drafts/xhs-20261011.md'])
    expect(sha(queuePath)).toBe(before)
  }
)

it('runs the public archive through original references, keeps protected bytes and moves only the approved candidate', async () => {
  const repo = prepare()
  const protectedFile = join(workspace, 'outputs/drafts/xhs-20261011.md')
  const movable = join(workspace, 'outputs/drafts/weibo-20261011.md')
  writeFileSync(protectedFile, '原工作流保留报告')
  writeFileSync(movable, '可整理素材')
  const metadata = {
    schemaVersion: 1,
    artifactId: 'retained',
    scope: { kind: 'workflow', id: 'retained-workflow' },
    uri: pathToFileURL(protectedFile).href,
    mediaType: 'text/plain',
    sha256: sha(protectedFile),
    createdAt: '2026-10-11T00:00:00.000Z'
  }
  repo.putArtifactMetadata(metadata)
  const lookup = (context: EaselExecutionContext, paths: readonly string[]) =>
    retainedEaselAssetPaths(context, paths, {
      repository: repo,
      queueDatabasePath: join(workspace, 'absent-queue.sqlite'),
      store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
    })
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => [],
    retainedAssetPaths: lookup
  })
  const preview = await content.execute(
    parseEaselAssetNativeRequest({ action: 'archive', path: 'drafts' })
  )
  if (preview.value.kind !== 'asset_archive') {
    throw new Error('archive preview expected')
  }
  expect(preview.value.referenceCheck).toBe('verified')
  expect(preview.value.items.map((item) => item.status).sort()).toEqual(['move', 'protected'])
  const applied = await content.execute(
    parseEaselAssetNativeRequest({
      action: 'archive',
      path: 'drafts',
      apply: true,
      expectedPlanHash: preview.value.planHash
    })
  )
  if (applied.value.kind !== 'asset_archive') {
    throw new Error('archive result expected')
  }
  expect(applied.value.moved).toBe(1)
  expect(sha(protectedFile)).toBe(metadata.sha256)
  expect(repo.getArtifactMetadata('retained')).toEqual(metadata)
  expect(
    readFileSync(join(workspace, 'outputs/2026-10-11/weibo/text/weibo-20261011.md'), 'utf8')
  ).toBe('可整理素材')
})

it.each([
  { action: 'list', since: '2026-02-30' },
  { action: 'search', until: '2026-13-01' },
  { action: 'report', since: 7 },
  { action: 'archive', apply: true },
  { action: 'archive', _referenceCheckVerified: true },
  { action: 'archive', _protectedPaths: [] },
  { action: 'tag', id: 'a'.repeat(32), managedAgentId: 'override' },
  { action: 'search', workspace: '/outside' }
])('refuses caller approval/owner injection or missing concrete preview: %j', (request) => {
  expect(() => parseEaselAssetNativeRequest(request)).toThrow()
})

it('refuses physical moves without original reference readers and when retained references change after preview', async () => {
  const repo = prepare()
  const file = join(workspace, 'outputs/drafts/weibo-20261011.md')
  writeFileSync(file, '保留原字节')
  const input = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
    chooseFiles: async () => []
  }
  const unavailable = createEaselContentOperations(input)
  const rawPreview = await unavailable.execute(parseEaselAssetNativeRequest({ action: 'archive' }))
  if (rawPreview.value.kind !== 'asset_archive') {
    throw new Error('Archive preview expected')
  }
  expect(rawPreview.value.referenceCheck).toBe('unavailable')
  await expect(
    unavailable.execute(
      parseEaselAssetNativeRequest({
        action: 'archive',
        apply: true,
        expectedPlanHash: rawPreview.value.planHash
      })
    )
  ).rejects.toThrow('Original retained artifact readers are unavailable')
  const content = createEaselContentOperations({
    ...input,
    retainedAssetPaths: (context, paths) =>
      retainedEaselAssetPaths(context, paths, {
        repository: repo,
        queueDatabasePath: join(workspace, 'absent-queue.sqlite'),
        store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
      })
  })
  const preview = await content.execute(parseEaselAssetNativeRequest({ action: 'archive' }))
  if (preview.value.kind !== 'asset_archive') {
    throw new Error('Archive preview expected')
  }
  repo.putArtifactMetadata({
    schemaVersion: 1,
    artifactId: 'late-retained',
    scope: { kind: 'workflow', id: 'retained' },
    uri: pathToFileURL(file).href,
    mediaType: 'text/plain',
    sha256: sha(file),
    createdAt: '2026-10-11T00:00:00.000Z'
  })
  await expect(
    content.execute(
      parseEaselAssetNativeRequest({
        action: 'archive',
        apply: true,
        expectedPlanHash: preview.value.planHash
      })
    )
  ).rejects.toThrow('Archive plan changed')
  expect(readFileSync(file, 'utf8')).toBe('保留原字节')
})

it('passes date ranges through each strict native read action to the shared original filter', async () => {
  prepare()
  for (const day of ['10', '11', '12']) {
    writeFileSync(join(workspace, `outputs/drafts/xhs-note-202610${day}.md`), '摄影三脚架素材')
  }
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  await content.execute(parseEaselAssetNativeRequest({ action: 'scan' }))
  for (const action of ['list', 'search', 'report']) {
    const result = await content.execute(
      parseEaselAssetNativeRequest({
        action,
        since: '2026-10-11',
        until: '2026-10-11'
      })
    )
    if (result.value.kind !== 'assets' && result.value.kind !== 'asset_report') {
      throw new Error('Filtered assets or report expected')
    }
    expect(result.value.total).toBe(1)
  }
})
