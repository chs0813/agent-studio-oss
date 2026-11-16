// @vitest-environment happy-dom
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeChatQueueSnapshot } from '../../../../shared/native-chat-message-queue'
import { NativeChatQueueBlock } from './NativeChatQueueBlock'
vi.mock('../rooms/room-workspace-context', () => ({ useRoomWorkspace: () => null }))

const runtimeParameters = vi.hoisted(() => ({ unknownMinutes: 30 }))
vi.mock('../../store', () => ({
  useAppStore: (
    select: (state: {
      settings: { studioRuntimeParameters: { unknownMinutes: number } }
    }) => unknown
  ) => select({ settings: { studioRuntimeParameters: runtimeParameters } })
}))

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values?: { minutes: number }) =>
    fallback.replace('{{minutes}}', String(values?.minutes))
}))
afterEach(() => {
  runtimeParameters.unknownMinutes = 30
  cleanup()
  vi.useRealTimers()
})

it('uses a changed runtime threshold on the next evaluation without treating silence as exit', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-30T10:10:00Z'))
  const view = render(<NativeChatQueueBlock snapshot={snapshot()} />)
  expect(screen.queryByText('长时间未确认执行进展；这不表示进程已退出。')).toBeNull()
  runtimeParameters.unknownMinutes = 5
  view.rerender(<NativeChatQueueBlock snapshot={snapshot()} />)
  expect(screen.getByText('长时间未确认执行进展；这不表示进程已退出。')).toBeTruthy()
})

it('labels an unverifiable folder owner without claiming that it is still writing', () => {
  render(
    <NativeChatQueueBlock
      snapshot={{
        ...snapshot(),
        blockedReason: 'folder_busy',
        folderHolder: {
          agent: 'claude',
          sessionId: 'other',
          since: new Date().toISOString(),
          state: 'unknown'
        }
      }}
    />
  )
  expect(screen.getByText('原会话执行结果尚未确认，请先核对原始记录。')).toBeTruthy()
  expect(screen.queryByText('另一会话正在使用此工作目录，消息将继续排队。')).toBeNull()
})

function snapshot(): NativeChatQueueSnapshot {
  const scope = { hostKey: 'local' as const, binding: { agent: 'claude', sessionId: 's' } }
  return {
    ...scope,
    blockedReason: 'external_unknown',
    blockedSince: '2026-10-30T10:00:00Z',
    items: [
      {
        ...scope,
        id: 'q',
        idempotencyKey: 'q',
        text: 'keep this',
        status: 'queued',
        createdAt: '2026-10-30T10:00:00Z',
        updatedAt: '2026-10-30T10:00:00Z'
      }
    ]
  }
}

it('labels a long unknown state without inferring exit or offering an automatic retry', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-30T10:31:00Z'))
  render(<NativeChatQueueBlock snapshot={snapshot()} />)
  expect(screen.getByText('此状态记录于 31 分钟前')).toBeTruthy()
  expect(screen.getByText('长时间未确认执行进展；这不表示进程已退出。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '核验宿主执行状态' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '放弃这一轮并恢复' })).toBeNull()
})

it('does not show a queue warning when no message is waiting', () => {
  const { container } = render(<NativeChatQueueBlock snapshot={{ ...snapshot(), items: [] }} />)
  expect(container.firstChild).toBeNull()
})

it('requires a visible preview before sending the exact reviewed item IDs for recovery', async () => {
  const original = Object.getOwnPropertyDescriptor(window, 'api')
  const previewQuotaRecovery = vi
    .fn()
    .mockResolvedValue({ items: [{ id: 'q', sessionId: 's', text: 'keep this' }] })
  const recoverQuota = vi.fn().mockResolvedValue({ ok: false, error: 'native_quota_not_recovered' })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { nativeChat: { previewQuotaRecovery, recoverQuota } }
  })
  try {
    render(<NativeChatQueueBlock snapshot={{ ...snapshot(), blockedReason: 'quota_exhausted' }} />)
    fireEvent.click(screen.getByRole('button', { name: '查看待恢复消息' }))
    await screen.findByText('s · keep this')
    expect(recoverQuota).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '检查额度并继续' }))
    await waitFor(() =>
      expect(recoverQuota).toHaveBeenCalledWith('claude', 's', ['q'], snapshot().binding)
    )
    expect(await screen.findByRole('alert')).toBeTruthy()
  } finally {
    if (original) {
      Object.defineProperty(window, 'api', original)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
  }
})
