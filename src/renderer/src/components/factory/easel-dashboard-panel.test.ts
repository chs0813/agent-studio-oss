// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  call: vi.fn(),
  refreshOutputs: vi.fn(),
  actions: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/outputs-panel.js',
  () => ({
    refreshOutputs: mocks.refreshOutputs
  })
)
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    option: (value: string, label: string) =>
      Object.assign(document.createElement('option'), { value, textContent: label }),
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, task: () => Promise<void>) =>
      mocks.actions.set(id, task),
    runAction: async (_id: string, _status: string, task: () => Promise<void>) => task()
  })
)
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  mocks.refreshOutputs.mockReset()
  mocks.actions.clear()
  vi.resetModules()
})
async function open() {
  document.body.innerHTML = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/frontend/dashboard-panel.html'),
    'utf8'
  )
  return import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/dashboard-panel.js')
}
function text(id: string) {
  return document.getElementById(id)?.textContent ?? ''
}
function button(id: string): HTMLButtonElement {
  const node = document.getElementById(id)
  if (!(node instanceof HTMLButtonElement)) {
    throw new Error(id)
  }
  return node
}
async function action(id: string) {
  const task = mocks.actions.get(id)
  if (!task) {
    throw new Error(id)
  }
  await task()
}
const schedule = (id: string, status = 'draft') => ({
  id,
  title: `排期${id}`,
  date: '2026-10-14',
  time: '09:00',
  status,
  platform: 'douyin'
})
function stores(operation: string) {
  if (operation === 'profiles.list') {
    return { selected: '创作者甲' }
  }
  if (operation === 'ideas.list') {
    return {
      items: [{ id: 'idea-1', title: '<b>实际选题</b>', status: 'pending', source: '微博' }],
      total: 78,
      nextOffset: 50
    }
  }
  if (operation === 'schedule.list') {
    return { items: [], total: 0, nextOffset: null }
  }
  if (operation === 'outputs.browse') {
    return {
      entries: [
        { name: 'new', path: 'outputs/new', isDirectory: true, mtime: 20, fileCount: 7 },
        { name: 'old', path: 'outputs/old', isDirectory: true, mtime: 10, fileCount: 1 }
      ]
    }
  }
  if (operation === 'outputs.project') {
    return { project: { title: '真实项目标题', platform: '抖音' } }
  }
  throw new Error(operation)
}
it('counts all future unpublished schedules across pages and uses local dates and shared project metadata', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 9, 14, 0, 5))
  mocks.content.mockImplementation(async (operation: string, params: { offset?: number }) => {
    if (operation === 'schedule.list') {
      return params.offset
        ? {
            items: [schedule('51'), schedule('52', 'custom'), schedule('53', 'published')],
            total: 53,
            nextOffset: null
          }
        : {
            items: Array.from({ length: 50 }, (_, i) => schedule(String(i))),
            total: 53,
            nextOffset: 50
          }
    }
    return stores(operation)
  })
  const module = await open()
  await module.refreshDashboard()
  expect(text('dashboard-ideas-count')).toBe('78')
  expect(text('dashboard-schedule-count')).toBe('52')
  expect(document.getElementById('dashboard-schedules')?.querySelectorAll('button')).toHaveLength(5)
  expect(mocks.content).toHaveBeenCalledWith('schedule.list', { since: '2026-10-14', offset: 50 })
  expect(text('dashboard-profile')).toContain('创作者甲')
  expect(text('dashboard-outputs-count')).toBe('2')
  expect(text('dashboard-outputs')).toContain('真实项目标题')
  expect(mocks.content.mock.calls.some(([operation]) => operation === 'trends.list')).toBe(false)
  expect(text('dashboard-accounts-count')).toContain('未知')
})
it('keeps store failures distinct from empty data and retains independent successful sections', async () => {
  mocks.content.mockImplementation(async (operation: string) => {
    if (operation === 'ideas.list' || operation === 'profiles.list') {
      throw new Error('Unreadable original data')
    }
    if (operation === 'outputs.project') {
      throw new Error('Old host has no metadata reader')
    }
    return stores(operation)
  })
  const module = await open()
  await module.refreshDashboard()
  expect(text('dashboard-ideas-count')).toContain('未知')
  expect(text('dashboard-ideas')).toContain('读取失败')
  expect(text('dashboard-profile')).toContain('读取失败')
  expect(text('dashboard-schedule-count')).toBe('0')
  expect(text('dashboard-outputs-count')).toBe('2')
  expect(text('dashboard-outputs')).toContain('new')
  expect(text('dashboard-outputs')).toContain('详情不可用')
})
it('discards obsolete successes and failures and stops obsolete pagination', async () => {
  let finish: (value: unknown) => void = () => {}
  let fail: (reason: Error) => void = () => {}
  mocks.content.mockImplementation((operation: string) => {
    if (operation === 'ideas.list') {
      return new Promise((resolve) => {
        finish = resolve
      })
    }
    if (operation === 'schedule.list') {
      return new Promise((_resolve, reject) => {
        fail = reject
      })
    }
    return Promise.resolve(stores(operation))
  })
  const module = await open()
  const first = module.refreshDashboard()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('schedule.list', expect.anything())
  )
  mocks.content.mockImplementation(async (operation: string) => stores(operation))
  await module.refreshDashboard()
  finish({ items: [], total: 999, nextOffset: 50 })
  fail(new Error('Obsolete broken schedule'))
  await first
  expect(text('dashboard-ideas-count')).toBe('78')
  expect(text('dashboard-schedule-count')).toBe('0')
  expect(text('dashboard-schedules')).not.toContain('读取失败')
  expect(
    mocks.content.mock.calls.filter(
      ([operation, params]) => operation === 'ideas.list' && params.offset
    )
  ).toHaveLength(0)
})
it('prepares a selected idea through the shared native task consumer and never renders its text as HTML', async () => {
  mocks.content.mockImplementation(async (operation: string) =>
    operation === 'ideas.prepare' ? { kind: 'planning_task' } : stores(operation)
  )
  const module = await open()
  await module.refreshDashboard()
  const idea = document.querySelector('#dashboard-ideas button')
  if (!(idea instanceof HTMLButtonElement)) {
    throw new Error('idea shortcut')
  }
  expect(idea.textContent).toContain('<b>实际选题</b>')
  expect(idea.querySelector('b')).toBeNull()
  idea.click()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('ideas.prepare', { id: 'idea-1' })
  )
  expect(text('dashboard-status')).toContain('草稿已准备')
})
it('reads original hot-list provenance on demand, preserves stale and unavailable states and reuses topic preparation', async () => {
  mocks.content.mockImplementation(async (operation: string) => {
    if (operation === 'trends.list') {
      return {
        trends: [
          {
            platform: 'weibo',
            label: '微博',
            availability: 'stale',
            fetchedAt: 1700000000,
            items: [{ title: '原缓存热点' }]
          },
          {
            platform: 'douyin',
            label: '抖音',
            availability: 'unavailable',
            fetchedAt: null,
            items: []
          }
        ]
      }
    }
    if (operation === 'trends.prepare') {
      return { kind: 'planning_task' }
    }
    return stores(operation)
  })
  await open()
  await action('dashboard-trends-refresh')
  expect(text('dashboard-trends')).toContain('过期缓存')
  expect(text('dashboard-trends')).toContain('来源不可用')
  const topic = document.querySelector('#dashboard-trends button')
  if (!(topic instanceof HTMLButtonElement)) {
    throw new Error('topic shortcut')
  }
  topic.click()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('trends.prepare', {
      platform: 'weibo',
      title: '原缓存热点'
    })
  )
  mocks.content.mockRejectedValueOnce(new Error('Hot-list source failed'))
  await expect(action('dashboard-trends-refresh')).rejects.toThrow('Hot-list source failed')
  expect(text('dashboard-trends')).toContain('热点读取失败')
  expect(text('dashboard-trends')).not.toContain('原缓存热点')
})
it('navigates through existing tabs without calling an alternate session or publishing runtime', async () => {
  const target = document.createElement('button')
  target.dataset.tab = 'publication'
  const clicked = vi.fn()
  target.addEventListener('click', clicked)
  await open()
  document.body.append(target)
  button('dashboard-publication').click()
  expect(clicked).toHaveBeenCalledOnce()
  expect(mocks.content).not.toHaveBeenCalled()
})
it('opens an unregistered recent project through the shared directory browser', async () => {
  mocks.content.mockImplementation(async (operation: string) => stores(operation))
  const module = await open()
  await module.refreshDashboard()
  const recent = document.querySelector('#dashboard-outputs button')
  if (!(recent instanceof HTMLButtonElement)) {
    throw new Error('recent project')
  }
  recent.click()
  await vi.waitFor(() => expect(mocks.refreshOutputs).toHaveBeenCalledWith('outputs/new'))
})
it('stops an obsolete schedule page before requesting the next page', async () => {
  let finish: (value: unknown) => void = () => {}
  mocks.content.mockImplementation((operation: string) =>
    operation === 'schedule.list'
      ? new Promise((resolve) => {
          finish = resolve
        })
      : Promise.resolve(stores(operation))
  )
  const module = await open()
  const first = module.refreshDashboard()
  await vi.waitFor(() =>
    expect(mocks.content).toHaveBeenCalledWith('schedule.list', expect.anything())
  )
  mocks.content.mockImplementation(async (operation: string) => stores(operation))
  await module.refreshDashboard()
  finish({ items: [schedule('obsolete')], total: 51, nextOffset: 50 })
  await first
  expect(
    mocks.content.mock.calls.some(
      ([operation, params]) => operation === 'schedule.list' && params.offset === 50
    )
  ).toBe(false)
  expect(text('dashboard-schedule-count')).toBe('0')
})
