// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ content: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: vi.fn().mockResolvedValue({ ok: false }),
    element: (id: string) => document.getElementById(id),
    bindAction: vi.fn(),
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent }),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  vi.resetModules()
})

it('keeps a role task skill selected while its search response is pending', async () => {
  const html = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/panel.html'),
    'utf8'
  )
  document.body.innerHTML = html
  const view = await import(
    resolve('resources/plugins/launch/agent-studio.easel/frontend/skill-panel.js')
  )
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
})

it('initializes the generated workshop and switches between its content tabs', async () => {
  const html = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/panel.html'),
    'utf8'
  )
  document.body.innerHTML = html
  mocks.content.mockResolvedValue({ items: [], nextOffset: null, total: 0 })
  await import(resolve('resources/plugins/launch/agent-studio.easel/frontend/workshop-panel.js'))
  for (const tab of ['workflows', 'skills', 'images']) {
    const button = document.querySelector<HTMLButtonElement>(`[data-tab="${tab}"]`)
    if (!button) {
      throw new Error(`Workshop tab missing: ${tab}`)
    }
    button.click()
    await Promise.resolve()
    expect(button.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector<HTMLElement>(`#${tab}-panel`)?.hidden).toBe(false)
  }
  expect(html).not.toMatch(/<!-- (?:\w+_PANEL|IMAGE_EDITING_FIELDS) -->/)
})
