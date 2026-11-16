// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ content: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    option: (value: string, label: string) => {
      const node = document.createElement('option')
      node.value = value
      node.textContent = label
      return node
    },
    bindAction: vi.fn(),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)

afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  vi.resetModules()
})

describe('Easel planning view scope', () => {
  it.each(['planning-mode', 'planning-month', 'planning-kind', 'planning-platform-filter'])(
    'changing %s reads the view without rereading unchanged check records',
    async (id) => {
      const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
      document.body.innerHTML = readFileSync(join(root, 'planning-panel.html'), 'utf8')
      const filter = document.getElementById(id)
      if (!filter) {
        throw new Error('Planning filter missing')
      }
      mocks.content.mockResolvedValue({ items: [], total: 0, nextOffset: null })
      await import(join(root, 'planning-panel.js'))
      filter.dispatchEvent(new Event('change'))
      await vi.waitFor(() => expect(mocks.content).toHaveBeenCalled())
      await Promise.resolve()
      expect(mocks.content.mock.calls.map(([operation]) => operation)).toEqual(['ideas.list'])
    }
  )
  it('keeps the newest view when owned read responses arrive out of order', async () => {
    const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
    document.body.innerHTML = readFileSync(join(root, 'planning-panel.html'), 'utf8')
    const mode = document.querySelector<HTMLSelectElement>('#planning-mode')
    if (!mode) {
      throw new Error('Planning mode missing')
    }
    const older = Promise.withResolvers<unknown>()
    const newer = Promise.withResolvers<unknown>()
    mocks.content.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const panelPath = join(root, 'planning-panel.js')
    const panel = await import(panelPath)
    mode.value = 'schedule'
    const oldRead = panel.refreshPlanning()
    mode.value = 'ideas'
    const newRead = panel.refreshPlanning()
    newer.resolve({
      items: [{ id: 'idea', title: '新选题', status: 'pending' }],
      total: 1,
      nextOffset: null
    })
    await newRead
    older.resolve({
      items: [{ id: 'schedule', title: '旧排期', date: '2026-10-06', status: 'draft' }],
      total: 1,
      nextOffset: null
    })
    await oldRead
    expect(document.querySelector('#planning-items')?.textContent).toContain('新选题')
    expect(document.querySelector('#planning-items')?.textContent).not.toContain('旧排期')
    expect(document.querySelector<HTMLElement>('#planning-calendar')?.hidden).toBe(true)
  })
})
