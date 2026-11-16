// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const mocks = vi.hoisted(() => ({ content: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    option: (value: string, text: string) => {
      const item = document.createElement('option')
      item.value = value
      item.textContent = text
      return item
    },
    bindAction: (id: string, _status: string, handler: () => Promise<void>) => {
      document.getElementById(id)?.addEventListener('click', () => void handler())
    }
  })
)
beforeEach(() => {
  vi.resetModules()
  mocks.content.mockReset()
  document.body.innerHTML = readFileSync(
    'resources/plugins/launch/agent-studio.easel/frontend/workflow-panel.html',
    'utf8'
  )
  mocks.content.mockImplementation(async (operation: string) =>
    operation === 'workflows.list'
      ? {
          items: [
            {
              id: 'content-preflight',
              title: 'Content preflight',
              description: '<img onerror="bad()">',
              skills: ['text-polisher', 'skill-quality-gate']
            }
          ]
        }
      : { kind: 'workflow_task', prompt: 'Actual original steps' }
  )
})
describe('Easel operating recipe panel', () => {
  it('shows original step names as text and prepares through the public owner without executing', async () => {
    const panel =
      await import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/workflow-panel.js')
    await panel.refreshWorkflows()
    expect(document.getElementById('workflow-description')?.textContent).toContain('<img onerror')
    expect(document.querySelector('img')).toBeNull()
    expect(document.getElementById('workflow-description')?.textContent).toContain(
      'text-polisher → skill-quality-gate'
    )
    const input = document.querySelector<HTMLTextAreaElement>('#workflow-input')
    if (!input) {
      throw new Error('Recipe input missing')
    }
    input.value = 'Supplied source only'
    document.getElementById('workflow-prepare')?.click()
    await vi.waitFor(() =>
      expect(mocks.content).toHaveBeenCalledWith('workflows.prepare', {
        id: 'content-preflight',
        input: 'Supplied source only'
      })
    )
    expect(mocks.content.mock.calls.map((c) => c[0])).toEqual([
      'workflows.list',
      'workflows.prepare'
    ])
  })
})
