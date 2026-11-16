import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { ClaudeNativeControls } from './claude-native-controls'

const binding = { agent: 'claude', sessionId: 'original-session' } as const
function setup() {
  const controls = new ClaudeNativeControls(vi.fn())
  const child = { stdin: new PassThrough() }
  const frames: unknown[] = []
  child.stdin.on('data', (chunk: Buffer) => frames.push(JSON.parse(chunk.toString())))
  return { controls, child, frames }
}

describe('Claude live native permission mode', () => {
  it('waits for the exact original control acknowledgement before confirming the mode', async () => {
    const { controls, child, frames } = setup()
    const pending = controls.setLive(binding, child, 'permissionMode', 'default')
    const request = frames[0]
    expect(request).toMatchObject({
      type: 'control_request',
      request: { subtype: 'set_permission_mode', mode: 'default' }
    })
    expect(controls.read(binding).options[0]?.kind).toMatchObject({
      currentValue: 'bypassPermissions'
    })
    const requestId = JSON.parse(JSON.stringify(request)).request_id
    controls.frame(binding, child, {
      type: 'control_response',
      response: { request_id: requestId, subtype: 'success' }
    })
    expect((await pending).options[0]).toMatchObject({
      valueSource: 'reported',
      kind: { currentValue: 'default' }
    })
  })
  it('preserves the old mode when the native owner rejects the change', async () => {
    const { controls, child, frames } = setup()
    const pending = controls.setLive(binding, child, 'permissionMode', 'plan')
    const assertion = expect(pending).rejects.toThrow('native denied')
    controls.frame(binding, child, {
      type: 'control_response',
      response: {
        request_id: JSON.parse(JSON.stringify(frames[0])).request_id,
        subtype: 'error',
        error: 'native denied'
      }
    })
    await assertion
    expect(controls.read(binding).options[0]?.kind).toMatchObject({
      currentValue: 'bypassPermissions'
    })
  })
  it('settles outstanding mode changes when the native owner exits', async () => {
    const { controls, child } = setup()
    const pending = controls.setLive(binding, child, 'permissionMode', 'plan')
    const assertion = expect(pending).rejects.toThrow('native_permission_owner_unavailable')
    controls.modeControl.cancel(binding.sessionId)
    await assertion
  })
})
