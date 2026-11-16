import { describe, expect, it, vi } from 'vitest'
import { AcpSessionControls } from './acp-session-controls'

function workBuddyControls() {
  const request = vi.fn(async (_method: string, params: Record<string, unknown>) => ({
    configOptions: [booleanOption(params.value)]
  }))
  const controls = new AcpSessionControls(
    { agent: 'workbuddy', sessionId: 'original-session' },
    {
      request,
      sessionId: () => 'original-session',
      busy: () => false,
      changed: vi.fn()
    }
  )
  controls.remember({ configOptions: [booleanOption(false)] })
  return { controls, request }
}

function booleanOption(value: unknown) {
  return {
    id: 'multitask',
    name: 'Multitask',
    category: '_codebuddy.ai/multitask',
    type: 'boolean',
    currentValue: value
  }
}

describe('ACP advertised boolean settings', () => {
  it('maps the original WorkBuddy boolean to the existing boolean control kind', () => {
    const { controls } = workBuddyControls()
    expect(controls.read().options).toEqual([
      expect.objectContaining({
        id: 'multitask',
        kind: { type: 'boolean', currentValue: false },
        valueSource: 'reported',
        transport: 'agent-session',
        settable: true
      })
    ])
  })

  it('sends the boolean value unchanged and reports the original readback', async () => {
    const { controls, request } = workBuddyControls()
    const snapshot = await controls.set('multitask', true)
    expect(request).toHaveBeenCalledWith('session/set_config_option', {
      sessionId: 'original-session',
      configId: 'multitask',
      type: 'boolean',
      value: true
    })
    expect(snapshot.options[0]?.kind).toEqual({ type: 'boolean', currentValue: true })
  })

  it('rejects a stringified boolean before invoking the original system', async () => {
    const { controls, request } = workBuddyControls()
    await expect(controls.set('multitask', 'true')).rejects.toThrow('unsupported')
    expect(request).not.toHaveBeenCalled()
  })

  it('preserves the reported value when the provider rejects a change', async () => {
    const { controls, request } = workBuddyControls()
    request.mockRejectedValueOnce(new Error('native setting rejected'))
    await expect(controls.set('multitask', true)).rejects.toThrow('native setting rejected')
    expect(controls.read().options[0]?.kind).toEqual({ type: 'boolean', currentValue: false })
  })
})
