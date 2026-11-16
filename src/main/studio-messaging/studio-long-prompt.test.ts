import { expect, it, vi } from 'vitest'
import { longPromptFixture } from './studio-long-prompt.fixture'

it.each(['grok', 'standard-acp', 'workbuddy'] as const)(
  '%s writes back a prompt lasting over 30 minutes and delivers its private reply once',
  async (provider) => {
    const f = await longPromptFixture(provider)
    vi.useFakeTimers()
    const sent = await f.service.send(f.caller, 'target', 'fixture-long-prompt')
    await vi.waitFor(() =>
      expect(['submitted', 'working']).toContain(f.targetItem(sent.dmId)?.status)
    )
    await vi.advanceTimersByTimeAsync(31 * 60_000)
    expect(['submitted', 'working']).toContain(f.targetItem(sent.dmId)?.status)
    f.finish()
    await vi.waitFor(() => expect(f.targetItem(sent.dmId)?.status).toBe('completed'))
    await vi.waitFor(() =>
      expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('replied')
    )
    const item = f.targetItem(sent.dmId)
    if (!item) {
      throw new Error('missing_request')
    }
    expect((await f.queue.readFinal(item)).reply).toContain('late exact answer')
    const reply = f.queue.findManagedRequest('source', `studio-dm:${sent.dmId}:reply`)
    expect(reply?.status).toBe('completed')
    expect(reply?.text).toContain('late exact answer')
    expect(f.repository.directMessages.listActive()).toHaveLength(0)
  }
)

it.each(['grok', 'standard-acp', 'workbuddy'] as const)(
  '%s still interrupts or marks the original prompt unknown when its process exits',
  async (provider) => {
    const f = await longPromptFixture(provider)
    vi.useFakeTimers()
    const sent = await f.service.send(f.caller, 'target', 'fixture-long-prompt')
    await vi.waitFor(() =>
      expect(['submitted', 'working']).toContain(f.targetItem(sent.dmId)?.status)
    )
    f.kill()
    await vi.waitFor(() =>
      expect(['interrupted', 'unknown']).toContain(f.targetItem(sent.dmId)?.status)
    )
    expect(f.queue.findManagedRequest('source', `studio-dm:${sent.dmId}:reply`)).toBeNull()
  }
)
