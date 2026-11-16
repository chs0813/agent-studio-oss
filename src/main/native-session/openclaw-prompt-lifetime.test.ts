import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'

it('keeps the OpenClaw control-request timeout', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'openclaw-control-timeout-'))
  const child = new OpenClawAcpTestChild()
  const write = child.stdin.write
  let blocked = false
  vi.spyOn(child.stdin, 'write').mockImplementation((raw) => {
    const frame: unknown = JSON.parse(raw)
    if (
      frame &&
      typeof frame === 'object' &&
      'method' in frame &&
      frame.method === 'session/load'
    ) {
      blocked = true
      return true
    }
    return write(raw)
  })
  const adapter = new OpenClawAcpSessionAdapter({
    stateDir,
    command: 'openclaw-fixture',
    requestTimeoutMs: 1_000,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing ACP fixture implements the process streams and lifecycle consumed by this adapter.
    spawnProcess: () => child as never
  })
  vi.useFakeTimers()
  const rejected = expect(
    adapter.resume({ agent: 'openclaw', sessionId: 'agent:main:control' })
  ).rejects.toThrow('timed out: session/load')
  try {
    await vi.waitFor(() => expect(blocked).toBe(true))
    await vi.advanceTimersByTimeAsync(1_000)
    await rejected
  } finally {
    await adapter.close()
    vi.useRealTimers()
    await rm(stateDir, { recursive: true, force: true })
  }
})

it.each(['reply', 'disconnect'] as const)(
  'retains the OpenClaw prompt after 30 minutes until %s',
  async (outcome) => {
    const stateDir = await mkdtemp(join(tmpdir(), 'openclaw-long-prompt-'))
    const child = new OpenClawAcpTestChild({ deferPrompt: true })
    const write = child.stdin.write
    let promptId: string | null = null
    vi.spyOn(child.stdin, 'write').mockImplementation((raw) => {
      const frame: unknown = JSON.parse(raw)
      if (
        frame &&
        typeof frame === 'object' &&
        'method' in frame &&
        frame.method === 'session/prompt' &&
        'id' in frame &&
        typeof frame.id === 'string'
      ) {
        promptId = frame.id
      }
      return write(raw)
    })
    const adapter = new OpenClawAcpSessionAdapter({
      stateDir,
      command: 'openclaw-fixture',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing ACP child fixture implements the process streams and lifecycle used by this adapter.
      spawnProcess: () => child as never
    })
    const binding = { agent: 'openclaw', sessionId: 'agent:main:long-prompt', cwd: stateDir }
    await adapter.resume(binding)
    vi.useFakeTimers()
    let status = 'pending'
    const pending = adapter.sendWithReceipt(binding, 'long turn').then(
      (value) => {
        status = 'completed'
        return value
      },
      () => {
        status = 'failed'
        return null
      }
    )
    try {
      await vi.waitFor(() => expect(promptId).not.toBeNull())
      await vi.advanceTimersByTimeAsync(31 * 60_000)
      expect(status).toBe('pending')
      if (outcome === 'reply') {
        child.stdout.emit(
          'data',
          `${JSON.stringify({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } })}\n`
        )
        await expect(pending).resolves.toMatchObject({ turnId: expect.any(String) })
        expect(status).toBe('completed')
      } else {
        child.kill('SIGTERM')
        await expect(pending).resolves.toBeNull()
        expect(status).toBe('failed')
      }
    } finally {
      await adapter.close()
      await pending
      vi.useRealTimers()
      await rm(stateDir, { recursive: true, force: true })
    }
  }
)
