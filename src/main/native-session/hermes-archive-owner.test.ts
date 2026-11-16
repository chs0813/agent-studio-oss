import { spawn } from 'node:child_process'
import { expect, it, vi } from 'vitest'
import { HermesArchiveOwner, requestHermesSessionArchive } from './hermes-archive-owner'
import type { NativeSessionChildProcess } from './native-session-process'

vi.mock('../../shared/child-process/process-tree-termination', () => ({
  signalProcessTree: async (child: NativeSessionChildProcess) => child.kill('SIGTERM')
}))

it('uses original bearer authentication, exact ID, profile and native PATCH body', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify({ ok: true, archived: true, title: 'native' })))
  await requestHermesSessionArchive(
    { port: 4321, token: 'test-token' },
    'session/a',
    true,
    'muse',
    request
  )
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith(
    'http://127.0.0.1:4321/api/sessions/session%2Fa',
    expect.objectContaining({
      method: 'PATCH',
      redirect: 'error',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true, profile: 'muse' })
    })
  )
})

it.each(['auth', 'wrong-state', 'invalid-result'] as const)(
  'rejects %s without retry or redirect',
  async (mode) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        mode === 'auth'
          ? new Response('', { status: 403 })
          : new Response(
              JSON.stringify(mode === 'wrong-state' ? { ok: true, archived: false } : { ok: true })
            )
      )
    await expect(
      requestHermesSessionArchive(
        { port: 4321, token: 'test-token' },
        'native',
        true,
        null,
        request
      )
    ).rejects.toThrow()
    expect(request).toHaveBeenCalledOnce()
  }
)

class ProbeOwner extends HermesArchiveOwner {
  adopt(child: NativeSessionChildProcess) {
    this.child = child
  }
  owns(child: NativeSessionChildProcess) {
    return this.child === child
  }
}

it('waits for actual child close and keeps an unverifiable owner available for cleanup', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'pipe' })
  const owner = new ProbeOwner()
  owner.adopt(child)
  const kill = vi.spyOn(child, 'kill').mockReturnValue(false)
  try {
    vi.useFakeTimers()
    const pending = owner.close().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await pending).toEqual(new Error('hermes_process_exit_unverifiable'))
    expect(owner.owns(child)).toBe(true)
  } finally {
    kill.mockRestore()
    vi.useRealTimers()
    await owner.close()
  }
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true)
  expect(owner.owns(child)).toBe(false)
})
