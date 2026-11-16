import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterEach, expect, it, vi } from 'vitest'
import { waitForBusinessNoticeReceipts } from './studio-organization-business-notice-receipts'

afterEach(() => vi.useRealTimers())

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'studio-business-notice-'))
  const room = new DatabaseSync(join(directory, 'room-v2.sqlite'))
  const kernel = new DatabaseSync(join(directory, 'collaboration-kernel.sqlite'))
  room.exec(
    'CREATE TABLE room_deliveries (event_id TEXT, agent_id TEXT, wake_id TEXT, status TEXT)'
  )
  kernel.exec('CREATE TABLE wake_requests (wake_id TEXT, state TEXT, receipt_json TEXT)')
  const notice = {
    id: 'notice',
    actor: { kind: 'operator', id: 'operator' },
    subjectAgentId: 'supervisor',
    body: 'Configured feedback: execution_reported'
  }
  const reply = {
    id: 'reply',
    actor: { kind: 'agent', id: 'supervisor' },
    replyToMessageId: 'notice'
  }
  const page = {
    evaluate: vi.fn<Page['evaluate']>().mockResolvedValue({ events: [notice, reply] })
  }
  const write = (state: string, attempt = 1) => {
    room.prepare('DELETE FROM room_deliveries').run()
    kernel.prepare('DELETE FROM wake_requests').run()
    room
      .prepare('INSERT INTO room_deliveries VALUES (?, ?, ?, ?)')
      .run('notice', 'supervisor', 'wake', state)
    kernel.prepare('INSERT INTO wake_requests VALUES (?, ?, ?)').run(
      'wake',
      state,
      JSON.stringify({
        wakeId: 'wake',
        targetAgentId: 'supervisor',
        state,
        attempt,
        executionRef: { sessionId: 'original-session', turnId: 'original-turn' }
      })
    )
  }
  const wait = () =>
    waitForBusinessNoticeReceipts({
      page,
      roomId: 'original-room',
      profile: directory,
      directory,
      timeoutMs: 10000
    })
  const close = () => {
    room.close()
    kernel.close()
    rmSync(directory, { recursive: true, force: true })
  }
  return { page, write, wait, close, notice, reply }
}

it('keeps the runtime alive after a reply until the exact original notification turn completes', async () => {
  vi.useFakeTimers()
  const f = fixture()
  try {
    f.write('running')
    let settled = false
    const result = f.wait().then((proof) => {
      settled = true
      return proof
    })
    await vi.advanceTimersByTimeAsync(2000)
    expect(settled).toBe(false)
    f.write('completed')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await result).toMatchObject({
      status: 'passed',
      notices: [
        {
          eventId: 'notice',
          wakeId: 'wake',
          state: 'completed',
          attempt: 1,
          sessionId: 'original-session',
          turnId: 'original-turn',
          replyId: 'reply'
        }
      ]
    })
  } finally {
    f.close()
  }
})

it.each(['unknown', 'failed', 'cancelled'])(
  'rejects %s even when a correlated reply exists',
  async (state) => {
    const f = fixture()
    try {
      f.write(state)
      await expect(f.wait()).rejects.toThrow('Notification notice did not complete')
    } finally {
      f.close()
    }
  }
)

it('rejects a replayed notification attempt', async () => {
  const f = fixture()
  try {
    f.write('completed', 2)
    await expect(f.wait()).rejects.toThrow('Notification notice was retried')
  } finally {
    f.close()
  }
})

it('rejects duplicate replies instead of accepting the first one', async () => {
  const f = fixture()
  try {
    f.write('completed')
    f.page.evaluate.mockResolvedValue({
      events: [f.notice, f.reply, { ...f.reply, id: 'duplicate' }]
    })
    await expect(f.wait()).rejects.toThrow('Notification notice has duplicate replies')
  } finally {
    f.close()
  }
})
