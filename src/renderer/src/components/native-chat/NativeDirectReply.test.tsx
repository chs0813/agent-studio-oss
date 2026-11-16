// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type {
  NativeChatQueueItem,
  NativeDirectReplyDelivery
} from '../../../../shared/native-chat-message-queue'
import { projectNativeChatQueueDelivery } from './native-chat-message-delivery'
import { MessageRow } from './NativeChatMessageRow'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'zh-CN'
}))
afterEach(cleanup)
const origin = {
  kind: 'agent_direct' as const,
  dmId: 'dm-1',
  fromAgentId: 'sender',
  fromName: '发送人',
  direction: 'request' as const
}
const scope = { hostKey: 'local' as const, binding: { agent: 'codex', sessionId: 'recipient' } }
function message(id: string, turnId: string): NativeChatMessage {
  return {
    id,
    turnId,
    role: 'assistant',
    source: 'transcript',
    timestamp: 1,
    blocks: [{ type: 'text', text: '实际回答' }]
  }
}
function projected(reply: NativeDirectReplyDelivery, finalMessageId: string | null = 'final') {
  const item: NativeChatQueueItem = {
    ...scope,
    id: 'request',
    idempotencyKey: 'request',
    status: 'completed',
    text: 'question',
    createdAt: '2026-11-07T00:00:00Z',
    updatedAt: '2026-11-07T00:00:00Z',
    origin,
    turnId: 'request-turn',
    finalMessageId: finalMessageId ?? undefined,
    directReply: reply
  }
  const transcript = [
    message('intermediate', 'request-turn'),
    message('final', 'request-turn'),
    message('unrelated', 'other-turn')
  ]
  return {
    transcript,
    result: projectNativeChatQueueDelivery({ ...scope, items: [item] }, transcript, new Map())
  }
}
it.each([
  ['sent', '已送达'],
  ['waiting', '排队中'],
  ['failed', '发送失败'],
  ['unknown', '结果待确认']
] as const)('labels only the exact final outgoing reply as %s', (state, label) => {
  const { transcript, result } = projected({
    targetName: '收件人',
    state,
    ...(state === 'failed' ? { errorCode: 'native_transport_failed' } : {})
  })
  expect(result.delivery.has('intermediate')).toBe(false)
  expect(result.delivery.has('unrelated')).toBe(false)
  render(
    <MessageRow
      message={transcript[1]!}
      delivery={result.delivery.get('final')}
      expandSignal={false}
      onScrollMessageToTop={vi.fn()}
    />
  )
  expect(screen.getByText(/私信回复 → 收件人/)).toHaveTextContent(label)
  if (state === 'failed') {
    expect(screen.getByText(/私信回复 → 收件人/)).toHaveTextContent('native_transport_failed')
  }
})
it('uses the last assistant in the exact completed turn only when no final message ID is available', () => {
  const { result } = projected({ targetName: '收件人', state: 'sent' }, null)
  expect(result.delivery.get('final')?.directReply?.state).toBe('sent')
  expect(result.delivery.has('unrelated')).toBe(false)
})
it('does not label ordinary assistant messages or guess a missing verified final ID', () => {
  const { transcript, result } = projected(
    { targetName: '收件人', state: 'sent' },
    'not-yet-in-transcript'
  )
  expect(result.delivery.size).toBe(0)
  render(
    <MessageRow message={transcript[2]!} expandSignal={false} onScrollMessageToTop={vi.fn()} />
  )
  expect(screen.queryByText(/私信回复 →/)).toBeNull()
})
