import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import { inheritPrivateSessionOptions } from './room-v2-session-option-inheritance'

const privateBinding = { agent: 'claude' as const, sessionId: 'private' }
const roomBinding = { agent: 'claude' as const, sessionId: 'room' }

function select(id: string, currentValue: string | undefined, valueSource = 'reported') {
  return {
    id,
    label: id,
    kind: { type: 'select', options: [], currentValue },
    valueSource,
    transport: 'agent-session',
    settable: true
  }
}

function adapterWith(options: unknown[], setSessionControl = vi.fn(async () => ({}))) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the helper calls only these two adapter methods.
  const adapter = {
    getSessionControls: vi.fn(async () => ({ options, commands: [], approvals: [] })),
    setSessionControl
  } as unknown as NativeSessionAdapter
  return { adapter, setSessionControl }
}

describe('inheritPrivateSessionOptions', () => {
  it('starts the Room thread on the private model and effort only', async () => {
    const { adapter, setSessionControl } = adapterWith([
      select('model', 'haiku'),
      select('effort', 'medium'),
      select('permissionMode', 'auto')
    ])
    await expect(
      inheritPrivateSessionOptions(adapter, privateBinding, roomBinding)
    ).resolves.toEqual(['model', 'effort'])
    expect(setSessionControl.mock.calls).toEqual([
      [roomBinding, 'model', 'haiku'],
      [roomBinding, 'effort', 'medium']
    ])
    expect(adapter.getSessionControls).toHaveBeenCalledWith(privateBinding)
  })

  it('skips values the provider has not confirmed', async () => {
    const { adapter, setSessionControl } = adapterWith([
      select('model', 'opus', 'unknown'),
      select('effort', undefined)
    ])
    await expect(
      inheritPrivateSessionOptions(adapter, privateBinding, roomBinding)
    ).resolves.toEqual([])
    expect(setSessionControl).not.toHaveBeenCalled()
  })

  it('never throws, so a provider failure keeps the default instead of failing delivery', async () => {
    const failing = vi.fn(async (): Promise<NativeSessionControlsSnapshot> => {
      throw new Error('provider down')
    })
    const { adapter } = adapterWith([select('model', 'haiku')], failing)
    await expect(
      inheritPrivateSessionOptions(adapter, privateBinding, roomBinding)
    ).resolves.toEqual([])
  })
})
