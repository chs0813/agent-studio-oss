// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ExternalExecutionRecovery } from './ExternalExecutionRecovery'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const original = Object.getOwnPropertyDescriptor(window, 'api')
afterEach(() => {
  cleanup()
  if (original) {
    Object.defineProperty(window, 'api', original)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

it('does not offer release while the host still executes', async () => {
  const review = vi.fn().mockResolvedValue('live')
  const resolve = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { nativeChat: { reviewExternalUnknown: review, resolveExternalUnknown: resolve } }
  })
  render(<ExternalExecutionRecovery binding={{ agent: 'claude', sessionId: 'session' }} />)
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '核验宿主执行状态' }))
  await waitFor(() => expect(review).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('button', { name: '放弃这一轮并恢复' })).toBeNull()
  expect(resolve).not.toHaveBeenCalled()
})

it.each(['exited', 'unverifiable'])(
  'requires explicit confirmation and keeps a rejected final recheck visible: %s',
  async (state) => {
    const review = vi.fn().mockResolvedValue(state)
    const resolve = vi
      .fn()
      .mockResolvedValue({ ok: false, error: 'native_chat_external_execution_changed' })
    const binding = { agent: 'claude', sessionId: 'session', cwd: '/original' }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { nativeChat: { reviewExternalUnknown: review, resolveExternalUnknown: resolve } }
    })
    render(<ExternalExecutionRecovery binding={binding} />)
    fireEvent.click(screen.getByRole('button', { name: '核验宿主执行状态' }))
    const confirm = await screen.findByRole('button', { name: '放弃这一轮并恢复' })
    expect(resolve).not.toHaveBeenCalled()
    fireEvent.click(confirm)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(resolve).toHaveBeenCalledWith('claude', 'session', binding)
    expect(screen.queryByRole('button', { name: '放弃这一轮并恢复' })).toBeNull()
  }
)
