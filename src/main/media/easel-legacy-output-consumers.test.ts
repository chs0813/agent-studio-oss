import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'
import { DOC_PREVIEW_PATH_AUTHORIZATION_ERROR } from '../../shared/doc-preview-file-access'
import { createRuntimeFileCommands } from '../runtime/orca-runtime-files-test-harness'

it('preserves unregistered legacy output bytes and reads fresh versions through the existing file owner', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-legacy-output-consumer-')))
  const project = join(root, 'outputs', 'legacy-project')
  const metadata = JSON.stringify({
    title: '旧项目',
    cover: 'cover.png',
    deliverables: ['article.md'],
    tags: ['历史']
  })
  const article = '原稿：保留原文件和来源。\n'
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
    'base64'
  )
  const files = {
    '.easel.json': metadata,
    'article.md': article,
    'index.html': '<p>第一版</p>',
    'cover.png': image
  }
  const { commands, store } = createRuntimeFileCommands({ path: root })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: root })
  })
  try {
    await mkdir(project, { recursive: true })
    await mkdir(join(root, 'outputs/shared'), { recursive: true })
    await writeFile(join(root, 'outputs/shared/cover.png'), image)
    for (const [name, bytes] of Object.entries(files)) {
      await writeFile(join(project, name), bytes)
    }
    expect(await commands.readFileExplorerDir('id:wt-1', 'outputs')).toContainEqual({
      name: 'legacy-project',
      isDirectory: true,
      isSymlink: false
    })
    expect(
      (await commands.readFileExplorerDir('id:wt-1', 'outputs/legacy-project')).map(
        (row) => row.name
      )
    ).toEqual(expect.arrayContaining(Object.keys(files)))
    expect(
      await commands.readMobileFile('id:wt-1', 'outputs/legacy-project/article.md')
    ).toMatchObject({ content: article, truncated: false })
    expect(
      await commands.readFileExplorerPreview('id:wt-1', 'outputs/legacy-project/.easel.json')
    ).toEqual({ content: metadata, isBinary: false })
    const preview = await commands.readFileExplorerPreview(
      'id:wt-1',
      'outputs/legacy-project/cover.png'
    )
    expect(preview).toMatchObject({ isBinary: true, mimeType: 'image/png' })
    expect(Buffer.from(preview.content, 'base64')).toEqual(image)
    const shared = await commands.readDocPreviewFile(
      'id:wt-1',
      'outputs/shared/cover.png',
      'outputs/legacy-project/index.html',
      'outputs',
      []
    )
    expect(Buffer.from(shared.content, 'base64')).toEqual(image)
    expect(
      await commands.readDocPreviewFile(
        'id:wt-1',
        'outputs/legacy-project/index.html',
        'outputs/legacy-project/index.html',
        'outputs',
        []
      )
    ).toEqual({ content: '<p>第一版</p>', isBinary: false })
    await writeFile(join(project, 'index.html'), '<p>第二版</p>')
    expect(
      await commands.readDocPreviewFile(
        'id:wt-1',
        'outputs/legacy-project/index.html',
        'outputs/legacy-project/index.html',
        'outputs',
        []
      )
    ).toEqual({ content: '<p>第二版</p>', isBinary: false })
    for (const name of ['.easel.json', 'article.md', 'cover.png']) {
      expect(await readFile(join(project, name))).toEqual(Buffer.from(files[name]))
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('retains the outputs root boundary for legacy HTML resources', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-legacy-output-consumer-')))
  const { commands, store } = createRuntimeFileCommands({ path: root })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: root })
  })
  try {
    await mkdir(join(root, 'outputs/project'), { recursive: true })
    await writeFile(join(root, 'outputs/project/index.html'), '<p>合法入口</p>')
    await writeFile(join(root, 'outside.txt'), '工作区其他文件不能冒充此项目资源')
    await expect(
      commands.readDocPreviewFile(
        'id:wt-1',
        'outside.txt',
        'outputs/project/index.html',
        'outputs',
        []
      )
    ).rejects.toThrow(DOC_PREVIEW_PATH_AUTHORIZATION_ERROR)
    await expect(commands.readMobileFile('id:wt-1', '../outside.txt')).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
