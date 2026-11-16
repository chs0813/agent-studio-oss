import { describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { readIdleNativeTurn, NATIVE_UNKNOWN_DEADLINE_MS } from './native-session-history-recovery'

const binding = { agent: 'grok' as const, sessionId: 'original-session' }
const startedAt = '2026-11-07T07:00:00Z'
const message = (role: NativeChatMessage['role'], text: string): NativeChatMessage => ({
  id: role,
  role,
  blocks: [{ type: 'text', text }],
  source: 'hook',
  timestamp: Date.parse(startedAt) + 1
})
function fixture() {
  const adapter = {
    inspectExecutionState: vi.fn().mockResolvedValue('exited'),
    readHistory: vi
      .fn()
      .mockResolvedValue([
        message('user', 'role context\nOriginal task'),
        message('assistant', 'Done')
      ])
  }
  return { adapter, now: Date.parse(startedAt) + 1000 }
}

describe('unknown native turn history ladder', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
    'does not infer idle when %s has no execution-owner probe',
    async (agent) => {
      const history = vi.fn().mockResolvedValue([])
      expect(
        await readIdleNativeTurn(
          { readHistory: history },
          { ...binding, agent },
          'Original task',
          startedAt,
          Date.parse(startedAt) + 1000
        )
      ).toEqual({ outcome: 'waiting' })
      expect(history).not.toHaveBeenCalled()
    }
  )
  it('recovers the reply from the original idle Grok session without exact receipts', async () => {
    const f = fixture()
    expect(
      await readIdleNativeTurn(f.adapter, binding, 'Original task', startedAt, f.now)
    ).toMatchObject({ outcome: 'completed', reply: 'Done' })
  })
  it('does not treat a task quoted only in another turn context as its own completed turn', async () => {
    const f = fixture()
    vi.mocked(f.adapter.readHistory!).mockResolvedValue([
      message('user', 'Background: Original task\nActual request: something else'),
      message('assistant', 'An unrelated answer')
    ])
    expect(await readIdleNativeTurn(f.adapter, binding, 'Original task', startedAt, f.now)).toEqual(
      { outcome: 'waiting' }
    )
  })
  it('proves absence only from readable idle-session history', async () => {
    const f = fixture()
    vi.mocked(f.adapter.readHistory!).mockResolvedValue([])
    expect(await readIdleNativeTurn(f.adapter, binding, 'Original task', startedAt, f.now)).toEqual(
      { outcome: 'absent' }
    )
    vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('live')
    expect(await readIdleNativeTurn(f.adapter, binding, 'Original task', startedAt, f.now)).toEqual(
      { outcome: 'waiting' }
    )
    expect(f.adapter.readHistory).toHaveBeenCalledTimes(1)
  })
  it('fails after one hour without treating unknown execution as idle', async () => {
    const f = fixture()
    vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('unverifiable')
    expect(
      await readIdleNativeTurn(
        f.adapter,
        binding,
        'Original task',
        startedAt,
        Date.parse(startedAt) + NATIVE_UNKNOWN_DEADLINE_MS
      )
    ).toEqual({ outcome: 'unverifiable' })
    expect(f.adapter.readHistory).not.toHaveBeenCalled()
  })
  it('rejects an older identical task and waits if the matching task has no reply', async () => {
    const f = fixture()
    vi.mocked(f.adapter.readHistory!).mockResolvedValue([
      { ...message('user', 'Original task'), timestamp: Date.parse(startedAt) - 1 },
      message('assistant', 'Old reply')
    ])
    expect(await readIdleNativeTurn(f.adapter, binding, 'Original task', startedAt, f.now)).toEqual(
      { outcome: 'absent' }
    )
    vi.mocked(f.adapter.readHistory!).mockResolvedValue([message('user', 'Original task')])
    expect(await readIdleNativeTurn(f.adapter, binding, 'Original task', startedAt, f.now)).toEqual(
      { outcome: 'waiting' }
    )
  })
})
