import { expect, it, vi } from 'vitest'
import {
  reportStudioQuotaRecovered,
  subscribeStudioQuotaRecovered
} from './studio-quota-notification'
vi.mock('../observability/tracer', () => ({ startSpan: () => ({ end: vi.fn() }) }))
it('publishes recovery metadata to the event owner and releases subscribers', () => {
  const listener = vi.fn()
  const close = subscribeStudioQuotaRecovered(listener)
  reportStudioQuotaRecovered('claude', 3)
  expect(listener).toHaveBeenCalledWith('claude', 3)
  close()
  reportStudioQuotaRecovered('codex', 1)
  expect(listener).toHaveBeenCalledOnce()
})
it('does not turn diagnostic failure into an execution failure', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const close = subscribeStudioQuotaRecovered(() => {
    throw new Error('test')
  })
  try {
    expect(() => reportStudioQuotaRecovered('claude', 1)).not.toThrow()
  } finally {
    close()
    error.mockRestore()
  }
})
