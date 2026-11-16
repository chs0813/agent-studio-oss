// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import {
  content,
  call,
  runAction
} from '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js'

afterEach(() => vi.restoreAllMocks())

it.each([
  ['images.process', { operation: 'collage' }, 195000],
  ['images.process', { operation: 'info' }, 45000],
  ['images.resize', {}, 195000],
  ['images.enhance', {}, 195000],
  ['content.write', { operation: 'charts.render' }, 105000]
])('waits for %s within the shared image budget', async (action, params, timeout) => {
  const timer = vi.spyOn(globalThis, 'setTimeout')
  vi.spyOn(window.parent, 'postMessage').mockImplementation((message) => {
    queueMicrotask(() =>
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          data: { type: 'orca-panel-action-result', requestId: message.requestId, ok: true }
        })
      )
    )
  })
  await call(action, params)
  expect(timer).toHaveBeenCalledWith(expect.any(Function), timeout)
})

it('preserves the domain preparation status and restores controls on success or failure', async () => {
  document.body.innerHTML = '<button id="prepare"></button><p id="status"></p>'
  const status = document.getElementById('status')
  if (!status) {
    throw new Error('Status missing')
  }
  await runAction('prepare', 'status', async () => {
    status.textContent = 'Task prepared; not executed'
  })
  expect(status.textContent).toBe('Task prepared; not executed')
  await runAction('prepare', 'status', async () => {})
  expect(status.textContent).toBe('已完成 · Done')
  await runAction('prepare', 'status', async () => {
    throw new Error('Preparation rejected')
  })
  expect(status.getAttribute('role')).toBe('alert')
  expect(status.textContent).toBe('Preparation rejected')
  expect(document.getElementById('prepare')?.hasAttribute('disabled')).toBe(false)
})

it.each([
  ['schedule.check', 'content.write'],
  ['ideas.check', 'content.write'],
  ['text.check', 'content.read'],
  ['skills.prepare', 'content.read'],
  ['schedule.checks', 'content.read']
])('routes %s using the shared operation contract', async (operation, action) => {
  const posted = vi.spyOn(window.parent, 'postMessage').mockImplementation((message) => {
    queueMicrotask(() =>
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          data: {
            type: 'orca-panel-action-result',
            requestId: message.requestId,
            ok: true,
            value: { value: { kind: 'test-reply' } }
          }
        })
      )
    )
  })
  await expect(content(operation)).resolves.toEqual({ kind: 'test-reply' })
  expect(posted).toHaveBeenCalledWith(
    expect.objectContaining({ action, params: { operation } }),
    '*'
  )
})
