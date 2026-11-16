// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  call: vi.fn(),
  actions: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.actions.set(id, handler),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  mocks.actions.clear()
  vi.resetModules()
})

async function load() {
  document.body.innerHTML = readFileSync(
    join(process.cwd(), 'resources/plugins/launch/agent-studio.easel/frontend/content-panels.html'),
    'utf8'
  )
  mocks.content.mockImplementation(async (operation: string, request: { path: string }) => {
    if (operation === 'outputs.preview') {
      return {
        kind: 'output_preview',
        path: request.path,
        isBinary: false,
        content: '<script>原 HTML 源码</script>'
      }
    }
    return {
      kind: 'output_directory',
      path: request.path,
      worktreeId: 'wt-1',
      project:
        request.path === 'outputs'
          ? null
          : {
              title: '未登记旧项目',
              summary: '直接读取原文件',
              deliverablePaths: ['outputs/legacy/article.html']
            },
      entries:
        request.path === 'outputs'
          ? [{ name: 'legacy', isDirectory: true, isSymlink: false }]
          : [{ name: 'article.html', isDirectory: false, isSymlink: false }]
    }
  })
  mocks.call.mockResolvedValue({ ok: true, value: { previewDataUrl: null } })
  return import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/outputs-panel.js')
}

it('shows recursive project counts, file bytes and modification time from the shared catalogue', async () => {
  const panel = await load()
  mocks.content.mockResolvedValue({
    kind: 'output_directory',
    path: 'outputs',
    project: null,
    entries: [
      { name: 'project', isDirectory: true, fileCount: 2, mtime: 200 },
      { name: 'image.png', isDirectory: false, size: 5, mtime: 100 }
    ]
  })
  await panel.refreshOutputs()
  const buttons = [...document.querySelectorAll('#output-list button[data-output-open]')]
  expect(buttons[0]?.textContent).toContain('project · 2 个文件')
  expect(buttons[1]?.textContent).toContain('image.png · 5 字节')
  expect(buttons[0]?.textContent).toContain(new Date(200_000).toLocaleString())
  expect(buttons[1]?.textContent).toContain(new Date(100_000).toLocaleString())
})

it('requires explicit confirmation, supports cancellation and refreshes after a correlated deletion', async () => {
  const panel = await load()
  let deleted = false
  mocks.content.mockImplementation(async (operation: string) => {
    if (operation === 'outputs.delete') {
      deleted = true
      return { kind: 'output_deleted', deleted: 'outputs/legacy', ok: true, type: 'dir' }
    }
    return {
      kind: 'output_directory',
      path: 'outputs',
      worktreeId: 'wt-1',
      project: null,
      entries: deleted ? [] : [{ name: 'legacy', isDirectory: true, isSymlink: false }]
    }
  })
  await panel.refreshOutputs()
  document.querySelector<HTMLButtonElement>('[data-output-delete]')?.click()
  expect(document.getElementById('output-delete-target')?.textContent).toContain(
    'outputs/legacy 及其全部内容'
  )
  expect(deleted).toBe(false)
  await mocks.actions.get('output-delete-cancel')?.()
  expect(document.getElementById('output-delete-confirmation')?.hidden).toBe(true)
  expect(deleted).toBe(false)
  document.querySelector<HTMLButtonElement>('[data-output-delete]')?.click()
  await mocks.actions.get('output-delete-confirm')?.()
  expect(mocks.content).toHaveBeenCalledWith('outputs.delete', {
    path: 'outputs/legacy',
    expectedWorktreeId: 'wt-1'
  })
  expect(document.querySelectorAll('#output-list button')).toHaveLength(0)
  expect(document.getElementById('output-delete-confirmation')?.hidden).toBe(true)
})

it('clears failed deletion intent and keeps old browsing DTOs usable without enabling deletion', async () => {
  const panel = await load()
  await panel.refreshOutputs()
  document.querySelector<HTMLButtonElement>('[data-output-delete]')?.click()
  mocks.content.mockResolvedValueOnce({ kind: 'output_deleted', deleted: 'outputs/another' })
  await expect(mocks.actions.get('output-delete-confirm')?.()).rejects.toThrow('不可核验')
  expect(document.getElementById('output-delete-confirmation')?.hidden).toBe(true)
  expect(document.getElementById('output-list')?.getAttribute('aria-busy')).toBe('false')
  const calls = mocks.content.mock.calls.length
  await mocks.actions.get('output-delete-confirm')?.()
  expect(mocks.content.mock.calls).toHaveLength(calls)
  mocks.content.mockResolvedValue({
    kind: 'output_directory',
    path: 'outputs',
    project: null,
    entries: [{ name: 'legacy', isDirectory: true, isSymlink: false }]
  })
  await panel.refreshOutputs()
  expect(document.querySelector('[data-output-delete]')).toBeNull()
  expect(document.querySelector('[data-output-open]')).not.toBeNull()
})

it('distinguishes a successful deletion from a later directory refresh failure', async () => {
  const panel = await load()
  await panel.refreshOutputs()
  document.querySelector<HTMLButtonElement>('[data-output-delete]')?.click()
  mocks.content.mockResolvedValueOnce({ kind: 'output_deleted', deleted: 'outputs/legacy' })
  mocks.content.mockRejectedValueOnce(new Error('reader unavailable'))
  await expect(mocks.actions.get('output-delete-confirm')?.()).rejects.toThrow(
    '已删除，但目录刷新失败'
  )
  expect(document.getElementById('output-delete-confirmation')?.hidden).toBe(true)
  expect(
    mocks.content.mock.calls.filter(([operation]) => operation === 'outputs.delete')
  ).toHaveLength(1)
})

it('navigates original project directories and previews raw HTML without executing it', async () => {
  const panel = await load()
  await panel.refreshOutputs()
  const project = document.querySelector<HTMLButtonElement>('#output-list button')
  project?.click()
  await vi.waitFor(() =>
    expect(document.getElementById('asset-detail')?.textContent).toContain('未登记旧项目')
  )
  expect(document.getElementById('output-path')?.textContent).toBe('outputs/legacy')
  expect(document.getElementById('asset-detail')?.textContent).toContain(
    '成品：outputs/legacy/article.html'
  )
  document.querySelector<HTMLButtonElement>('#output-list button')?.click()
  await vi.waitFor(() =>
    expect(document.getElementById('asset-detail')?.textContent).toContain(
      '<script>原 HTML 源码</script>'
    )
  )
  expect(document.getElementById('asset-detail')?.textContent).toContain('未登记旧项目')
  expect(document.getElementById('asset-detail')?.querySelector('script')).toBeNull()
  await mocks.actions.get('output-up')?.()
  expect(document.getElementById('output-path')?.textContent).toBe('outputs')
  expect(mocks.content).not.toHaveBeenCalledWith('assets.scan', expect.anything())
})

it('preserves the current directory when a child cannot be read', async () => {
  const panel = await load()
  await panel.refreshOutputs()
  mocks.content.mockRejectedValueOnce(new Error('Directory unavailable'))
  await expect(panel.refreshOutputs('outputs/missing')).rejects.toThrow('Directory unavailable')
  expect(document.getElementById('output-path')?.textContent).toBe('outputs')
})

it.each(['clip.MP4', 'sound.mp3', 'clip.m4v'])(
  'routes %s to the native viewer without chunk collection or a second player',
  async (name) => {
    const panel = await load()
    mocks.content.mockResolvedValue({
      kind: 'output_directory',
      path: 'outputs',
      worktreeId: 'wt-1',
      project: null,
      entries: [{ name, isDirectory: false, size: 65 * 1024 * 1024 }]
    })
    await panel.refreshOutputs()
    document.querySelector<HTMLButtonElement>('[data-output-open]')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('outputs.viewer', { path: `outputs/${name}` })
    )
    expect(mocks.content.mock.calls.map(([operation]) => operation)).toEqual([
      'outputs.browse',
      'outputs.viewer'
    ])
    expect(document.querySelector('audio,video')).toBeNull()
    expect(document.getElementById('output-media-preview')).toBeNull()
  }
)

it('offers a native viewer only for a selected document and clears it on directory navigation', async () => {
  const panel = await load()
  await panel.refreshOutputs('outputs/legacy')
  document.querySelector<HTMLButtonElement>('#output-list button')?.click()
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLButtonElement>('#output-viewer')?.hidden).toBe(false)
  )
  await mocks.actions.get('output-viewer')?.()
  expect(mocks.content).toHaveBeenCalledWith('outputs.viewer', {
    path: 'outputs/legacy/article.html'
  })
  await panel.refreshOutputs('outputs')
  expect(document.querySelector<HTMLButtonElement>('#output-viewer')?.hidden).toBe(true)
})

it('routes JSON snapshots through the native file owner without reading their entire body into the panel', async () => {
  const panel = await load()
  mocks.content.mockResolvedValue({
    kind: 'output_directory',
    path: 'outputs',
    worktreeId: 'wt-1',
    project: null,
    entries: [
      { name: 'easel-browser-ui.json', isDirectory: false, isSymlink: false, size: 3 * 1024 * 1024 }
    ]
  })
  await panel.refreshOutputs('outputs')
  const button = document.querySelector('[data-output-open="outputs/easel-browser-ui.json"]')
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Missing JSON snapshot row')
  }
  button.click()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('outputs.viewer', {
      path: 'outputs/easel-browser-ui.json'
    })
  )
  expect(mocks.content).not.toHaveBeenCalledWith('outputs.preview', expect.anything())
})
