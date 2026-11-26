import { expect, it, vi } from 'vitest'
import { CodexSessionControls } from './codex-session-controls'
import { NativeSessionApprovals } from './native-session-approvals'

it('uses the Codex compact RPC and refuses to overlap an active turn', async () => {
  const request = vi.fn(async () => ({}))
  let busy = false
  const controls = new CodexSessionControls({
    request,
    resume: async () => ({}),
    facts: () => null,
    remember: vi.fn(),
    busy: () => busy,
    approvals: new NativeSessionApprovals(vi.fn())
  })
  const binding = { agent: 'codex', sessionId: 'compact-thread' }
  await controls.command(binding, 'compact')
  expect(request).toHaveBeenCalledExactlyOnceWith('thread/compact/start', {
    threadId: binding.sessionId
  })
  busy = true
  await expect(controls.command(binding, 'compact')).rejects.toThrow('native_session_busy')
  expect(request).toHaveBeenCalledOnce()
})
