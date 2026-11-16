import { expect, it, vi } from 'vitest'
import { CodexSessionControls } from './codex-session-controls'
import { HermesSessionControls } from './hermes-session-controls'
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

it('dispatches Hermes compact only when the gateway catalog declares it', async () => {
  let declared = true
  const call = vi.fn(async (_binding: unknown, method: string) => {
    if (method === 'model.options') {
      return { model: 'test', provider: 'test', providers: [] }
    }
    if (method === 'approval.pending') {
      return { approvals: [] }
    }
    if (method === 'commands.catalog') {
      return { pairs: declared ? [['compact', 'Compact context']] : [] }
    }
    if (method === 'command.dispatch') {
      return { type: 'exec', status: 'success' }
    }
    return { value: 'off' }
  })
  const send = vi.fn(async () => ({}))
  const controls = new HermesSessionControls({
    call,
    send,
    busy: () => false,
    yolo: () => false,
    changed: vi.fn()
  })
  const binding = { agent: 'hermes', sessionId: 'compact-session' }
  await controls.command(binding, 'compact')
  expect(call).toHaveBeenCalledWith(binding, 'command.dispatch', { name: 'compact', arg: '' })
  expect(send).not.toHaveBeenCalled()
  declared = false
  expect((await controls.read(binding)).commands).toEqual([])
  await expect(controls.command(binding, 'compact')).rejects.toThrow(
    'native_session_command_unsupported'
  )
  expect(call.mock.calls.filter(([, method]) => method === 'command.dispatch')).toHaveLength(1)
})
