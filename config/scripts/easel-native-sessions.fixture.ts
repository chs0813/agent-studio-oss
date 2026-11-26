import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NativeCliSessionAdapter } from '../../src/main/native-session/native-cli-session'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import { HermesProfileRouterAdapter } from '../../src/main/native-session/hermes-profile-router'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../src/shared/native-session-adapter-types'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { GrokAcpOptions } from '../../src/main/native-session/grok-acp-support'
import { crossSystemRoles } from './easel-cross-system-workflow.mjs'

export function createEaselTestAdapters(
  command: string,
  sandboxProfile?: GrokAcpOptions['sandboxProfile']
) {
  return new Map<string, NativeSessionAdapter>([
    ['claude', new NativeCliSessionAdapter('claude')],
    ['hermes', new HermesProfileRouterAdapter()],
    ['grok', new GrokAcpSessionAdapter({ command, sandboxProfile })]
  ])
}

type TestAgent = {
  id: string
  system: string
  displayName: string
  createdAt: string
}
/** Reuse identities and native adapters; the caller owns every session and closes its adapters. */
export async function prepareEaselTestSessions(
  adapters: Map<string, NativeSessionAdapter>,
  originals: TestAgent[],
  directory: string
) {
  const bindings = new Map<string, NativeSessionBinding>()
  const agents: ManagedAgentInstance[] = []
  const sendCounts = new Map<string, number>()
  const lifecycle: { system: string; sessionId: string; turnId?: string; state: string }[] = []
  for (const role of crossSystemRoles) {
    const original = originals.find((value) => value.id === role.id)
    assert(original && original.system === role.system)
    const adapter = adapters.get(role.system)
    assert(adapter?.createSession)
    const created = await adapter.createSession({
      agent: role.system,
      managedAgentId: role.id,
      sessionId: '',
      cwd: directory,
      model: 'agent-gateway-auto'
    })
    const sessionId = created.providerSessionId ?? created.runtimeSessionId
    const binding = {
      agent: role.system,
      managedAgentId: role.id,
      sessionId,
      cwd: directory,
      model: 'agent-gateway-auto'
    }
    if (adapter instanceof GrokAcpSessionAdapter) {
      await adapter.setSessionControl(binding, 'permissionMode', 'auto')
    }
    bindings.set(role.id, binding)
    agents.push({
      ...original,
      system: role.system,
      workspaceId: 'global-floating-terminal',
      workspacePath: directory,
      lastOpenedAt: new Date().toISOString(),
      tabId: null,
      providerSession: {
        key: role.system === 'grok' ? 'conversation_id' : 'session_id',
        id: sessionId
      }
    })
    const nativeSend = adapter.send.bind(adapter)
    adapter.send = (target, text, options) => {
      sendCounts.set(role.system, (sendCounts.get(role.system) ?? 0) + 1)
      return nativeSend(target, text, options)
    }
    if (adapter.sendWithReceipt) {
      const receiptSend = adapter.sendWithReceipt.bind(adapter)
      adapter.sendWithReceipt = (target, text, options) => {
        sendCounts.set(role.system, (sendCounts.get(role.system) ?? 0) + 1)
        return receiptSend(target, text, options)
      }
    }
    adapter.onEvent((event) => {
      if (!event.lifecycle) {
        return
      }
      const record = {
        system: role.system,
        sessionId: event.binding.sessionId,
        turnId: event.lifecycle.turnId,
        state: event.lifecycle.state
      }
      lifecycle.push(record)
      writeFileSync(join(directory, 'lifecycle.json'), JSON.stringify(lifecycle, null, 2), {
        mode: 0o600
      })
    })
  }
  writeFileSync(join(directory, 'bindings.json'), JSON.stringify([...bindings.values()], null, 2), {
    mode: 0o600
  })
  return { bindings, agents, sendCounts, lifecycle }
}
