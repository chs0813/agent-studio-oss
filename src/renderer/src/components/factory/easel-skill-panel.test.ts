// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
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
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent }),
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

async function loadPanel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  let html = readFileSync(join(root, 'skill-panel.html'), 'utf8')
  for (const panel of [
    'document',
    'mindmap',
    'infographic',
    'data-report',
    'chart',
    'image-enhance',
    'cards'
  ]) {
    const marker = panel.toUpperCase().replaceAll('-', '_')
    html = html.replace(
      `<!-- ${marker}_PANEL -->`,
      readFileSync(join(root, `${panel}-panel.html`), 'utf8')
    )
  }
  document.body.innerHTML = html + readFileSync(join(root, 'service-panel.html'), 'utf8')
  const tab = document.createElement('button')
  tab.dataset.tab = 'services'
  document.body.append(tab)
  return import(join(root, 'skill-panel.js'))
}

function selectSkill(name: string) {
  const list = document.querySelector<HTMLSelectElement>('#skill-list')
  if (!list) {
    throw new Error('Missing skill list')
  }
  list.append(Object.assign(document.createElement('option'), { value: name, textContent: name }))
  list.value = name
}

it.each(['success', 'error'])(
  'ignores older detail %s after another skill is selected',
  async (outcome) => {
    const view = await loadPanel()
    selectSkill('doc-convert')
    mocks.call.mockResolvedValue({ ok: true, value: { groups: [] } })
    const catalogue = {
      items: ['doc-convert', 'text-polisher'].map((name) => ({ name, layer: 'produce' })),
      total: 2,
      nextOffset: null
    }
    const initial = {
      entry: { taskReady: true, description: 'Document' },
      content: 'Document body'
    }
    mocks.content.mockImplementation((operation: string) =>
      Promise.resolve(operation === 'skills.list' ? catalogue : initial)
    )
    await view.refreshSkills()
    const older = Promise.withResolvers<unknown>()
    const newer = Promise.withResolvers<unknown>()
    mocks.content.mockClear()
    mocks.content.mockImplementation((operation: string, input: { name?: string }) =>
      operation === 'skills.list'
        ? Promise.resolve(catalogue)
        : input.name === 'doc-convert'
          ? older.promise
          : newer.promise
    )
    const pending = view.refreshSkills()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenLastCalledWith('skills.get', { name: 'doc-convert' })
    )
    const selection = document.querySelector<HTMLSelectElement>('#skill-list')
    if (!selection) {
      throw new Error('Missing selection')
    }
    selection.value = 'text-polisher'
    selection.dispatchEvent(new Event('change'))
    const hiddenWhileLoading = document.querySelector<HTMLElement>('#skill-task')?.hidden
    newer.resolve({
      entry: { taskReady: false, description: 'Polisher' },
      content: 'Polisher body'
    })
    await vi.waitFor(() =>
      expect(document.querySelector('#skill-content')?.textContent).toBe('Polisher body')
    )
    if (outcome === 'error') {
      older.reject(new Error('Old skill unavailable'))
    } else {
      older.resolve(initial)
    }
    await pending
    expect(document.querySelector('#skill-content')?.textContent).toBe('Polisher body')
    expect(document.querySelector('#skill-description')?.textContent).toBe('Polisher')
    expect(document.querySelector<HTMLElement>('#skill-task')?.hidden).toBe(true)
    expect(hiddenWhileLoading).toBe(true)
  }
)

it('shows the original Chinese label while preserving the skill ID in requests', async () => {
  const view = await loadPanel()
  selectSkill('doc-convert')
  mocks.call.mockResolvedValue({ ok: true, value: { groups: [] } })
  mocks.content.mockImplementation((operation: string) =>
    Promise.resolve(
      operation === 'skills.list'
        ? {
            items: [{ name: 'doc-convert', displayName: '文稿转 PDF / 长图', layer: 'produce' }],
            total: 1,
            nextOffset: null
          }
        : { entry: { taskReady: true, description: 'Document' }, content: 'Original body' }
    )
  )
  await view.refreshSkills()
  expect(document.querySelector('#skill-list')?.textContent).toContain(
    '文稿转 PDF / 长图 · doc-convert'
  )
  expect(mocks.content).toHaveBeenLastCalledWith('skills.get', { name: 'doc-convert' })
})

it.each(['success', 'error'])(
  'keeps selection and ignores obsolete page %s after a new query',
  async (outcome) => {
    const view = await loadPanel()
    mocks.call.mockResolvedValue({ ok: true, value: { groups: [] } })
    const entries = ['doc-convert', 'text-polisher'].map((name) => ({ name, layer: 'produce' }))
    const result = { items: entries, nextOffset: null, total: 2 }
    mocks.content.mockImplementation((operation: string) =>
      Promise.resolve(
        operation === 'skills.list'
          ? result
          : {
              entry: { taskReady: true, description: 'Original document skill' },
              content: 'Original Markdown instructions'
            }
      )
    )
    await view.refreshSkills()
    const response = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string) =>
      operation === 'skills.list'
        ? response.promise
        : Promise.resolve({
            entry: { taskReady: true, description: 'Original document skill' },
            content: 'Original Markdown instructions'
          })
    )
    const pending = view.refreshSkills()
    const selection = document.querySelector<HTMLSelectElement>('#skill-list')
    if (!selection) {
      throw new Error('Skill selection missing')
    }
    selection.value = 'doc-convert'
    selection.dispatchEvent(new Event('change'))
    response.resolve(result)
    await pending
    expect(selection.value).toBe('doc-convert')
    expect(document.querySelector<HTMLElement>('#skill-task')?.hidden).toBe(false)
    expect(document.querySelector('#skill-content')?.textContent).toBe(
      'Original Markdown instructions'
    )
    const oldPage = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string, input: { offset?: number }) =>
      operation === 'skills.list'
        ? input.offset === 2
          ? oldPage.promise
          : Promise.resolve({ items: [entries[1]], nextOffset: null, total: 1 })
        : Promise.resolve({
            entry: { taskReady: true, description: 'Polisher' },
            content: 'Polisher'
          })
    )
    const pendingPage = view.refreshSkills(2)
    const query = document.querySelector<HTMLInputElement>('#skill-query')
    if (!query) {
      throw new Error('Missing query')
    }
    query.value = 'text-polisher'
    await view.refreshSkills()
    if (outcome === 'error') {
      oldPage.reject(new Error('Old page unavailable'))
    } else {
      oldPage.resolve(result)
    }
    await pendingPage
    expect([...selection.options].map((entry) => entry.value)).toEqual(['text-polisher'])
    expect(document.querySelector('#skill-count')?.textContent).toBe('1 / 1')
  }
)

it.each([true, false])(
  'shows current API configuration without claiming connection: %s',
  async (configured) => {
    const view = await loadPanel()
    selectSkill('ai-image-gen')
    mocks.call.mockResolvedValue({
      ok: true,
      value: { groups: [{ skill: 'ai-image-gen', label: 'Image API', configured }] }
    })
    mocks.content.mockImplementation((operation: string) =>
      Promise.resolve(
        operation === 'skills.list'
          ? { items: [{ name: 'ai-image-gen', layer: 'produce' }], total: 1, nextOffset: null }
          : { entry: { taskReady: true, description: 'Image' }, content: 'Image instructions' }
      )
    )
    await view.refreshSkills()
    expect(mocks.call).toHaveBeenCalledWith('easel.services.read')
    expect(document.querySelector('#skill-api-status')?.textContent).toContain(
      configured ? '必填项齐全' : '缺少必填项'
    )
    expect(document.querySelector('#skill-api-status')?.textContent).toContain('连通性未检测')
    expect(document.querySelector('#skill-list')?.textContent).toContain(
      configured ? '已填写' : '需配置'
    )
    const click = vi.fn(() => {
      const panel = document.querySelector<HTMLElement>('#services-panel')
      if (panel) {
        panel.hidden = false
      }
    })
    document.querySelector('[data-tab="services"]')?.addEventListener('click', click)
    await mocks.actions.get('skill-api-configure')?.()
    expect(click).toHaveBeenCalledOnce()
    expect(document.activeElement?.id).toBe('service-group')
    expect(
      document.querySelector<HTMLSelectElement>('#service-group')?.dataset.requestedSkill
    ).toBe('ai-image-gen')
  }
)

it.each(['reply', 'transport'])(
  'keeps instructions readable when configuration cannot be read: %s',
  async (failure) => {
    const view = await loadPanel()
    selectSkill('ai-image-gen')
    if (failure === 'reply') {
      mocks.call.mockResolvedValue({ ok: false, error: 'Store unavailable' })
    } else {
      mocks.call.mockRejectedValue(new Error('Store unavailable'))
    }
    mocks.content.mockImplementation((operation: string) =>
      Promise.resolve(
        operation === 'skills.list'
          ? { items: [{ name: 'ai-image-gen', layer: 'produce' }], total: 1, nextOffset: null }
          : { entry: { taskReady: true, description: 'Image' }, content: 'Image instructions' }
      )
    )
    await view.refreshSkills()
    expect(document.querySelector('#skill-api-status')?.textContent).toContain('状态读取失败')
    expect(document.querySelector('#skill-content')?.textContent).toBe('Image instructions')
    expect(document.querySelector('#skill-list')?.textContent).toContain('状态未知')
  }
)

it('does not claim other dependencies are ready for a skill without API requirements', async () => {
  const view = await loadPanel()
  selectSkill('text-polisher')
  mocks.call.mockResolvedValue({ ok: true, value: { groups: [] } })
  mocks.content.mockImplementation((operation: string) =>
    Promise.resolve(
      operation === 'skills.list'
        ? { items: [{ name: 'text-polisher', layer: 'produce' }], total: 1, nextOffset: null }
        : { entry: { taskReady: true, description: 'Text' }, content: 'Text instructions' }
    )
  )
  await view.refreshSkills()
  expect(document.querySelector('#skill-api-status')?.textContent).toContain('其他依赖按任务检查')
  expect(document.querySelector<HTMLElement>('#skill-api-configure')?.hidden).toBe(true)
})
