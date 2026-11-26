import { afterEach, describe, expect, it } from 'vitest'

import { NativeSessionAdapterCapabilitiesSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { CodexAppServerAdapter } from './codex-app-server'
import { GrokAcpSessionAdapter } from './grok-acp'
import { HermesProfileRouterAdapter } from './hermes-profile-router'
import { NativeCliSessionAdapter } from './native-cli-session'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'

const adapters: NativeSessionAdapter[] = []

afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

describe('native session adapter capabilities', () => {
  it('declares WorkBuddy creation and command dispatch without launching its runtime', async () => {
    let launches = 0
    const adapter = new WorkBuddyAcpSessionAdapter({
      resolveRuntime: async () => {
        launches += 1
        throw new Error('runtime_not_requested')
      }
    })
    adapters.push(adapter)
    expect(NativeSessionAdapterCapabilitiesSchema.parse(adapter.capabilities)).toMatchObject({
      createSession: true,
      send: true,
      history: 'snapshot',
      deliveryReceipt: 'terminal_result'
    })
    expect(typeof adapter.runSessionCommand).toBe('function')
    expect(launches).toBe(0)
  })

  it.each([
    ['claude', () => new NativeCliSessionAdapter('claude'), 'none', 'lifecycle_events'],
    ['codex', () => new CodexAppServerAdapter(), 'none', 'lifecycle_events'],
    ['grok', () => new GrokAcpSessionAdapter(), 'incremental', 'lifecycle_events'],
    ['hermes', () => new HermesProfileRouterAdapter(), 'snapshot', 'terminal_result'],
    ['openclaw', () => new OpenClawAcpSessionAdapter(), 'incremental', 'lifecycle_events']
  ] as const)(
    '%s declares the common capability contract',
    (_name, create, history, deliveryReceipt) => {
      const adapter = create()
      adapters.push(adapter)
      expect(NativeSessionAdapterCapabilitiesSchema.parse(adapter.capabilities)).toMatchObject({
        resume: true,
        createSession: true,
        send: true,
        abort: true,
        history,
        modelSelection: 'structured',
        wake: 'resumable',
        deliveryReceipt,
        concurrency: 'single_writer'
      })
    }
  )
})
