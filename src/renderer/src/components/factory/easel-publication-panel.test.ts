// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  call: vi.fn(),
  actions: new Map<string, () => Promise<void>>()
}))
beforeEach(() => vi.useFakeTimers())
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, task: () => Promise<void>) => {
      if (!document.getElementById(id)) {
        throw new Error(`Missing action element: ${id}`)
      }
      mocks.actions.set(id, task)
    },
    runAction: (_id: string, _status: string, task: () => Promise<void>) => task()
  })
)
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.actions.clear()
  vi.resetModules()
  vi.useRealTimers()
})
function field(id: string): HTMLInputElement | HTMLTextAreaElement {
  const node = document.getElementById(id)
  if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) {
    throw new Error(id)
  }
  return node
}
const draft = {
  title: '标题',
  body: '母版',
  tags: '摄影',
  platforms: ['xiaohongshu', 'douyin'],
  overrides: {},
  media: []
}
async function open() {
  document.body.innerHTML = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/frontend/publication-panel.html'),
    'utf8'
  )
  return import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/publication-panel.js')
}
async function action(name: string) {
  const task = mocks.actions.get(name)
  if (!task) {
    throw new Error(name)
  }
  await task()
}
it('keeps a failed draft load disabled and prevents saving or preparing empty replacement data', async () => {
  mocks.content.mockRejectedValue(new Error('Unreadable draft'))
  const module = await open()
  await expect(module.refreshPublication()).rejects.toThrow('Unreadable draft')
  await expect(action('publication-save')).rejects.toThrow()
  await expect(action('publication-adapt')).rejects.toThrow()
  expect(mocks.content.mock.calls.every(([operation]) => operation === 'publication.load')).toBe(
    true
  )
})
it('preserves source overrides, reports real length/media gaps, and schedules complete platform text', async () => {
  mocks.content.mockImplementation(async (operation: string, params: unknown) =>
    operation === 'publication.load'
      ? { draft: { ...draft, overrides: { douyin: '长'.repeat(56) } } }
      : { draft: params }
  )
  const module = await open()
  await module.refreshPublication()
  expect(field('publication-version-douyin').value).toHaveLength(56)
  expect(document.getElementById('publication-rules-douyin')?.textContent).toContain('超过55')
  expect(document.getElementById('publication-rules-douyin')?.textContent).toContain('需视频')
  expect(document.body.textContent).toContain('账号授权未知')
  field('publication-version-douyin').value = '完整公众号'.repeat(5000)
  field('publication-version-douyin').dispatchEvent(new Event('input'))
  await action('publication-calendar-douyin')
  expect(mocks.content).toHaveBeenCalledWith(
    'schedule.create',
    expect.objectContaining({ note: '完整公众号'.repeat(5000), status: 'draft', platform: '抖音' })
  )
})
it('uses fixed native skill inputs and refuses to overwrite later edits with an old result', async () => {
  const input = {
    snapshotPath: `outputs/publication-inputs/${'a'.repeat(32)}.json`,
    resultPath: 'outputs/publication-results/a.json'
  }
  mocks.content.mockImplementation(async (operation: string) => {
    if (operation === 'publication.load') {
      return { draft }
    }
    if (operation === 'publication.prepare') {
      return { kind: 'skill_task', input: JSON.stringify(input) }
    }
    if (operation === 'publication.result') {
      return { mode: 'adapt', overrides: { xiaohongshu: '新小红书', douyin: '新抖音' }, report: '' }
    }
    return { draft }
  })
  const module = await open()
  await module.refreshPublication()
  await action('publication-adapt')
  field('publication-body').value = '后来的母版'
  field('publication-body').dispatchEvent(new Event('input'))
  await action('publication-result-read')
  await expect(action('publication-result-apply')).rejects.toThrow('内容已修改')
  expect(field('publication-body').value).toBe('后来的母版')
  expect(field('publication-version-douyin').value).toBe('后来的母版')
})
it('imports the five original legacy draft fields and restores all seven platform versions', async () => {
  mocks.content.mockImplementation(async () => ({ draft }))
  const module = await open()
  await module.refreshPublication()
  const platforms = [
    'xiaohongshu',
    'douyin',
    'kuaishou',
    'weixin-channels',
    'zhihu',
    'bilibili',
    'wechat-oa'
  ]
  const legacy = {
    ...draft,
    platforms,
    overrides: Object.fromEntries(platforms.map((key) => [key, `版本-${key}`]))
  }
  const { media, ...original } = legacy
  void media
  await module.importPublicationDraft(JSON.stringify(original))
  expect(mocks.content).toHaveBeenLastCalledWith('publication.save', {
    draft: { ...original, media: [] }
  })
  for (const key of platforms) {
    expect(field(`publication-version-${key}`).value).toBe(`版本-${key}`)
  }
})
it('disables editing while restoring a saved draft and keeps the current text when the read fails', async () => {
  let rejectRead: (error: Error) => void = () => {}
  mocks.content.mockResolvedValueOnce({ draft }).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectRead = reject
      })
  )
  const module = await open()
  await module.refreshPublication()
  const restore = module.refreshPublication(true)
  await Promise.resolve()
  const editor = document.getElementById('publication-editor')
  if (!(editor instanceof HTMLFieldSetElement)) {
    throw new Error('Missing editor')
  }
  expect(editor.disabled).toBe(true)
  await Promise.resolve()
  rejectRead(new Error('Lost connection'))
  await expect(restore).rejects.toThrow('Lost connection')
  expect(field('publication-body').value).toBe('母版')
  expect(editor.disabled).toBe(false)
})
it('serializes delayed draft saves so an older write cannot overwrite the latest edit', async () => {
  let finishSave: (value: unknown) => void = () => {}
  mocks.content.mockImplementation(async (operation: string) => {
    if (operation === 'publication.load') {
      return { draft }
    }
    if (
      operation === 'publication.save' &&
      mocks.content.mock.calls.filter(([op]) => op === 'publication.save').length === 1
    ) {
      return new Promise((resolve) => {
        finishSave = resolve
      })
    }
    return { draft }
  })
  const module = await open()
  await module.refreshPublication()
  field('publication-body').value = '第一次'
  field('publication-body').dispatchEvent(new Event('input'))
  const first = action('publication-save')
  await Promise.resolve()
  await Promise.resolve()
  field('publication-body').value = '第二次'
  field('publication-body').dispatchEvent(new Event('input'))
  const second = action('publication-save')
  await Promise.resolve()
  expect(mocks.content.mock.calls.filter(([op]) => op === 'publication.save')).toHaveLength(1)
  finishSave({ draft })
  await Promise.all([first, second])
  expect(mocks.content).toHaveBeenLastCalledWith('publication.save', {
    draft: { ...draft, body: '第二次' }
  })
})
it('clears only after inline confirmation without relying on sandbox-blocked browser dialogs', async () => {
  mocks.content.mockResolvedValue({ draft })
  const dialog = vi.fn(() => {
    throw new Error('Sandbox blocked dialog')
  })
  Object.defineProperty(window, 'confirm', { configurable: true, value: dialog })
  const module = await open()
  await module.refreshPublication()
  await action('publication-clear')
  expect(field('publication-body').value).toBe('母版')
  await action('publication-confirm')
  expect(field('publication-body').value).toBe('')
  expect(mocks.content).toHaveBeenLastCalledWith('publication.save', {
    draft: expect.objectContaining({ body: '', overrides: {} })
  })
  expect(dialog).not.toHaveBeenCalled()
  Reflect.deleteProperty(window, 'confirm')
})
it('copies the full title and platform text using the existing browser clipboard fallback', async () => {
  mocks.content.mockResolvedValue({ draft })
  const setData = vi.fn()
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: vi.fn(() => {
      const event = new Event('copy', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: { setData } })
      document.dispatchEvent(event)
      return true
    })
  })
  const module = await open()
  await module.refreshPublication()
  await action('publication-copy-douyin')
  expect(setData).toHaveBeenCalledWith('text/plain', '标题\n\n母版')
  Reflect.deleteProperty(document, 'execCommand')
})

it('restores a partial legacy draft from a large browser archive through the existing writer only', async () => {
  mocks.content.mockResolvedValue({ draft })
  const module = await open()
  await module.refreshPublication()
  const archive = {
    format: 'easel-browser-ui',
    version: 1,
    exportedAt: '2026-10-14T10:00:00Z',
    storage: {
      postcraft_sessions: [
        {
          id: 'old',
          title: 'old',
          created: 1,
          messages: [{ role: 'assistant', content: '中文'.repeat(600000) }]
        }
      ],
      postcraft_publish_draft: { body: '旧品牌正文', overrides: { zhihu: '知乎完整版本' } }
    }
  }
  expect(new TextEncoder().encode(JSON.stringify(archive)).byteLength).toBeGreaterThan(
    2 * 1024 * 1024
  )
  await module.importPublicationDraft(JSON.stringify(archive))
  expect(mocks.content).toHaveBeenLastCalledWith('publication.save', {
    draft: {
      title: '',
      body: '旧品牌正文',
      tags: '',
      platforms: ['xiaohongshu', 'douyin'],
      overrides: { zhihu: '知乎完整版本' },
      media: []
    }
  })
  expect(mocks.content.mock.calls.map(([operation]) => operation)).toEqual([
    'publication.load',
    'publication.save'
  ])
})
it.each(['version', 'missing-draft', 'credential', 'invalid-current', 'oversized-draft'])(
  'rejects a %s archive without changing the current draft',
  async (invalid) => {
    mocks.content.mockResolvedValue({ draft })
    const module = await open()
    await module.refreshPublication()
    const storage: Record<string, unknown> = { postcraft_publish_draft: { body: '旧稿' } }
    if (invalid === 'missing-draft') {
      delete storage.postcraft_publish_draft
    }
    if (invalid === 'credential') {
      storage.easel_whoami = {}
    }
    if (invalid === 'invalid-current') {
      storage.easel_publish_draft = { body: 12 }
    }
    if (invalid === 'oversized-draft') {
      storage.easel_publish_draft = { body: '长'.repeat(600000) }
    }
    const archive = {
      format: 'easel-browser-ui',
      version: invalid === 'version' ? 2 : 1,
      exportedAt: '2026-10-14T10:00:00Z',
      storage
    }
    await expect(module.importPublicationDraft(JSON.stringify(archive))).rejects.toThrow()
    expect(field('publication-body').value).toBe(draft.body)
    expect(mocks.content).toHaveBeenCalledTimes(1)
  }
)
