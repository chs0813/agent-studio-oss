// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { StudioDiagnosticEntry } from '../../../../shared/studio-diagnostic-types'
import { StudioDiagnosticSearch } from './StudioDiagnosticSearch'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))

const listStudioEvents = vi.fn<() => Promise<StudioDiagnosticEntry[]>>()
let previousApi: PropertyDescriptor | undefined

const entries: StudioDiagnosticEntry[] = [
  {
    id: 'failed-delivery',
    name: 'room.native_delivery',
    at: '2026-09-24T01:00:00.000Z',
    durationMs: 300,
    fields: {
      phase: 'deliver',
      outcome: 'failed',
      error_code: 'room_native_send_unconfirmed',
      correlation_ref: 'ref_failed'
    }
  },
  {
    id: 'successful-discovery',
    name: 'native_chat.discovery',
    at: '2026-09-24T01:01:00.000Z',
    durationMs: 100,
    fields: { phase: 'discover', outcome: 'completed', correlation_ref: 'ref_success' }
  }
]

describe('StudioDiagnosticSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    previousApi = Object.getOwnPropertyDescriptor(window, 'api')
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { diagnostics: { listStudioEvents } }
    })
  })

  afterEach(() => {
    cleanup()
    if (previousApi) {
      Object.defineProperty(window, 'api', previousApi)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
  })

  it('loads the bounded sample and keeps summary and rows in sync while filtering', async () => {
    listStudioEvents.mockResolvedValue(entries)
    render(<StudioDiagnosticSearch enabled />)

    fireEvent.click(screen.getByRole('button', { name: '读取最近 24 小时' }))
    await screen.findByText('room.native_delivery')
    expect(listStudioEvents).toHaveBeenCalledWith(1440)
    expect(screen.getByText(/当前检索样本 2 · 当前匹配 2 · 错误\/失败 1/)).toBeTruthy()
    expect(screen.getByText(/含耗时 2 · 平均 200 ms · P95 300 ms/)).toBeTruthy()

    const search = screen.getByRole('textbox', { name: '搜索诊断代码或关联码' })
    fireEvent.change(search, { target: { value: 'room_native_send_unconfirmed' } })
    expect(screen.getByText(/当前检索样本 2 · 当前匹配 1 · 错误\/失败 1/)).toBeTruthy()
    expect(screen.getByText('room.native_delivery')).toBeTruthy()
    expect(screen.queryByText('native_chat.discovery')).toBeNull()

    fireEvent.change(search, { target: { value: 'ref_success' } })
    expect(screen.getByText(/当前检索样本 2 · 当前匹配 1 · 错误\/失败 0/)).toBeTruthy()
    expect(screen.queryByText('room.native_delivery')).toBeNull()
    expect(screen.getByText('native_chat.discovery')).toBeTruthy()
  })

  it('shows a read warning when the existing query API rejects', async () => {
    listStudioEvents.mockRejectedValue(new Error('bundle unavailable'))
    render(<StudioDiagnosticSearch enabled />)

    fireEvent.click(screen.getByRole('button', { name: '读取最近 24 小时' }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('读取诊断失败')
    })
  })

  it('keeps query controls disabled and makes no API call when diagnostics are disabled', () => {
    render(<StudioDiagnosticSearch enabled={false} />)

    expect(screen.getByRole('button', { name: '读取最近 24 小时' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(
      screen.getByRole('textbox', { name: '搜索诊断代码或关联码' }).hasAttribute('disabled')
    ).toBe(true)
    expect(listStudioEvents).not.toHaveBeenCalled()
  })
})
