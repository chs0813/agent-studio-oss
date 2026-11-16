// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ content: vi.fn(), call: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    bindAction: vi.fn(),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  vi.resetModules()
})

async function openAsset(projectError = false, asset = {}) {
  document.body.innerHTML = readFileSync(
    join(process.cwd(), 'resources/plugins/launch/agent-studio.easel/frontend/content-panels.html'),
    'utf8'
  )
  mocks.content.mockImplementation(async (operation: string) => {
    if (operation === 'assets.list') {
      return {
        items: [
          {
            id: 'asset',
            name: 'article.md',
            path: 'outputs/legacy/article.md',
            kind: 'text',
            archived: false,
            byteLength: 6,
            sha256: 'fixture',
            ...asset
          }
        ],
        selected: [],
        total: 1,
        nextOffset: null
      }
    }
    if (operation === 'assets.project') {
      if (projectError) {
        throw new Error('Unknown asset operation')
      }
      return {
        kind: 'asset_project',
        project: {
          title: '<b>旧项目</b>',
          summary: '原项目说明',
          platform: 'xhs',
          status: 'draft',
          tags: ['历史'],
          cover: 'outputs/legacy/cover.png',
          deliverablePaths: ['outputs/legacy/article.md']
        }
      }
    }
    return { content: '原稿正文' }
  })
  mocks.call.mockResolvedValue({
    ok: true,
    value: { previewDataUrl: 'data:image/png;base64,AA==' }
  })
  const panel =
    await import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/asset-panel.js')
  await panel.refreshAssets()
  const view = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === '查看'
  )
  if (!view) {
    throw new Error('asset view missing')
  }
  view.click()
}

it('shows the original header, cover and real deliverables without interpreting metadata as HTML', async () => {
  await openAsset()
  await vi.waitFor(() =>
    expect(document.getElementById('asset-detail')?.textContent).toContain('原稿正文')
  )
  const detail = document.getElementById('asset-detail')
  expect(detail?.textContent).toContain('<b>旧项目</b>')
  expect(detail?.textContent).toContain('原项目说明')
  expect(detail?.textContent).toContain('成品：outputs/legacy/article.md')
  expect(detail?.querySelector('b')).toBeNull()
  expect(document.getElementById('asset-project-cover')?.getAttribute('src')).toContain(
    'data:image/png'
  )
  expect(mocks.call).toHaveBeenCalledWith('images.info', { inputPath: 'outputs/legacy/cover.png' })
})

it('keeps original text preview usable when an older host cannot query project metadata', async () => {
  await openAsset(true)
  await vi.waitFor(() =>
    expect(document.getElementById('asset-detail')?.textContent).toContain('原稿正文')
  )
  expect(document.getElementById('asset-detail')?.textContent).toContain(
    '项目详情不可用：Unknown asset operation'
  )
})

it.each([
  ['mp4', 'video'],
  ['mp3', 'audio'],
  ['pdf', 'binary'],
  ['json', 'text']
])(
  'opens imported %s through the existing native viewer even when project metadata is unavailable',
  async (extension, kind) => {
    const path = `outputs/_inbox/studio-assets/fixture.${extension}`
    await openAsset(true, {
      name: `imported.${extension}`,
      path,
      kind,
      byteLength: 65 * 1024 * 1024
    })
    await vi.waitFor(() => expect(mocks.content).toHaveBeenCalledWith('outputs.viewer', { path }))
    expect(mocks.content).not.toHaveBeenCalledWith('outputs.media', expect.anything())
    expect(mocks.content).not.toHaveBeenCalledWith('assets.readText', expect.anything())
    expect(document.querySelector('audio,video')).toBeNull()
    expect(document.getElementById('asset-detail')?.textContent).toContain('项目详情不可用')
  }
)
