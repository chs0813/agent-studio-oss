import { expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import {
  registerStudioSessionModelPolicy,
  StudioSessionModelPolicy
} from '../studio-staffing/studio-session-model-policy'
import { selectRoomNativeSend } from './room-v2-native-call-lifetime'

function fixture(current?: string) {
  const send = vi.fn(async () => ({ turnId: 'turn' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    turnCorrelation: 'provider',
    send,
    resume: async () => ({ runtimeSessionId: 'session', messages: [] }),
    abort: async () => {},
    onEvent: () => () => {},
    close: async () => {},
    getSessionControls: async () => ({
      options: [
        {
          id: 'model',
          label: 'Model',
          kind: {
            type: 'select',
            currentValue: current,
            choices: [{ value: 'sonnet', label: 'Sonnet' }]
          },
          settable: true,
          valueSource: 'reported',
          transport: 'agent-session'
        }
      ],
      commands: [],
      approvals: []
    })
  }
  registerStudioSessionModelPolicy(
    adapter,
    new StudioSessionModelPolicy({
      modelFor: () => 'unrelated-default',
      localAgent: () => true,
      events: { latest: () => null, append: () => null }
    })
  )
  const binding: NativeSessionBinding = {
    agent: 'codex',
    sessionId: 'session',
    managedAgentId: 'staff',
    model: 'old-room-seed'
  }
  return { adapter, send, binding }
}

it('keeps the native picker value above a stale Room seed even when provenance has expired', async () => {
  const f = fixture('native-selected')
  await selectRoomNativeSend(f.adapter)(f.binding, 'hello')
  expect(f.send).toHaveBeenCalledWith(
    { ...f.binding, model: 'native-selected' },
    'hello',
    undefined
  )
})

it('retains the original binding when no native model can be read', async () => {
  const f = fixture()
  await selectRoomNativeSend(f.adapter)(f.binding, 'hello')
  expect(f.send).toHaveBeenCalledWith(f.binding, 'hello', undefined)
})
